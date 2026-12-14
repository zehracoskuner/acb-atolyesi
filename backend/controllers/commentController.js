import { resolveMentions, notifyMentions } from "../services/mentions.js";
// backend/controllers/commentController.js
import mongoose from "mongoose";
import Comment  from "../models/Comment.js";
import Chapter  from "../models/Chapter.js";
import Work     from "../models/Work.js";
import User     from "../models/User.js";
import { publishedDiscussion } from '../services/discussionAccess.js';
import { arrayLikeUpdate, desiredLike } from '../services/likes.js';
import { hasBlockedCharacter } from "../services/publicCharacter.js";
import {
  notifyComment,
  notifyReply,
  notifyCommentRemoved,
} from "../services/notificationService.js";

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);
const toId      = (id) => new mongoose.Types.ObjectId(id);

/* ─────────────────────────────────────────────────────────────
   Yorumu güvenli response şekline çevirir.
   - originalContent / deletedReason / reviewNote zaten select:false
     olduğu için lean sorgudan gelmez; yine de defansif davranıyoruz.
   - isDeleted ise content gizlenir.
   - Ham likes dizisi DIŞARI VERİLMEZ; likeCount + isLiked döner.
───────────────────────────────────────────────────────────── */
function shapeComment(c, viewerId) {
  const likes = Array.isArray(c.likes) ? c.likes : [];
  const isLiked = viewerId
    ? likes.some((id) => id.toString() === viewerId.toString())
    : false;

  const shaped = {
    ...c,
    content:   c.isDeleted ? null : c.content,
    likeCount: likes.length,
    isLiked,
  };

  // Sızıntı olabilecek alanları her ihtimale karşı kaldır
  delete shaped.likes;
  delete shaped.originalContent;
  delete shaped.deletedReason;
  delete shaped.reviewNote;
  delete shaped.reviewedBy;
  delete shaped.reviewedAt;
  delete shaped.deletedBy;
  if (c.isDeleted) shaped.mentions = [];

  return shaped;
}

/* ─────────────────────────────────────────────────────────────
   GET /api/comments/chapter/:chapterId
   GET /api/comments/work/:workId
   GET /api/comments/:id
───────────────────────────────────────────────────────────── */
export async function getComments(req, res) {
  // A public discussion may quote text beyond the server-limited guest excerpt.
  if (!req.user) return res.status(401).json({ message: 'Yorumları okumak için giriş yap.' });
  try {
    const viewerId = req.user?.id || null; // misafir okuyabilir
    let { chapterId, workId, id } = req.params;

    for (const candidate of [chapterId, workId, id]) {
      if (candidate && !isValidId(candidate))
        return res.status(400).json({ error: "Geçersiz kimlik." });
    }

    if (id && !chapterId && !workId) {
      const isChapter = await Chapter.exists({ _id: id }).catch(() => null);
      if (isChapter) chapterId = id;
      else           workId    = id;
    }

    const page  = Math.max(1, parseInt(req.query.page) || 1);
    if (!await publishedDiscussion(workId, chapterId, req.user)) {
      return res.status(404).json({ message: "İçerik bulunamadı." });
    }
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit) || 20));
    const skip  = (page - 1) * limit;

    const filter = chapterId
      ? { chapter: chapterId, parentId: null, status: "published" }
      : { work: workId, chapter: null, parentId: null, status: "published" };
    const visibleAuthor = { $nin: req.user.blockedCharacters || [] };
    filter.author = visibleAuthor;

    // total counts published root threads, including tombstones, never replies.
    if (req.query.summary === '1') return res.json({ total: await Comment.countDocuments(filter) });

    const [topLevel, total] = await Promise.all([
      Comment.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .populate("author",    "kullaniciAdi avatarUrl")
        .populate("deletedBy", "kullaniciAdi")
        .lean(),
      Comment.countDocuments(filter),
    ]);

    const topIds = topLevel.map((c) => c._id);
    const replies = topIds.length
      ? await Comment.find({ parentId: { $in: topIds }, status: "published", author: visibleAuthor })
          .sort({ createdAt: 1, _id: 1 })
          .populate("author",    "kullaniciAdi avatarUrl")
          .populate("deletedBy", "kullaniciAdi")
          .lean()
      : [];

    // Yanıtları parent'a göre grupla — HER yanıt da shape'lenir
    const replyMap = {};
    replies.forEach((r) => {
      const key = r.parentId.toString();
      (replyMap[key] = replyMap[key] || []).push(shapeComment(r, viewerId));
    });

    const items = topLevel.map((c) => ({
      ...shapeComment(c, viewerId),
      replies: replyMap[c._id.toString()] || [],
    }));

    res.json({ items, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    console.error("getComments:", err);
    res.status(500).json({ error: "Yorumlar alınamadı." });
  }
}

/* ─────────────────────────────────────────────────────────────
   POST — yorum oluştur
───────────────────────────────────────────────────────────── */
export async function createComment(req, res) {
  try {
    let { chapterId, workId: paramWorkId, id } = req.params;

    if (id && !chapterId && !paramWorkId) {
      if (!isValidId(id)) return res.status(400).json({ error: "Geçersiz kimlik." });
      const isChapter = await Chapter.exists({ _id: id }).catch(() => null);
      if (isChapter) chapterId   = id;
      else           paramWorkId = id;
    }

    const { content, text, parentId, workId: bodyWorkId, requestId } = req.body;
    const body = typeof (content ?? text) === 'string' ? (content ?? text).trim() : '';
    if (!body)              return res.status(400).json({ error: "Yorum boş olamaz." });
    if (body.length > 2000) return res.status(400).json({ error: "Yorum 2000 karakteri geçemez." });
    if (requestId != null && (typeof requestId !== 'string' || !/^[a-z\d_-]{12,100}$/i.test(requestId)))
      return res.status(400).json({ message: 'Geçersiz gönderim kimliği.' });

    const dbUser = await User.findById(req.user.id).select("commentBanned").lean();
    if (dbUser?.commentBanned)
      return res.status(403).json({ message: "Yorum yapma yetkiniz kısıtlanmış." });

    let resolvedWorkId    = paramWorkId || bodyWorkId || null;
    let resolvedChapterId = chapterId   || null;

    for (const cid of [resolvedWorkId, resolvedChapterId, parentId]) {
      if (cid && !isValidId(cid))
        return res.status(400).json({ error: "Geçersiz kimlik." });
    }

    if (resolvedChapterId) {
      const chapter = await Chapter.findById(resolvedChapterId).lean();
      if (!chapter) return res.status(404).json({ error: "Bölüm bulunamadı." });
      const actualWorkId = (chapter.work || chapter.eser)?.toString() || null;
      if (resolvedWorkId && String(resolvedWorkId) !== actualWorkId)
        return res.status(400).json({ message: 'Yorumun eseri ve bölümü eşleşmiyor.' });
      resolvedWorkId = actualWorkId;
    }

    if (!resolvedChapterId && !resolvedWorkId)
      return res.status(400).json({ error: "chapter veya work gerekli." });

    if (!await publishedDiscussion(resolvedWorkId, resolvedChapterId, req.user))
      return res.status(404).json({ message: 'Yorum yapılabilecek yayınlanmış içerik bulunamadı.' });

    // Eseri bir kez çek; hem görünürlük kontrolü hem bildirim için kullanılır.
    // (Work şemasında ayrı "gizlilik" alanı yok; status taslak/arşiv erişimini belirler.)
    let work = null;
    if (resolvedWorkId) {
      work = await Work.findById(resolvedWorkId).lean();
      if (!work) return res.status(404).json({ error: "Eser bulunamadı." });
      // Yayında olmayan esere (taslak/arşiv) yalnızca sahibi yorum yazabilsin.
      if (work.status !== "published" && work.user?.toString() !== req.user.id)
        return res.status(403).json({ error: "Bu esere yorum yapılamaz." });
    }

    // Yanıt ise: parent gerçekten var mı, ikinci seviye mi?
    let parentComment = null;
    if (parentId) {
      parentComment = await Comment.findById(parentId).lean();
      if (!parentComment || hasBlockedCharacter(req.user, parentComment.author)) {
        return res.status(404).json({ error: "Yanıtlanacak yorum bulunamadı." });
      }
      if (parentComment.parentId) return res.status(400).json({ error: "İkinci seviye yanıt desteklenmiyor." });
      if (String(parentComment.work) !== String(resolvedWorkId) || String(parentComment.chapter) !== String(resolvedChapterId))
        return res.status(400).json({ message: 'Yanıt aynı eser ve bölümdeki bir ana yoruma ait olmalı.' });
      if (parentComment.isDeleted || parentComment.status !== 'published')
        return res.status(410).json({ message: 'Bu yorum artık yanıtlanamıyor.' });
    }

    const mentions = await resolveMentions(body);
    const fields = {
      mentions,
      author:   req.user.id,
      chapter:  resolvedChapterId,
      work:     resolvedWorkId,
      content:  body,
      parentId: parentId || null,
      ...(requestId ? { requestId } : {}),
      status:   "published",
    };
    let comment;
    try { comment = parentId ? await mongoose.connection.transaction(async session => {
      // Serialize reply creation with deletion of its root, across server instances.
      const parent = await Comment.findOneAndUpdate({ _id: parentId, parentId: null,
        work: resolvedWorkId, chapter: resolvedChapterId, status: 'published', isDeleted: false },
        { $inc: { __v: 1 } }, { session, new: true });
      if (!parent) throw Object.assign(new Error('Bu yorum artık yanıtlanamıyor.'), { status: 410 });
      return (await Comment.create([fields], { session }))[0];
    }) : await Comment.create(fields); }
    catch (error) {
      if (error.code !== 11000 || !requestId) throw error;
      const old = await Comment.findOne({ requestId, author: req.user.id }).populate('author', 'kullaniciAdi avatarUrl').lean();
      if (!old || old.isDeleted || old.status !== 'published' || old.content !== body || String(old.work) !== String(resolvedWorkId) ||
          String(old.chapter) !== String(resolvedChapterId) || String(old.parentId) !== String(parentId || null))
        return res.status(409).json({ message: 'Bu gönderim daha önce farklı içerikle işlendi.' });
      return res.json({ item: shapeComment(old, req.user.id) });
    }

    await comment.populate("author", "kullaniciAdi avatarUrl");

    // Bildirimler
    const me           = req.user.id;
    const parentAuthor = parentComment?.author?.toString() || null;

    if (parentAuthor && parentAuthor !== me && !mentions.some(mention => String(mention.user) === parentAuthor)) {
      notifyReply({ senderId: me, recipientId: parentComment.author, workId: resolvedWorkId, chapterId: resolvedChapterId })
        .catch((e) => console.error("notifyReply:", e.message));
    }

    const workOwner = work?.user?.toString() || null;
    if (workOwner && workOwner !== me && workOwner !== parentAuthor && !mentions.some(mention => String(mention.user) === workOwner)) {
      notifyComment({ senderId: me, workId: resolvedWorkId, commentPreview: body, chapterId: resolvedChapterId })
        .catch((e) => console.error("notifyComment:", e.message));
    }

    await notifyMentions({ senderId: me, mentions, workId: resolvedWorkId, chapterId: resolvedChapterId }).catch(console.error);
    const item = comment.toObject(); delete item.requestId;
    res.status(201).json({
      item:    shapeComment(item, req.user.id),
      message: "Yorum eklendi.",
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    console.error("createComment:", err);
    res.status(500).json({ error: "Yorum eklenemedi." });
  }
}

/* ─────────────────────────────────────────────────────────────
   PATCH — düzenle (yalnızca kendi yorumu)
───────────────────────────────────────────────────────────── */
export async function updateComment(req, res) {
  try {
    const { commentId } = req.params;
    if (!isValidId(commentId)) return res.status(400).json({ error: "Geçersiz kimlik." });

    const { content, text } = req.body;
    const body = typeof (content ?? text) === 'string' ? (content ?? text).trim() : '';
    if (!body)              return res.status(400).json({ error: "Yorum boş olamaz." });
    if (body.length > 2000) return res.status(400).json({ error: "Yorum 2000 karakteri geçemez." });

    const comment = await Comment.findById(commentId);
    if (!comment)                                  return res.status(404).json({ error: "Yorum bulunamadı." });
    if (comment.isDeleted)                         return res.status(410).json({ error: "Bu yorum silinmiş." });
    if (comment.author.toString() !== req.user.id) return res.status(403).json({ error: "Yetkisiz." });

    if (comment.status !== 'published' || !await publishedDiscussion(comment.work, comment.chapter, req.user))
      return res.status(404).json({ message: 'İçerik bulunamadı.' });
    const previous = comment.mentions || [];
    const mentions = await resolveMentions(body);
    const updated = await Comment.findOneAndUpdate({ _id: commentId, author: req.user.id, isDeleted: false, status: 'published' },
      { $set: { content: body, mentions, isEdited: true, editedAt: new Date() } }, { new: true, runValidators: true })
      .populate('author', 'kullaniciAdi avatarUrl');
    if (!updated) return res.status(410).json({ message: 'Bu yorum artık düzenlenemiyor.' });

    await notifyMentions({ senderId: req.user.id, mentions, previous, workId: comment.work, chapterId: comment.chapter }).catch(console.error);
    res.json({ item: shapeComment(updated.toObject(), req.user.id), message: "Yorum güncellendi." });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    console.error("updateComment:", err);
    res.status(500).json({ error: "Yorum güncellenemedi." });
  }
}

/* ─────────────────────────────────────────────────────────────
   DELETE — silme
   - Yorum sahibi: yanıtı varsa tombstone (thread korunur), yoksa hard delete
   - Admin/moderatör: her zaman tombstone (içerik originalContent'te korunur)
───────────────────────────────────────────────────────────── */
export async function deleteComment(req, res) {
  try {
    const { commentId } = req.params;
    if (!isValidId(commentId)) return res.status(400).json({ error: "Geçersiz kimlik." });

    const result = await mongoose.connection.transaction(async session => {
      const comment = await Comment.findById(commentId).session(session);
      if (!comment) throw Object.assign(new Error('Yorum bulunamadı.'), { status: 404 });
      if (comment.isDeleted) throw Object.assign(new Error('Bu yorum zaten silinmiş.'), { status: 410 });
      const isOwner = String(comment.author) === req.user.id;
      const isPriv = ['admin', 'moderator'].includes(req.user.role);
      if (!isOwner && !isPriv) throw Object.assign(new Error('Yetkisiz.'), { status: 403 });
      // This write conflicts with a concurrent reply's root lock.
      await Comment.updateOne({ _id: commentId }, { $inc: { __v: 1 } }, { session });
      const hasReplies = await Comment.exists({ parentId: commentId }).session(session);
      const tombstone = !!hasReplies || (isPriv && !isOwner);
      if (tombstone) {
        await Comment.updateOne({ _id: commentId }, { $set: {
          isDeleted: true, deletedAt: new Date(), deletedBy: req.user.id,
          deletedReason: isPriv && !isOwner ? String(req.body?.reason || 'Moderatör kararı').trim() : '',
          originalContent: comment.content, content: '', mentions: [],
        } }, { session });
      } else await Comment.deleteOne({ _id: commentId }, { session });
      return { tombstone, notify: isPriv && !isOwner, author: comment.author, work: comment.work };
    });
    if (result.notify) notifyCommentRemoved({ recipientId: result.author, workId: result.work }).catch(console.error);
    res.json({ message: 'Yorum silindi.', deletedId: commentId, tombstone: result.tombstone });
  } catch (err) {
    console.error("deleteComment:", err);
    res.status(err.status || 500).json({ error: err.status ? err.message : "Yorum silinemedi." });
  }
}

/* ─────────────────────────────────────────────────────────────
   POST /:commentId/like — toggle (atomik)
   Tek bir aggregation-pipeline update ile dizi + likeCount eşzamanlı
   güncellenir. $setUnion idempotent olduğu için çift tıklama / yarış
   durumunda duplicate oluşmaz, sayım kaymaz.
───────────────────────────────────────────────────────────── */
export async function likeComment(req, res) {
  try {
    const { commentId } = req.params;
    if (!isValidId(commentId)) return res.status(400).json({ error: "Geçersiz kimlik." });

    const userId  = req.user.id;
    const userOid = toId(userId);

    const desired = desiredLike(req.body);
    const current = await Comment.findById(commentId).select("isDeleted status work chapter author").lean();
    if (!current || hasBlockedCharacter(req.user, current.author)) return res.status(404).json({ error: "Yorum bulunamadı." });
    if (current.isDeleted)  return res.status(410).json({ error: "Bu yorum silinmiş." });

    if (current.status !== "published" || !await publishedDiscussion(current.work, current.chapter, req.user))
      return res.status(404).json({ message: "İçerik bulunamadı." });
    const updated = await Comment.findOneAndUpdate(
      { _id: commentId, isDeleted: false, status: "published" },
      arrayLikeUpdate(userOid, desired, true),
      { new: true, select: "likes likeCount" }
    ).lean();
    if (!updated) return res.status(410).json({ message: "Bu yorum artık kullanılamıyor." });
    res.json({ liked: updated.likes.some(id => String(id) === String(userId)), likeCount: updated.likeCount });
  } catch (err) {
    console.error("likeComment:", err);
    res.status(err.status || 500).json({ message: err.status ? err.message : "Beğeni işlemi başarısız." });
  }
}

/* ─────────────────────────────────────────────────────────────
   POST /:commentId/report
   ARTIK KULLANILMIYOR — Frontend doğrudan /api/reports'a POST yapar.
   Geriye dönük uyumluluk için 410 döner.
───────────────────────────────────────────────────────────── */
export async function reportComment(req, res) {
  return res.status(410).json({
    error: "Bu endpoint kaldırıldı. Şikayet için POST /api/reports kullanın.",
    hint:  "{ targetType: 'comment', targetId: commentId, reason, description }",
  });
}

/* ─────────────────────────────────────────────────────────────
   Moderatör kuyruğu (GET/PATCH)
───────────────────────────────────────────────────────────── */
export async function getModerationQueue(req, res) {
  try {
    const page  = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 20);
    const skip  = (page - 1) * limit;

    const filter = { status: "pending_review", isDeleted: { $ne: true } };

    const [items, total] = await Promise.all([
      Comment.find(filter)
        .sort({ createdAt: 1 })
        .skip(skip)
        .limit(limit)
        .populate("author", "kullaniciAdi email avatarUrl commentBanned")
        .populate("work",   "baslik title")
        .lean(),
      Comment.countDocuments(filter),
    ]);

    res.json({ items, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    console.error("getModerationQueue:", err);
    res.status(500).json({ error: "Kuyruk alınamadı." });
  }
}

export async function moderateComment(req, res) {
  try {
    const { commentId } = req.params;
    if (!isValidId(commentId)) return res.status(400).json({ error: "Geçersiz kimlik." });

    const { action, note } = req.body;
    if (!["approve", "reject"].includes(action))
      return res.status(400).json({ error: "Geçersiz işlem." });

    const comment = await Comment.findById(commentId);
    if (!comment) return res.status(404).json({ error: "Yorum bulunamadı." });

    comment.status     = action === "approve" ? "published" : "rejected";
    comment.reviewNote = note || "";
    comment.reviewedBy = req.user.id;
    comment.reviewedAt = new Date();
    await comment.save();

    if (action === "reject") {
      notifyCommentRemoved({ recipientId: comment.author, workId: comment.work })
        .catch((e) => console.error("notifyCommentRemoved:", e.message));
    }

    res.json({
      message: action === "approve" ? "Yorum yayınlandı." : "Yorum reddedildi.",
      status:  comment.status,
    });
  } catch (err) {
    console.error("moderateComment:", err);
    res.status(500).json({ error: "Moderasyon işlemi başarısız." });
  }
}
