import readerAccess from "../middlewares/readerAccess.js";
import express from "express";
import mongoose from "mongoose";
import Work from "../models/Work.js";
import CharacterGuide from "../models/CharacterGuide.js";
import CharacterProfile from "../models/CharacterProfile.js";
import { readFeed } from "../services/feed.js";
import { CHARACTER_ACCOUNT } from "../config/accountTypes.js";
import { listPage, literalRegex } from "../services/discovery.js";
import { publicCharacterGuide } from "./characterGuide.js";
import Chapter from "../models/Chapter.js";
import User from "../models/User.js";
import Log from "../models/Log.js";
import { visibleJournal } from "../services/logAccess.js";
import { profileJournalPage } from "../services/journal.js";
import { requireLiveWritingResultExtras } from '../config/liveWritingEvents.js';
import { readProfileAchievements, readProfileWorkshopText } from '../services/liveWritingAchievements.js';
import { liveWritingHandler, pageNumber } from './liveWritingEvents.js';
import { notifyFollow } from "../services/notificationService.js";
import { getPublishedChapterIdsByWork } from "../services/publishedChapters.js";
import { PUBLIC_WORK_FIELDS, serializePublicWork, serializePublicWorkCard } from "../services/publicWork.js";
import ensureAuth, { optionalAuth } from "../middlewares/ensureAuth.js";
import { readerPayload, readerPreviewPayload, previewLimit, stripChapterParagraphIds } from '../services/readerContent.js';
import { characterWorkPopulation, publicCharacter, hasBlockedCharacter } from "../services/publicCharacter.js";
import { chapterNumber, orderedChapters } from "../../shared/chapterOrder.js";

const router = express.Router();
router.use(readerAccess);
router.use("/works/:id/character-guide", publicCharacterGuide);

router.get("/characters-online/logs", async (req, res, next) => {
  try {
    const { page } = listPage(req.query);
    const { items, hasMore } = await readFeed({
      viewerId: req.user?.id, blockedCharacters: req.user?.blockedCharacters,
      scope: "characters", page, activeCharactersOnly: req.query.activeOnly === "1",
    });
    res.json({ items, hasMore });
  } catch (error) { next(error); }
});

router.get("/characters-online", async (req, res, next) => {
  try {
    const { page, limit } = listPage(req.query, 12);
    const profiles = await CharacterProfile.find({
      status: req.query.activeOnly === "1" ? "active" : { $ne: "archived" },
      user: { $nin: req.user?.blockedCharacters || [] },
    }).select("characterName displayName user work")
      .populate({ path: "user", select: "kullaniciAdi avatarUrl", match: { accountType: CHARACTER_ACCOUNT } })
      .populate({ path: "work", select: "title", match: { status: "published" } })
      .sort({ _id: -1 }).skip((page - 1) * limit).limit(limit + 1).lean();
    res.json({
      items: profiles.slice(0, limit).filter(profile => profile.user).map(profile => ({
        id: profile.user._id, name: profile.displayName || profile.characterName, username: profile.user.kullaniciAdi,
        avatarUrl: profile.user.avatarUrl, work: profile.work,
      })),
      hasMore: profiles.length > limit,
    });
  } catch (error) { next(error); }
});

// The viewer identity comes from authentication, never from the request body.
router.post("/works/:id/mature-acknowledgement", ensureAuth, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Geçersiz eser ID." });
    const work = await Work.findOne({ _id: req.params.id, status: "published" }).select("contentWarning");
    if (!work) return res.status(404).json({ message: "Eser bulunamadı." });
    if (work.contentWarning) await User.updateOne({ _id: req.user.id }, { $addToSet: { matureAcknowledgements: work._id } });
    return res.json({ acknowledged: true });
  } catch (err) { next(err); }
});

router.get("/works/:id/reading-access", ensureAuth, async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Geçersiz eser ID." });
    const work = await Work.findOne({ _id: req.params.id, status: "published" }).select("contentWarning");
    if (!work) return res.status(404).json({ message: "Eser bulunamadı." });
    if (work.contentWarning && !req.user.matureAcknowledgements.some(id => String(id) === String(work._id))) {
      return res.status(428).json({ code: "MATURE_ACKNOWLEDGEMENT_REQUIRED", workId: String(work._id) });
    }
    return res.json({ allowed: true });
  } catch (err) { next(err); }
});

function isValidId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

/* ═══════════════════════════════════════════
   GET /api/public/explore
═══════════════════════════════════════════ */
router.get("/explore", async (req, res) => {
  try {
    const works = await Work.find({
      status: "published",
      publishedChapterIds: { $exists: true, $not: { $size: 0 } },
    })
      .select(PUBLIC_WORK_FIELDS)
      .populate("user", "_id kullaniciAdi avatarUrl")
      .sort({ updatedAt: -1 })
      .limit(50);

    const publishedIdsByWork = await getPublishedChapterIdsByWork(works);
    const items = works.map(work => serializePublicWorkCard(work, publishedIdsByWork.get(String(work._id))));

    return res.json({ items });
  } catch (err) {
    console.error("GET /explore hatası:", err);
    return res.status(500).json({ message: "Kütüphane yüklenemedi." });
  }
});

/* ═══════════════════════════════════════════
   GET /api/public/works/:id
═══════════════════════════════════════════ */
router.get("/works/:id", async (req, res) => {
  try {
    if (!isValidId(req.params.id))
      return res.status(400).json({ message: "Geçersiz eser ID." });

    const work = await Work.findOne({ _id: req.params.id, status: "published" })
      .select(PUBLIC_WORK_FIELDS)
      .populate("user", "_id kullaniciAdi avatarUrl");

    if (!work) return res.status(404).json({ message: "Eser bulunamadı." });

    const publishedIdsByWork = await getPublishedChapterIdsByWork([work]);
    return res.json({ item: {
      ...serializePublicWork(work, publishedIdsByWork.get(String(work._id))),
      ...((await CharacterGuide.exists({ _id: work._id, enabled: true })) ? { hasCharacterGuide: true } : {}),
      isOwner: !!req.user && String(work.user?._id || work.user) === String(req.user.id),
    } });
  } catch (err) {
    console.error("GET /works/:id hatası:", err);
    return res.status(500).json({ message: "Eser detayları alınamadı." });
  }
});

/* ═══════════════════════════════════════════
   GET /api/public/works/:id/chapters
═══════════════════════════════════════════ */
router.get("/works/:id/chapters", async (req, res) => {
  try {
    if (!isValidId(req.params.id))
      return res.status(400).json({ message: "Geçersiz eser ID." });

    const work = await Work.findById(req.params.id).select("_id status publishedChapterIds");
    if (!work) return res.status(404).json({ message: "Eser bulunamadı." });

    // Sadece yayında eserler okunabilir
    if (work.status !== "published") return res.json({ items: [] });

    const publishedIds = work.publishedChapterIds ?? [];
    if (publishedIds.length === 0) return res.json({ items: [] });

    // Liste tek başına yeterli değil: bölüm bu esere ait ve yayında olmalı.
    // Sıra: narrative order (chapter.order), publish sırası değil.
    const chapters = await Chapter.find({
      _id: { $in: publishedIds }, work: work._id, status: "published",
    }).select("_id title order").sort({ order: 1, _id: 1 });

    const ordered = orderedChapters(chapters);
    const accessible = !req.user && req.query.reader === '1' ? ordered.slice(0, 1) : ordered;
    return res.json({ items: accessible.map(ch => ({ _id: ch._id, title: ch.title, order: chapterNumber(ch.order) })), preview: !req.user });
  } catch (err) {
    console.error("GET /works/:id/chapters hatası:", err);
    return res.status(500).json({ message: "Bölümler yüklenemedi." });
  }
});

router.get('/works/:id/offline-manifest', ensureAuth, async (req, res, next) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Geçersiz eser.' });
  try {
    const work = await Work.findOne({ _id: req.params.id, status: 'published', contentWarning: { $ne: true } }).select('publishedChapterIds').lean();
    if (!work) return res.status(404).json({ message: 'Bu eser çevrimdışı okumaya açık değil.' });
    const items = [];
    // `content` is the live version even while an edited revision is in review.
    const published = { _id: { $in: work.publishedChapterIds || [] }, work: work._id, status: 'published' };
    for await (const chapter of Chapter.find(published).select('title order content').lean().cursor()) {
      const { blocks, contentVersion } = readerPayload(chapter);
      items.push({ _id: chapter._id, title: chapter.title, order: chapterNumber(chapter.order), contentVersion, bytes: Buffer.byteLength(JSON.stringify(blocks)) });
    }
    res.json({ items: orderedChapters(items) });
  } catch (error) { next(error); }
});

// Full text is fetched one chapter at a time after authentication.
router.get("/works/:id/chapters/:chapterId", ensureAuth, async (req, res) => {
  try {
    const { id, chapterId } = req.params;
    if (!isValidId(id) || !isValidId(chapterId))
      return res.status(400).json({ message: "Geçersiz eser veya bölüm ID." });
    const work = await Work.findOne({ _id: id, status: "published" })
      .select("_id publishedChapterIds contentWarning");
    if (!work || !work.publishedChapterIds?.some(value => String(value) === chapterId.toLowerCase()))
      return res.status(404).json({ message: "Bölüm bulunamadı." });
    if (work.contentWarning && !req.user.matureAcknowledgements.some(id => String(id) === String(work._id))) {
      return res.status(428).json({ code: "MATURE_ACKNOWLEDGEMENT_REQUIRED", workId: String(work._id) });
    }
    const chapter = await Chapter.findOne({ _id: chapterId, work: work._id, status: "published" })
      .select("_id title order content media");
    if (!chapter) return res.status(404).json({ message: "Bölüm bulunamadı." });
    return res.json({ item: { _id: chapter._id, title: chapter.title, order: chapter.order, content: stripChapterParagraphIds(chapter.content), media: chapter.media || [], ...readerPayload(chapter) } });
  } catch {
    return res.status(500).json({ message: "Bölüm yüklenemedi." });
  }
});

// Guests never receive a full chapter, hidden media, or later chapter excerpts.
router.get('/works/:id/preview', async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Geçersiz eser.' });
    const work = await Work.findOne({ _id: req.params.id, status: 'published' }).select('_id publishedChapterIds contentWarning');
    if (!work || work.contentWarning) return res.status(404).json({ message: 'Önizleme kullanılamıyor.' });
    const published = { _id: { $in: work.publishedChapterIds || [] }, work: work._id, status: 'published' };
    const [first] = orderedChapters(await Chapter.find(published).select('_id order').sort({ order: 1, _id: 1 }));
    const chapter = first && await Chapter.findOne({ ...published, _id: first._id }).select('_id title order content');
    if (!chapter) return res.status(404).json({ message: 'Yayınlanmış bölüm bulunamadı.' });
    res.json({ preview: true, limit: previewLimit(), item: { _id: chapter._id, title: chapter.title, order: chapter.order, media: [], ...readerPreviewPayload(chapter) } });
  } catch (error) { next(error); }
});

/* ═══════════════════════════════════════════
   GET /api/public/profile/:id
═══════════════════════════════════════════ */
router.get("/profile/:id", optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const query = isValidId(id)
      ? { _id: id }
      : { kullaniciAdi: { $regex: new RegExp(`^${literalRegex(id).source}$`, "i") } };

    const fields = "_id accountType role kullaniciAdi bio location website avatarUrl bannerImage followers following createdAt";
    const user = await User.findOne(query).select(fields) || (
      /^char_[a-f0-9]{24}$/i.test(id) && await User.findOne({ _id: id.slice(5), accountType: CHARACTER_ACCOUNT }).select(fields)
    );

    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    const isFollowedByMe = !!req.user && (user.followers?.some(
      (id) => String(id) === req.user.id
    ) ?? false);

    const isCharacter = user.accountType === CHARACTER_ACCOUNT;
    const character = isCharacter && await CharacterProfile.findOne({ user: user._id }).select("characterName displayName work status")
      .populate(characterWorkPopulation).lean();
    if (character?.status === "archived") return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    const counts = isCharacter
      ? { postCount: await Log.countDocuments({ author: user._id, visibility: "public", ...visibleJournal }) }
      : { workCount: await Work.countDocuments({ user: user._id, status: "published", isAnonymous: { $ne: true } }) };

    return res.json({
      user: {
        _id:            user._id,
        username:       user.kullaniciAdi,
        kullaniciAdi:   user.kullaniciAdi,
        bio:            user.bio          ?? "",
        location:       user.location     ?? "",
        website:        user.website      ?? "",
        avatarUrl:      user.avatarUrl    ?? "",
        bannerImage:    user.bannerImage  ?? "",
        followerCount:  user.followers?.length  ?? 0,
        followingCount: user.following?.length  ?? 0,
        followers:      user.followers    ?? [],
        following:      user.following    ?? [],
        createdAt:      user.createdAt,
        isAdmin:        !isCharacter && user.role === "admin",
        isFollowedByMe,
        ...counts,
        ...(isCharacter ? {
          fictionalCharacter: publicCharacter(character, user.kullaniciAdi),
          ...(hasBlockedCharacter(req.user, user._id) ? { isBlockedByMe: true } : {}),
        } : {}),
      },
    });
  } catch (err) {
    console.error("GET /profile/:id hatası:", err);
    return res.status(500).json({ message: "Profil yüklenemedi." });
  }
});

router.get('/profile/:id/workshop-achievements', requireLiveWritingResultExtras, liveWritingHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(await readProfileAchievements(req.params.id, req.query.view ?? 'awards', pageNumber(req.query.page), req.query.organization, req.query.format));
}));
router.get('/profile/:id/workshop-achievements/text/:event', requireLiveWritingResultExtras, liveWritingHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json(await readProfileWorkshopText(req.params.id, req.params.event));
}));

router.get("/profile/:id/connections", async (req, res, next) => {
  try {
    const { id } = req.params;
    const { type } = req.query;
    if (!isValidId(id) || !["followers", "following", "blocked"].includes(type)) {
      return res.status(400).json({ message: "Geçersiz takip listesi." });
    }
    if (type === "blocked" && req.user?.id !== id) return res.sendStatus(403);
    const { page, limit } = listPage(req.query, 30);
    const field = type === "blocked" ? "blockedCharacters" : type;
    const rows = await User.aggregate([
      { $match: { _id: new mongoose.Types.ObjectId(id) } },
      { $project: { connections: "$" + field } },
      { $unwind: { path: "$connections", includeArrayIndex: "position" } },
      ...(type !== "blocked" ? [{ $match: { connections: { $nin: req.user?.blockedCharacters || [] } } }] : []),
      { $lookup: { from: User.collection.name, localField: "connections", foreignField: "_id", as: "account",
        pipeline: [{ $project: { kullaniciAdi: 1, avatarUrl: 1, accountType: 1 } }] } },
      { $unwind: "$account" },
      { $lookup: { from: CharacterProfile.collection.name, localField: "connections", foreignField: "user", as: "character",
        pipeline: [{ $project: { status: 1, displayName: 1, characterName: 1 } }] } },
      { $match: { "character.status": { $ne: "archived" } } },
      { $sort: { position: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit + 1 },
      { $project: { account: 1, character: { $first: "$character" } } },
    ]);
    res.json({ items: rows.slice(0, limit).map(({ account, character }) => ({
      _id: account._id, kullaniciAdi: account.kullaniciAdi, avatarUrl: account.avatarUrl,
      ...(account.accountType === CHARACTER_ACCOUNT ? { fictionalCharacter: publicCharacter(character, account.kullaniciAdi) } : {}),
    })), hasMore: rows.length > limit });
  } catch (error) { next(error); }
});

router.put("/profile/:id/block", ensureAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { blocked } = req.body || {};
    if (!isValidId(id) || typeof blocked !== "boolean") {
      return res.status(400).json({ message: "Geçersiz engelleme isteği." });
    }
    if (!await User.exists({ _id: id, accountType: CHARACTER_ACCOUNT })) {
      return res.status(404).json({ message: "Karakter bulunamadı." });
    }
    await User.updateOne({ _id: req.user.id }, blocked
      ? { $addToSet: { blockedCharacters: id } } : { $pull: { blockedCharacters: id } });
    res.json({ blocked });
  } catch (error) { next(error); }
});

/* ═══════════════════════════════════════════
   GET /api/public/profile/:id/works
═══════════════════════════════════════════ */
router.get("/profile/:id/works", async (req, res) => {
  try {
    const { id } = req.params;
    const query = isValidId(id)
      ? { _id: id }
      : { kullaniciAdi: { $regex: new RegExp(`^${literalRegex(id).source}$`, "i") } };

    const user = await User.findOne(query).select("_id");
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    // Anonim eseri yazarın profilinde listelemek bile kimliğini açığa çıkarır.
    const works = await Work.find({ user: user._id, status: "published", isAnonymous: { $ne: true } })
      .select(PUBLIC_WORK_FIELDS)
      .populate("user", "_id kullaniciAdi avatarUrl")
      .sort({ updatedAt: -1 });

    const publishedIdsByWork = await getPublishedChapterIdsByWork(works);
    const items = works.map(work => serializePublicWorkCard(work, publishedIdsByWork.get(String(work._id))));

    return res.json({ items });
  } catch (err) {
    console.error("GET /profile/:id/works hatası:", err);
    return res.status(500).json({ message: "Eserler yüklenemedi." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/public/profile/:id/follow
═══════════════════════════════════════════ */
router.post("/profile/:id/follow", ensureAuth, async (req, res) => {
  try {
    const requesterId = req.user.id;

    const targetUser = await User.findById(req.params.id);
    if (!targetUser) return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    if (hasBlockedCharacter(req.user, targetUser._id)) {
      return res.status(403).json({ message: "Takip etmek için karakterin engelini kaldırın." });
    }
    if (targetUser.accountType === CHARACTER_ACCOUNT && await CharacterProfile.exists({ user: targetUser._id, status: "archived" })) {
      return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    }

    if (targetUser._id.toString() === String(requesterId))
      return res.status(400).json({ message: "Kendinizi takip edemezsiniz." });

    const requester = await User.findById(requesterId);
    if (!requester) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    const alreadyFollowing = requester.following?.some(
      (id) => id.toString() === targetUser._id.toString()
    );

    if (alreadyFollowing) {
      await User.findByIdAndUpdate(requesterId, { $pull: { following: targetUser._id } });
      const updated = await User.findByIdAndUpdate(
        targetUser._id,
        { $pull: { followers: requesterId } },
        { new: true }
      ).select("followers");

      return res.json({ following: false, followerCount: updated.followers.length });
    } else {
      await User.findByIdAndUpdate(requesterId, { $addToSet: { following: targetUser._id } });
      const updated = await User.findByIdAndUpdate(
        targetUser._id,
        { $addToSet: { followers: requesterId } },
        { new: true }
      ).select("followers");

      notifyFollow({
        senderId: requesterId,
        receiverId: targetUser._id.toString(),
      }).catch(console.error);

      return res.json({ following: true, followerCount: updated.followers.length });
    }
  } catch (err) {
    console.error("POST /profile/:id/follow hatası:", err);
    return res.status(500).json({ message: "İşlem başarısız." });
  }
});

/* ═══════════════════════════════════════════
   GET /api/public/profile/:userId/logs
   Bir kullanıcının public günlük girdileri
   (followers/private görünürlüklü girdiler hariç)
═══════════════════════════════════════════ */
router.get("/profile/:userId/logs", async (req, res) => {
  try {
    const userId = req.params.userId.toLowerCase();
    if (!isValidId(userId))
      return res.status(400).json({ message: "Geçersiz kullanıcı ID." });
    if (hasBlockedCharacter(req.user, userId)) return res.json({ items: [] });

    const limit = Math.max(1, Math.min(30, parseInt(req.query.limit) || 20));
    const page  = Math.max(1,  parseInt(req.query.page)  || 1);
    const { logs } = await profileJournalPage({ query: { author: userId, visibility: "public" },
      page, limit, includeTotal: false });

    const { logCommentCounts } = await import("../services/logCommentCounts.js");
    const counts = await logCommentCounts(logs, req.user?.blockedCharacters);
    const items = logs.map((l) => ({
      _id:       l._id,
      commentCount: counts.get(String(l._id)) ?? 0,
      content:   l.content,
      visibility: l.visibility,
      isPinned: l.isPinned,
      likeCount: l.likes?.length ?? 0,
      likedByMe: !!req.user && (l.likes || []).some(id => String(id) === String(req.user.id)),
      relatedWork: l.relatedWork
        ? { _id: l.relatedWork._id, title: l.relatedWork.title }
        : null,
      createdAt: l.createdAt,
    }));

    return res.json({ items });
  } catch (err) {
    console.error("GET /public/profile/:userId/logs hatası:", err);
    return res.status(500).json({ message: "Günlükler yüklenemedi." });
  }
});

export default router;
