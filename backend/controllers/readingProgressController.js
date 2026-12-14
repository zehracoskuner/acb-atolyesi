// backend/controllers/readingProgressController.js
import ReadingProgress from "../models/ReadingProgress.js";
import Chapter from "../models/Chapter.js";
import Work from "../models/Work.js";
import mongoose from "mongoose";

/* POST /api/reading-progress */
export const trackProgress = async (req, res) => {
  const receivedAt = Date.now();
  try {
    const { storyId, chapterId, scrollPosition } = req.body;
    const userId = req.user.id;

    if (!storyId || !chapterId)
      return res.status(400).json({ message: "storyId ve chapterId gerekli." });

    if (!mongoose.isValidObjectId(storyId) || !mongoose.isValidObjectId(chapterId) || !Number.isFinite(scrollPosition))
      return res.status(400).json({ message: "Geçersiz okuma ilerlemesi." });
    const work = await Work.findById(storyId).select("publishedChapterIds status").lean();
    if (work?.status !== "published" || !work?.publishedChapterIds?.some(id => String(id) === String(chapterId)))
      return res.status(404).json({ message: "Bölüm bu eserde yayında değil." });
    const chapter = await Chapter.findOne({ _id: chapterId, work: storyId, status: "published" }).select("order title").lean();
    if (!chapter)
      return res.status(404).json({ message: "Bölüm bulunamadı." });

    const savedAt = Number.isSafeInteger(req.body.savedAt) && req.body.savedAt > 0
      ? Math.min(req.body.savedAt, receivedAt) : receivedAt;
    const filter = {
      user: userId, story: storyId,
      $and: [
        { $or: [{ clientSavedAt: { $lte: savedAt } }, { clientSavedAt: { $exists: false } }] },
        { $or: [{ clearedAt: { $lt: savedAt } }, { clearedAt: { $exists: false } }] },
      ],
    };
    const update = {
      $set: {
        chapter: chapterId,
        chapterNumber:  chapter.order ?? 1,
        chapterTitle:   chapter.title ?? "",
        scrollPosition: scrollPosition >= 100 ? 100 : Math.min(99, Math.max(0, Math.round(scrollPosition))),
        clientSavedAt: savedAt,
      },
      $unset: { clearedAt: 1 },
    };
    try {
      await ReadingProgress.findOneAndUpdate(filter, update, { upsert: true, new: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      // The unique user/work row can be created by a concurrent write or already be newer.
      const saved = await ReadingProgress.findOneAndUpdate(filter, update, { new: true });
      if (!saved) return res.json({ ok: true, stale: true });
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error("trackProgress hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
};

/* GET /api/reading-progress/:storyId */
export const getProgressByStory = async (req, res) => {
  try {
    const userId  = req.user.id;
    const storyId = req.params.storyId;

    if (!mongoose.isValidObjectId(storyId)) return res.status(400).json({ message: "Geçersiz eser." });
    const progress = await ReadingProgress.findOne({
      user:  userId,
      story: storyId,
    }).lean();

    if (!progress) return res.json({ found: false });
    if (progress.clearedAt != null) return res.json({ found: false, clearedAt: progress.clearedAt });
    const [work, chapter] = await Promise.all([
      Work.findById(storyId).select("publishedChapterIds status").lean(),
      Chapter.findOne({ _id: progress.chapter, work: storyId, status: "published" }).select("order title").lean(),
    ]);
    if (!chapter || work?.status !== "published" || !work?.publishedChapterIds?.some(id => String(id) === String(progress.chapter))) return res.json({ found: false });

    return res.json({
      found:          true,
      chapterNumber: chapter.order,
      chapterTitle: chapter.title,
      updatedAt: progress.updatedAt,
      ...(progress.clientSavedAt ? { savedAt: progress.clientSavedAt } : {}),
      chapterId:      String(progress.chapter),
      scrollPosition: progress.scrollPosition ?? 0,
    });
  } catch (err) {
    console.error("getProgressByStory hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
};

/* GET /api/reading-progress */
export const getMyProgress = async (req, res) => {
  try {
    const userId = req.user.id;
    const records = await ReadingProgress.find({ user: userId, clearedAt: { $exists: false } })
      .populate({ path: 'story', select: '_id title coverImage status publishedChapterIds user isAnonymous', populate: { path: 'user', select: 'kullaniciAdi username' } })
      .populate("chapter", "_id title order work status")
      .sort({ updatedAt: -1 })
      .lean();
    const items = records.filter(item => item.story?.status === "published" && item.chapter?.status === "published" &&
      String(item.chapter.work) === String(item.story._id) && item.story.publishedChapterIds?.some(id => String(id) === String(item.chapter._id)))
      .map(item => {
        const { user, isAnonymous, ...story } = item.story;
        return { ...item, story: { ...story, ...(user && !isAnonymous ? { author: { _id: user._id, kullaniciAdi: user.kullaniciAdi, username: user.username } } : {}) } };
      });
    const completed = items.filter(item => item.scrollPosition >= 100);
    if (!completed.length) return res.json({ items });

    const published = new Map(completed.map(item => [String(item.story._id), new Set(item.story.publishedChapterIds.map(String))]));
    const chapters = await Chapter.find({
      _id: { $in: [...new Set([...published.values()].flatMap(ids => [...ids]))] },
      work: { $in: [...published.keys()] }, status: "published",
    }).select("_id work title order").lean();
    const byWork = new Map();
    for (const { _id, work, title, order } of chapters) {
      const key = String(work);
      if (!published.get(key)?.has(String(_id))) continue;
      const list = byWork.get(key) || [];
      list.push({ _id, title, order });
      byWork.set(key, list);
    }
    // Match the mobile reader's ordering, including tied and unnumbered legacy chapters.
    const number = order => Number.isSafeInteger(order) && order >= 0 ? order : Infinity;
    for (const list of byWork.values()) list.sort((a, b) => number(a.order) - number(b.order) || String(a._id).localeCompare(String(b._id)));

    return res.json({ items: items.map(item => {
      if (item.scrollPosition < 100) return item;
      const list = byWork.get(String(item.story._id)) || [];
      const index = list.findIndex(chapter => String(chapter._id) === String(item.chapter._id));
      return { ...item, nextChapter: index >= 0 ? list[index + 1] || null : null };
    }) });
  } catch (err) {
    console.error("getMyProgress hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
};
export const clearProgress = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.storyId)) return res.status(400).json({ message: "Geçersiz eser." });
  try {
    const story = req.params.storyId;
    const work = await Work.exists({ _id: story });
    const owner = { user: req.user.id, story };
    // Keep only the clearing time so an older offline write cannot restore the removed position.
    const update = {
      $max: { clearedAt: Date.now() },
      $unset: { chapter: 1, chapterNumber: 1, chapterTitle: 1, scrollPosition: 1, clientSavedAt: 1 },
    };
    try {
      await ReadingProgress.updateOne(owner, update, { upsert: !!work, setDefaultsOnInsert: false });
    } catch (error) {
      if (error.code !== 11000) throw error;
      await ReadingProgress.updateOne(owner, update);
    }
    return res.json({ ok: true });
  } catch { return res.status(500).json({ message: "Sunucu hatası." }); }
};
