import { resolveMentions, notifyMentions } from "../services/mentions.js";
import readerAccess from "../middlewares/readerAccess.js";
// routes/inlineComments.js
import express       from "express";
import mongoose from 'mongoose';
import InlineComment from "../models/InlineComment.js";
import Chapter       from "../models/Chapter.js";
import Work          from "../models/Work.js";
import User          from "../models/User.js";
import ensureAuth    from "../middlewares/ensureAuth.js";
import { publishedDiscussion } from '../services/discussionAccess.js';
import { inlineCommentAnchors, readerPayload } from '../services/readerContent.js';
import { notifyComment, notifyReply } from '../services/notificationService.js';

const router = express.Router();
router.use(readerAccess);
const requestKey = value => typeof value === 'string' && /^[a-z\d_-]{12,100}$/i.test(value);
const authorFields = 'kullaniciAdi username avatarUrl';
const publicItem = doc => { const item = doc.toObject ? doc.toObject() : { ...doc }; delete item.requestId; delete item.reviewNote; return item; };

/* ── GET /inline-comments?chapterId=X ── */
router.get("/", async (req, res) => {
  // Comments can quote prose outside the guest excerpt, including old snapshots.
  if (!req.user) return res.status(401).json({ message: 'Paragraf yorumları için giriş yap.' });
  const { chapterId } = req.query;
  if (!chapterId) return res.status(400).json({ error: "chapterId gerekli" });
  if (!mongoose.isObjectIdOrHexString(chapterId)) return res.status(400).json({ message: 'Geçersiz bölüm kimliği.' });
  try {
    if (!await publishedDiscussion(null, chapterId, req.user)) {
      if (req.query.summary === '1' || req.query.page) return res.status(404).json({ message: 'Bölüm bulunamadı.' });
      return res.json({ items: [] }); // Existing unpaged web contract.
    }

    const chapter = await Chapter.findById(chapterId).select('content work');
    const { blocks, contentVersion } = readerPayload(chapter);
    if (req.query.contentVersion && req.query.contentVersion !== contentVersion)
      return res.status(409).json({ message: 'Yayınlanan metin değişti. Menüden yeni sürümü kontrol edebilirsin.' });
    const anchors = inlineCommentAnchors(blocks, contentVersion);
    const filter = { chapterId, status: 'published', author: { $nin: req.user.blockedCharacters || [] } };
    if (req.query.summary === '1') {
      const groups = await InlineComment.aggregate([
        { $match: { ...filter, chapterId: chapter._id, isDeleted: { $ne: true }, author: { $nin: (req.user.blockedCharacters || []).map(id => new mongoose.Types.ObjectId(id)) } } }, { $group: { _id: { paragraphId: '$paragraphId', blockId: '$blockId', contentVersion: '$contentVersion', paragraphIndex: '$paragraphIndex' }, count: { $sum: 1 } } },
      ]);
      const counts = {}; let detachedCount = 0;
      for (const group of groups) {
        const resolved = anchors.resolve(group._id);
        if (resolved.attached) counts[resolved.paragraphIndex] = (counts[resolved.paragraphIndex] || 0) + group.count;
        else detachedCount += group.count;
      }
      return res.json({ counts, detachedCount, contentVersion });
    }
    if (req.query.paragraphIndex !== undefined) {
      const index = Number(req.query.paragraphIndex), block = anchors.byIndex.get(index);
      if (!Number.isInteger(index) || index < -1) return res.status(400).json({ message: 'Geçersiz paragraf indeksi.' });
      if (index !== -1 && !block) return res.json({ items: [], total: 0, page: 1, pages: 0, contentVersion });
      if (index === -1) {
        const attachmentFilters = anchors.passages.flatMap(anchors.filters);
        if (attachmentFilters.length) filter.$nor = attachmentFilters;
      } else {
        const attachmentFilters = anchors.filters(block);
        if (!attachmentFilters.length) return res.json({ items: [], total: 0, page: 1, pages: 0, contentVersion });
        filter.$or = attachmentFilters;
      }
    }
    const threadFilter = { chapterId, status: 'published', author: filter.author, isDeleted: { $ne: true } };
    const parents = await InlineComment.distinct('parentId', { ...threadFilter, parentId: { $ne: null } });
    let page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = 20;
    filter.parentId = null;
    filter.$and = [{ $or: [{ isDeleted: { $ne: true } }, { _id: { $in: parents } }] }];
    if (req.query.focus && mongoose.isObjectIdOrHexString(req.query.focus)) {
      const selected = await InlineComment.findOne({ ...threadFilter, _id: req.query.focus }).select('parentId').lean();
      const root = selected && await InlineComment.findOne({ ...filter, _id: selected.parentId || selected._id }).select('createdAt').lean();
      if (root) {
        const earlier = { $or: [{ createdAt: { $lt: root.createdAt } }, { createdAt: root.createdAt, _id: { $lt: root._id } }] };
        page = 1 + Math.floor(await InlineComment.countDocuments({ $and: [filter, earlier] }) / limit);
      }
    }
    const query = InlineComment.find(filter).populate('author', authorFields).sort({ createdAt: 1, _id: 1 });
    if (req.query.page) query.skip((page - 1) * limit).limit(limit);
    const [items, total] = await Promise.all([query.lean(), InlineComment.countDocuments(filter)]);
    const threads = new Map(items.map(item => [String(item._id), []]));
    if (threads.size) {
      const replies = await InlineComment.find({ ...threadFilter, workId: chapter.work, parentId: { $in: items.map(item => item._id) } })
        .populate('author', authorFields).sort({ createdAt: 1, _id: 1 }).lean();
      for (const reply of replies) threads.get(String(reply.parentId)).push(anchors.resolve(reply));
    }
    res.json({ items: items.map(item => ({ ...anchors.resolve(item), ...(item.isDeleted ? { author: null, content: '', paragraphText: undefined } : {}),
      replies: threads.get(String(item._id)) })), total, page, pages: Math.ceil(total / limit), contentVersion });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    res.status(500).json({ error: "İşlem tamamlanamadı." });
  }
});

/* ── POST /inline-comments ── */
router.post("/", ensureAuth, async (req, res) => {
  const { workId, chapterId, paragraphIndex, content, parentId, requestId } = req.body;
  if (!workId || !chapterId || paragraphIndex == null || typeof content !== 'string' || !content.trim())
    return res.status(400).json({ error: "workId, chapterId, paragraphIndex ve content gerekli" });
  if (![workId, chapterId].every(mongoose.isObjectIdOrHexString) || (parentId != null && !mongoose.isObjectIdOrHexString(parentId)) ||
      (requestId != null && !requestKey(requestId))) return res.status(400).json({ message: 'Geçersiz kimlik.' });
  try {
    if (typeof content !== 'string' || content.trim().length > 1000 || !Number.isInteger(Number(paragraphIndex)) || Number(paragraphIndex) < 0) {
      return res.status(400).json({ error: 'Geçersiz yorum.' });
    }
    const chapter = await Chapter.findById(chapterId).select('work content');
    if (!chapter || !await publishedDiscussion(workId, chapterId, req.user)) {
      return res.status(404).json({ error: 'Bölüm bulunamadı.' });
    }
    const dbUser = await User.findById(req.user.id).select("commentBanned").lean();
    if (dbUser?.commentBanned)
      return res.status(403).json({ message: "Yorum yapma yetkiniz kısıtlanmış." });

    const { blocks, contentVersion } = readerPayload(chapter);
    const block = blocks.find(b => b.index === Number(paragraphIndex) && b.text);
    const anchored = req.body.blockId === block?.id && req.body.contentVersion === contentVersion;
    if (!block || ((parentId || requestId) && !anchored) ||
        (req.body.blockId !== undefined && req.body.blockId !== block.id) ||
        (req.body.contentVersion !== undefined && req.body.contentVersion !== contentVersion) ||
        (req.body.paragraphId !== undefined && req.body.paragraphId !== block.paragraphId))
      return res.status(409).json({ message: 'Yayınlanan metin değişti. Yeni sürümü açıp pasajı tekrar seç.' });
    let target, root;
    if (parentId) {
      const visible = { workId, chapterId, status: 'published', isDeleted: { $ne: true }, author: { $nin: req.user.blockedCharacters || [] } };
      target = await InlineComment.findOne({ ...visible, _id: parentId }).lean();
      root = target?.parentId ? await InlineComment.findOne({ ...visible, _id: target.parentId, parentId: null }).lean() : target;
      const anchors = inlineCommentAnchors(blocks, contentVersion);
      if (!root || [target, root].some(item => anchors.resolve(item).paragraphIndex !== block.index))
        return res.status(404).json({ message: 'Yanıtlanacak yorum bu pasajda bulunamadı.' });
    }
    const mentions = await resolveMentions(content.trim());
    const document = {
      mentions,
      workId,
      chapterId,
      paragraphIndex: Number(paragraphIndex),
      ...(anchored ? { blockId: block.id, paragraphId: block.paragraphId, paragraphText: block.text, contentVersion } : {}),
      ...(target ? { parentId: root._id, replyTo: target._id } : {}),
      ...(requestId ? { requestId } : {}),
      content: content.trim(),
      author: req.user.id,
    };
    let doc, existing = false;
    try { doc = await InlineComment.create(document); }
    catch (err) {
      if (err.code !== 11000 || !requestId) throw err;
      doc = await InlineComment.findOne({ author: req.user.id, requestId });
      if (!doc || doc.isDeleted || doc.status !== 'published' || String(doc.chapterId) !== String(chapterId) ||
          doc.paragraphId !== document.paragraphId || doc.content !== document.content || String(doc.replyTo || '') !== String(target?._id || ''))
        return res.status(409).json({ message: 'Bu gönderim daha önce farklı içerikle işlendi.' });
      existing = true;
    }
    if (target) {
      await notifyReply({ senderId: req.user.id, recipientId: target.author, workId, chapterId, passageId: block.paragraphId, inlineCommentId: doc._id })
        .catch(error => console.error('inline notifyReply:', error.message));
    }
    const populated = await doc.populate('author', authorFields);
    if (existing) return res.json({ item: publicItem(populated) });
    const work = await Work.findById(workId).select('user').lean();
    const ownerId = work?.user?.toString();
    if (!target && ownerId && ownerId !== String(req.user.id) && !mentions.some(mention => String(mention.user) === ownerId)) {
      await notifyComment({ senderId: req.user.id, workId, chapterId, commentPreview: doc.content })
        .catch(error => console.error('inline notifyComment:', error.message));
    }
    const otherMentions = target ? mentions.filter(mention => String(mention.user) !== String(target.author)) : mentions;
    await notifyMentions({ senderId: req.user.id, mentions: otherMentions, workId, chapterId }).catch(console.error);
    res.status(201).json({ item: publicItem(populated) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    res.status(500).json({ error: "İşlem tamamlanamadı." });
  }
});

/* ── PATCH /inline-comments/:id ── (sadece kendi yorumunu düzenleyebilir) */
router.patch("/:id", ensureAuth, async (req, res) => {
  try {
    const doc = await InlineComment.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: "Bulunamadı" });
    if (String(doc.author) !== String(req.user.id))
      return res.status(403).json({ error: "Yetkisiz" });

    const { content } = req.body;
    if (typeof content !== 'string' || !content.trim()) return res.status(400).json({ error: "İçerik boş olamaz" });
    if (doc.isDeleted || doc.status !== 'published' || !await publishedDiscussion(doc.workId, doc.chapterId, req.user))
      return res.status(404).json({ message: 'İçerik bulunamadı.' });
    if (content.trim().length > 1000) return res.status(400).json({ error: "1000 karakter limiti" });

    const previous = doc.mentions || [];
    doc.mentions = await resolveMentions(content.trim());
    doc.content = content.trim();
    await doc.save();
    await doc.populate("author", "kullaniciAdi username avatarUrl");
    await notifyMentions({ senderId: req.user.id, mentions: doc.mentions, previous, workId: doc.workId, chapterId: doc.chapterId }).catch(console.error);
    const item = doc.toObject(); delete item.reviewNote;
    res.json({ item });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    res.status(500).json({ error: "İşlem tamamlanamadı." });
  }
});

/* ── DELETE /inline-comments/:id ── (sadece kendi yorumunu silebilir) */
router.delete("/:id", ensureAuth, async (req, res) => {
  try {
    const doc = await InlineComment.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: "Bulunamadı" });
    if (String(doc.author) !== String(req.user.id))
      return res.status(403).json({ error: "Yetkisiz" });
    await InlineComment.updateOne({ _id: doc._id, author: req.user.id }, { $set: { isDeleted: true, content: '[Silindi]', mentions: [] } });
    const tombstone = !doc.parentId && !!await InlineComment.exists({ parentId: doc._id, isDeleted: { $ne: true } });
    res.json({ ok: true, tombstone });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    res.status(500).json({ error: "İşlem tamamlanamadı." });
  }
});

/* ── POST /inline-comments/:id/report ── */
router.post("/:id/report", ensureAuth, async (req, res) => {
  try {
    const doc = await InlineComment.findById(req.params.id);
    if (!doc || doc.isDeleted || !await publishedDiscussion(doc.workId, doc.chapterId, req.user)) return res.status(404).json({ error: "Bulunamadı" });
    if (String(doc.author) === String(req.user.id))
      return res.status(400).json({ error: "Kendi yorumunu şikayet edemezsin" });
    if (doc.status && doc.status !== "published")
      return res.status(400).json({ error: "Bu yorum zaten inceleme altında" });

    doc.status     = "pending_review";
    doc.reviewNote = req.body.reason?.trim() || "Kullanıcı şikayeti";
    await doc.save();
    res.json({ message: "Şikayetin alındı." });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    res.status(500).json({ error: "İşlem tamamlanamadı." });
  }
});

export default router;
