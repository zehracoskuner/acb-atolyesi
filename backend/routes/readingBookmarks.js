import express from 'express';
import mongoose from 'mongoose';
import ensureAuth from '../middlewares/ensureAuth.js';
import readerAccess from '../middlewares/readerAccess.js';
import ReadingBookmark from '../models/ReadingBookmark.js';
import Chapter from '../models/Chapter.js';
import Work from '../models/Work.js';
import { bookmarkColors, defaultBookmarkColor } from '../../shared/bookmarkColors.js';

const router = express.Router();
router.use(readerAccess, ensureAuth);
const select = '-_id -__v -user';
const validId = value => typeof value === 'string' && mongoose.isObjectIdOrHexString(value);
const validKey = value => typeof value === 'string' && /^[a-z\d:._-]{1,120}$/i.test(value);
const ratio = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

router.get('/', async (req, res, next) => {
  try { res.json({ items: await ReadingBookmark.find({ user: req.user.id }).select(select).lean() }); }
  catch (error) { next(error); }
});

router.put('/:id', async (req, res, next) => {
  const { id } = req.params;
  const { workId, chapterId, color, note, createdAt, changedAt, deleted, version, paragraphId, location } = req.body;
  if (!validKey(id) || ![workId, chapterId].every(validId) || !Number.isSafeInteger(changedAt) || changedAt < 1 || changedAt > Date.now() + 300000)
    return res.status(400).json({ message: 'Geçersiz ayraç bilgisi.' });
  try {
    const key = { user: req.user.id, id };
    const current = await ReadingBookmark.findOne(key).select(select).lean();
    if (current && (String(current.workId) !== workId || String(current.chapterId) !== chapterId))
      return res.status(409).json({ message: 'Ayracın kaynak kimliği değiştirilemez.' });
    if (current && current.changedAt >= changedAt) return res.json({ item: current });
    const fields = { workId, chapterId, changedAt, deleted: deleted === true };
    if (fields.deleted) {
      fields.createdAt = current?.createdAt ?? changedAt;
    } else {
      if (!ratio(location?.scrollPosition) || location.scrollPosition > 100 || typeof version !== 'string' || version.length > 128 ||
          (paragraphId !== undefined && !validKey(paragraphId)) || (note !== undefined && (typeof note !== 'string' || note.length > 300)) ||
          (color !== undefined && !Object.hasOwn(bookmarkColors, color))) return res.status(400).json({ message: 'Geçersiz ayraç konumu veya notu.' });
      const anchor = location.anchor;
      if (anchor && (!validKey(anchor.id) || !ratio(anchor.fraction) || anchor.fraction > 1)) return res.status(400).json({ message: 'Geçersiz pasaj.' });
      const work = await Work.findOne({ _id: workId, status: 'published', publishedChapterIds: chapterId }).select('title coverImage contentWarning').lean();
      if (!work || work.contentWarning && !req.user.matureAcknowledgements?.some(value => String(value) === workId))
        return res.status(404).json({ message: 'Ayraç kaynağı artık erişilemiyor.' });
      const chapter = await Chapter.findOne({ _id: chapterId, work: workId, status: 'published' }).select('title order').lean();
      if (!chapter) return res.status(404).json({ message: 'Ayraç kaynağı artık erişilemiyor.' });
      Object.assign(fields, { workTitle: work.title, coverImage: work.coverImage, chapterTitle: chapter.title, order: chapter.order,
        location: { scrollPosition: location.scrollPosition, ...(anchor ? { anchor: { id: anchor.id, fraction: anchor.fraction } } : {}) },
        color: color || defaultBookmarkColor, note: note ?? '', version, paragraphId,
        createdAt: current?.createdAt ?? (Number.isSafeInteger(createdAt) && createdAt > 0 && createdAt <= changedAt ? createdAt : changedAt) });
    }
    try {
      await ReadingBookmark.updateOne({ ...key, workId, chapterId, changedAt: { $lt: changedAt } }, { $set: fields }, { upsert: !current });
    } catch (error) { if (error.code !== 11000) throw error; }
    const item = await ReadingBookmark.findOne(key).select(select).lean();
    res.json({ item });
  } catch (error) { next(error); }
});

export default router;
