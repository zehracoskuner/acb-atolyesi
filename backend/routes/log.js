import { notifyNewLog } from '../services/activityNotifications.js';
import { resolveMentions, notifyMentions } from "../services/mentions.js";
import readerAccess from "../middlewares/readerAccess.js";
import mongoose from "mongoose";
// backend/routes/logs.js
import { Router }     from "express";
import Log            from "../models/Log.js";
import LogComment     from "../models/LogComment.js";
import User           from "../models/User.js";
import ensureAuth, { optionalAuth } from "../middlewares/ensureAuth.js";
import { notifyLogLike, notifyLogComment } from "../services/notificationService.js";

import { canReadLog, logWorkPopulation, visibleJournal } from "../services/logAccess.js";
import { logCommentCounts } from "../services/logCommentCounts.js";
import { arrayLikeUpdate, desiredLike, validateLikeId } from "../services/likes.js";
import { hasBlockedCharacter } from "../services/publicCharacter.js";
import { changeJournalPin, createJournal, journalVisibilities, profileJournalPage } from "../services/journal.js";

const router = Router();
router.use(readerAccess);
const commentAuthorFields = "_id kullaniciAdi avatarUrl accountType";

function journalItem(log, viewerId, counts) {
  const { likes, clientRequestId, clientRequestFingerprint, moderationHold, ...item } = log;
  const savedLikes = Array.isArray(likes) ? likes : [];
  return { ...item, likeCount: savedLikes.length, commentCount: counts.get(String(item._id)) ?? 0,
    likedByMe: savedLikes.some(id => String(id) === String(viewerId)) };
}

function journalCommentItem({ likes, ...comment }, viewerId) {
  const savedLikes = likes ?? [];
  return { ...comment, likeCount: savedLikes.length, likedByMe: savedLikes.some(id => String(id) === String(viewerId)) };
}

router.get("/:id/detail", optionalAuth, async (req, res) => {
  try {
    validateLikeId(req.params.id);
    const log = await Log.findById(req.params.id);
    if (!await canReadLog(log, req.user?.id)) return res.status(404).json({ message: "Bu günlük girdisi silinmiş veya artık erişime kapalı." });
    await log.populate("author", "kullaniciAdi avatarUrl");
    await log.populate(logWorkPopulation(req.user?.id));
    const item = log.toObject();
    const counts = await logCommentCounts([item], req.user?.blockedCharacters);
    res.json({ item: journalItem(item, req.user?.id, counts) });
  } catch (err) {
    res.status(err.status || 500).json({ message: "Günlük girdisi yüklenemedi." });
  }
});

/* ═══════════════════════════════════════════
   GET /api/logs/:userId
   — Bir yazarın günlük girdilerini getir
   — Gizlilik: public → herkes, followers → sadece takipçiler
═══════════════════════════════════════════ */
router.get("/:userId", optionalAuth, async (req, res, next) => {
  if (req.params.userId === "my") return next("route");
  try {
    const userId = req.params.userId.toLowerCase();
    if (!mongoose.isObjectIdOrHexString(userId)) return res.status(400).json({ message: "Geçersiz profil kimliği." });
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.max(1, Math.min(20, parseInt(req.query.limit) || 10));

    // Görüntüleyen kim?
    const viewerId = req.user?.id ?? null;
    if (hasBlockedCharacter(req.user, userId)) return res.json({ items: [], total: 0, page, hasMore: false });

    const isOwner = viewerId && String(viewerId) === String(userId);

    // Gizlilik filtresi
    let visibilityFilter;
    if (isOwner) {
      visibilityFilter = {}; // sahibi hepsini görür
    } else if (viewerId) {
      const viewer = await User.findById(viewerId).select("following").lean();
      const isFollowing = viewer?.following?.some(id => id.toString() === String(userId));
      visibilityFilter = isFollowing
        ? { visibility: { $in: ["public", "followers"] } }
        : { visibility: "public" };
    } else {
      visibilityFilter = { visibility: "public" };
    }

    const { logs, total, hasMore } = await profileJournalPage({ query: { author: userId, ...visibilityFilter },
      viewerId, page, limit, populateAuthor: true });
    const counts = await logCommentCounts(logs, req.user?.blockedCharacters);
    return res.json({ items: logs.map(log => journalItem(log, viewerId, counts)), total, page, hasMore });
  } catch (err) {
    console.error("GET /logs/:userId hatası:", err);
    return res.status(500).json({ message: "Günlük yüklenemedi." });
  }
});

/* ═══════════════════════════════════════════
   GET /api/logs/my
   — Giriş yapmış kullanıcının kendi günlükleri (tümü görünürlük)
═══════════════════════════════════════════ */
router.get("/my", ensureAuth, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(30, parseInt(req.query.limit) || 20));
    const page  = Math.max(1, parseInt(req.query.page) || 1);
    const { logs, total, hasMore } = await profileJournalPage({ query: { author: req.user.id }, viewerId: req.user.id, page, limit });

    const counts = await logCommentCounts(logs);
    const items = logs.map((l) => ({
      _id:       l._id,
      commentCount: counts.get(String(l._id)) ?? 0,
      content:   l.content,
      mentions:  l.mentions || [],
      visibility: l.visibility,
      isPinned: l.isPinned,
      likeCount: l.likes?.length ?? 0,
      likedByMe: (l.likes || []).some(id => String(id) === String(req.user.id)),
      relatedWork: l.relatedWork
        ? { _id: l.relatedWork._id, title: l.relatedWork.title }
        : null,
      createdAt: l.createdAt,
    }));

    return res.json({ items, total, hasMore });
  } catch (err) {
    console.error("GET /logs/my hatası:", err);
    return res.status(500).json({ message: "Günlükler yüklenemedi." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/logs
   — Yeni günlük girdisi oluştur
═══════════════════════════════════════════ */
router.post("/", ensureAuth, async (req, res) => {
  try {
    const { content, relatedWork, visibility = "public", clientRequestId } = req.body || {};

    if (typeof content !== "string" || !content.trim())
      return res.status(400).json({ message: "İçerik boş olamaz." });

    if (content.trim().length > 800)
      return res.status(400).json({ message: "Günlük girdisi en fazla 800 karakter olabilir." });

    if (!journalVisibilities.includes(visibility))
      return res.status(400).json({ message: 'Geçersiz günlük görünürlüğü.' });
    const { log, created } = await createJournal({
      author: req.user.id, content: content.trim(), relatedWork: relatedWork || null, visibility, clientRequestId,
    });

    if (created) {
      await notifyMentions({ senderId: req.user.id, mentions: log.mentions, log, isLogEntry: true }).catch(console.error);
      await notifyNewLog(log).catch(console.error);
    }
    const populated = await log.populate([
      { path: "author",      select: "_id kullaniciAdi avatarUrl" },
      logWorkPopulation(req.user.id),
    ]);

    const item = populated.toObject();
    const counts = created ? new Map() : await logCommentCounts([item], req.user.blockedCharacters);
    return res.status(201).json({ item: journalItem(item, req.user.id, counts) });
  } catch (err) {
    if (!err.status) console.error("POST /logs hatası:", err);
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Girdi oluşturulamadı." });
  }
});

/* ═══════════════════════════════════════════
   PATCH /api/logs/:id
═══════════════════════════════════════════ */
router.patch("/:id", ensureAuth, async (req, res) => {
  try {
    validateLikeId(req.params.id);
    const { content, visibility } = req.body || {};
    if ((content === undefined && visibility === undefined) ||
        (content !== undefined && (typeof content !== "string" || !content.trim() || content.trim().length > 800))) {
      return res.status(400).json({ message: "Günlük girdisi 1–800 karakter olmalı." });
    }
    if (visibility !== undefined && !journalVisibilities.includes(visibility)) {
      return res.status(400).json({ message: "Geçersiz günlük görünürlüğü." });
    }
    const log = await Log.findById(req.params.id);
    if (!log || log.moderationHold) return res.status(404).json({ message: "Girdi bulunamadı." });
    if (String(log.author) !== String(req.user.id)) return res.status(403).json({ message: "Bu girdiyi düzenleme yetkiniz yok." });
    const changes = visibility === undefined ? {} : { visibility };
    if (content !== undefined) {
      changes.content = content.trim();
      changes.mentions = await resolveMentions(changes.content);
    }
    const updated = await Log.findOneAndUpdate({ _id: log._id, author: req.user.id, ...visibleJournal },
      { $set: changes }, { new: true, runValidators: true }).select("+profilePinned");
    if (!updated) return res.status(404).json({ message: "Girdi bulunamadı." });
    if (content !== undefined) {
      await notifyMentions({ senderId: req.user.id, mentions: updated.mentions, previous: log.mentions || [],
        log: updated, isLogEntry: true }).catch(console.error);
    }
    await updated.populate([{ path: 'author', select: '_id kullaniciAdi avatarUrl' }, logWorkPopulation(req.user.id)]);
    const { profilePinned, ...item } = updated.toObject();
    const counts = await logCommentCounts([item], req.user.blockedCharacters);
    return res.json({ item: journalItem({ ...item, isPinned: profilePinned === true && item.visibility === "public" }, req.user.id, counts) });
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Girdi düzenlenemedi." });
  }
});

router.put("/:id/pin", ensureAuth, async (req, res) => {
  try {
    validateLikeId(req.params.id);
    return res.json(await changeJournalPin({ id: req.params.id, author: req.user.id, pinned: req.body?.pinned }));
  } catch (err) {
    if (!err.status) console.error("PUT /logs/:id/pin hatası:", err);
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Sabitleme işlemi başarısız." });
  }
});

router.delete("/:id", ensureAuth, async (req, res) => {
  try {
    const log = await Log.findById(req.params.id);
    if (!log) return res.status(404).json({ message: "Girdi bulunamadı." });

    if (log.author.toString() !== String(req.user.id))
      return res.status(403).json({ message: "Bu girdiyi silme yetkiniz yok." });

    await log.deleteOne();
    return res.json({ message: "Silindi." });
  } catch (err) {
    return res.status(500).json({ message: "Silinemedi." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/logs/:id/like
   — Beğen / beğeniyi geri al
═══════════════════════════════════════════ */
router.post("/:id/like", ensureAuth, async (req, res) => {
  try {
    validateLikeId(req.params.id);
    const desired = desiredLike(req.body);
    const log = await Log.findById(req.params.id);
    if (!log) return res.status(404).json({ message: "Girdi bulunamadı." });

    if (!await canReadLog(log, req.user.id))
      return res.status(403).json({ message: "Bu içeriği görüntüleme yetkiniz yok." });

    // Return the pre-update document from this atomic operation, rather than
    // the stale access-check read, to decide whether a notification is due.
    const before = await Log.findOneAndUpdate(
      { _id: log._id, visibility: log.visibility, author: log.author, ...visibleJournal },
      arrayLikeUpdate(req.user.id, desired), { new: false, select: "likes" }
    ).lean();
    if (!before) return res.status(404).json({ message: "Girdi artık kullanılamıyor." });
    const alreadyLiked = (before.likes || []).some(id => String(id) === String(req.user.id));
    const liked = desired ?? !alreadyLiked;
    const beforeCount = new Set((before.likes || []).map(String)).size;

    // Bildirim — sadece beğenirken, beğeniyi geri alırken değil
    if (liked && !alreadyLiked) {
      notifyLogLike({
        senderId:    req.user.id,
        logId:       log._id.toString(),
        logAuthorId: log.author.toString(),
      }).catch(console.error);
    }

    return res.json({
      likeCount: beforeCount + (liked === alreadyLiked ? 0 : liked ? 1 : -1),
      likedByMe: liked,
    });
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.status ? err.message : "İşlem başarısız." });
  }
});

export default router;

/* ═══════════════════════════════════════════
   GET /api/logs/:id/comments
═══════════════════════════════════════════ */
router.get("/:id/comments", optionalAuth, async (req, res) => {
  try {
    const log = await Log.findById(req.params.id);
    if (!await canReadLog(log, req.user?.id)) return res.status(404).json({ message: "Girdi bulunamadı." });
    const comments = await LogComment.find({ log: req.params.id, author: { $nin: req.user?.blockedCharacters || [] } })
      .populate("author", commentAuthorFields)
      .populate("replyToAuthor", "_id kullaniciAdi")
      .sort({ createdAt: 1 })
      .lean();
    return res.json({ items: comments.map(comment => journalCommentItem(comment, req.user?.id)) });
  } catch (err) {
    return res.status(500).json({ message: "Yorumlar yüklenemedi." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/logs/:id/comments
═══════════════════════════════════════════ */
router.post("/:id/comments", ensureAuth, async (req, res) => {
  try {
    const { content, parentId } = req.body;
    if (typeof content !== "string" || !content.trim()) return res.status(400).json({ message: "Yorum boş olamaz." });
    if (content.trim().length > 500) return res.status(400).json({ message: "Yorum en fazla 500 karakter." });

    const dbUser = await User.findById(req.user.id).select("commentBanned").lean();
    if (dbUser?.commentBanned)
      return res.status(403).json({ message: "Yorum yapma yetkiniz kısıtlanmış." });

    const log = await Log.findById(req.params.id);
    if (!log) return res.status(404).json({ message: "Girdi bulunamadı." });
    if (!await canReadLog(log, req.user.id)) return res.status(403).json({ message: "Bu içeriği görüntüleme yetkiniz yok." });
    let parent = null;
    if (parentId != null) {
      if (typeof parentId !== "string" || !mongoose.isObjectIdOrHexString(parentId))
        return res.status(400).json({ message: "Geçersiz yorum." });
      parent = await LogComment.findOne({ _id: parentId, log: log._id }).lean();
      if (!parent || hasBlockedCharacter(req.user, parent.author)) {
        return res.status(404).json({ message: "Yanıtlanacak yorum bulunamadı." });
      }
    }
    const mentions = await resolveMentions(content.trim());
    const comment = await LogComment.create({ mentions, log: req.params.id, author: req.user.id, content: content.trim(), parentId: parentId ?? null,
      threadId: parent ? (parent.threadId || parent.parentId || parent._id) : null, replyToAuthor: parent?.author || null });
    const populated = await comment.populate([
      { path: "author", select: commentAuthorFields },
      { path: "replyToAuthor", select: "_id kullaniciAdi" },
    ]);

    // Bildirim gönder
    notifyLogComment({
      senderId:       req.user.id,
      logId:          req.params.id,
      logAuthorId:    log.author.toString(),
      commentPreview: content.trim(),
      replyAuthorId: parent?.author,
      excludeRecipientIds: mentions.map(mention => String(mention.user)),
    }).catch(console.error);

    await notifyMentions({ senderId: req.user.id, mentions, log }).catch(console.error);
    return res.status(201).json({ item: journalCommentItem(populated.toObject(), req.user.id) });
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Yorum eklenemedi." });
  }
});

/* ═══════════════════════════════════════════
   DELETE /api/logs/:id/comments/:commentId
═══════════════════════════════════════════ */
router.patch("/:id/comments/:commentId", ensureAuth, async (req, res) => {
  try {
    validateLikeId(req.params.id);
    validateLikeId(req.params.commentId);
    const { content } = req.body;
    if (typeof content !== "string" || !content.trim() || content.trim().length > 500)
      return res.status(400).json({ message: "Yorum 1–500 karakter olmalı." });
    const comment = await LogComment.findOne({ _id: req.params.commentId, log: req.params.id });
    if (!comment) return res.status(404).json({ message: "Yorum bulunamadı." });
    if (String(comment.author) !== String(req.user.id)) return res.status(403).json({ message: "Bu yorumu düzenleme yetkiniz yok." });
    const log = await Log.findById(req.params.id);
    if (!await canReadLog(log, req.user.id)) return res.status(404).json({ message: "Girdi bulunamadı." });
    const user = await User.findById(req.user.id).select("commentBanned").lean();
    if (user?.commentBanned) return res.status(403).json({ message: "Yorum yapma yetkiniz kısıtlanmış." });
    const previous = comment.mentions || [];
    comment.mentions = await resolveMentions(content.trim());
    comment.content = content.trim();
    await comment.save();
    await comment.populate([{ path: "author", select: commentAuthorFields }, { path: "replyToAuthor", select: "_id kullaniciAdi" }]);
    await notifyMentions({ senderId: req.user.id, mentions: comment.mentions, previous, log }).catch(console.error);
    return res.json({ item: journalCommentItem(comment.toObject(), req.user.id) });
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Yorum düzenlenemedi." });
  }
});

router.post("/:id/comments/:commentId/like", ensureAuth, async (req, res) => {
  try {
    validateLikeId(req.params.id);
    validateLikeId(req.params.commentId);
    const desired = desiredLike(req.body);
    const log = await Log.findById(req.params.id);
    if (!await canReadLog(log, req.user.id)) return res.status(404).json({ message: "Girdi bulunamadı." });

    const comment = await LogComment.findOneAndUpdate(
      { _id: req.params.commentId, log: log._id, author: { $nin: req.user.blockedCharacters || [] } },
      arrayLikeUpdate(req.user.id, desired),
      { new: true, select: "likes", timestamps: false },
    ).lean();
    if (!comment) return res.status(404).json({ message: "Yorum bulunamadı." });
    const { likeCount, likedByMe } = journalCommentItem(comment, req.user.id);
    return res.json({ likeCount, likedByMe });
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.status ? err.message : "Beğeni kaydedilemedi." });
  }
});

router.delete("/:id/comments/:commentId", ensureAuth, async (req, res) => {
  try {
    const comment = await LogComment.findById(req.params.commentId);
    if (!comment || String(comment.log) !== req.params.id) return res.status(404).json({ message: "Yorum bulunamadı." });
    const log = await Log.findById(req.params.id);
    const isCommentOwner = comment.author.toString() === String(req.user.id);
    const isLogOwner     = log?.author?.toString() === String(req.user.id);
    if (!isCommentOwner && !isLogOwner) return res.status(403).json({ message: "Yetki yok." });
    await comment.deleteOne();
    return res.json({ message: "Silindi." });
  } catch (err) {
    return res.status(500).json({ message: "Silinemedi." });
  }
});
