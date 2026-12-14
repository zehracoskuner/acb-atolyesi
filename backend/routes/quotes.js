import readerAccess from "../middlewares/readerAccess.js";
// routes/quotes.js
import express from "express";
import Quote   from "../models/Quote.js";
import Work from "../models/Work.js";
import Chapter from "../models/Chapter.js";
import ensureAuth from "../middlewares/ensureAuth.js";
import { QUOTE_POLICY } from '../config/reader.js';
import { serializeWorkAuthor } from '../services/publicWork.js';
import { readerPayload } from '../services/readerContent.js';
import { normalizeQuote } from '../../shared/quoteSource.js';
import { quotePoint, quoteWorkAllowed, quoteWorkFields, sourceRange, visibleQuotes } from '../services/quoteSources.js';

const router = express.Router();
router.use(readerAccess);
router.get('/policy', (_req, res) => res.json(QUOTE_POLICY));
const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);

/* ────────────────────────────────────────
   POST /api/quotes
   Yeni alıntı kaydet
──────────────────────────────────────── */
router.post("/", ensureAuth, async (req, res) => {
  try {
    const { workId, chapterId, text, contentVersion, start, end } = req.body;
    if (!validId(workId) || !validId(chapterId) || typeof text !== 'string' || text.length > QUOTE_POLICY.max * 6 ||
        typeof contentVersion !== 'string' || !/^[a-f\d]{64}$/.test(contentVersion) || !quotePoint(start) || !quotePoint(end))
      return res.status(400).json({ message: 'Alıntı eklemek için güncel okur ekranından bir pasaj seç.' });
    const work = await Work.findOne({ _id: workId, status: 'published' })
      .select(quoteWorkFields).populate('user', 'kullaniciAdi username').lean();
    if (!work) return res.status(404).json({ error: "Eser bulunamadı." });
    if (!quoteWorkAllowed(work, req.user)) {
      return res.status(428).json({ code: "MATURE_ACKNOWLEDGEMENT_REQUIRED", workId: String(work._id) });
    }
    if (!work.publishedChapterIds.some(id => String(id) === chapterId.toLowerCase())) return res.status(404).json({ message: 'Bölüm bulunamadı.' });
    const chapter = await Chapter.findOne({ _id: chapterId, work: work._id, status: 'published' })
      .select('title content').lean();
    if (!chapter) return res.status(404).json({ message: 'Bölüm bulunamadı.' });
    const payload = readerPayload(chapter);
    if (payload.contentVersion !== contentVersion) return res.status(409).json({ message: 'Bölüm güncellendi. Güncel metinden tekrar seç.' });
    const excerpt = sourceRange(payload, start, end);
    if (!excerpt || excerpt.text !== normalizeQuote(text)) return res.status(422).json({ message: 'Seçim bölümün kaynak metniyle eşleşmiyor.' });
    if (excerpt.text.length < QUOTE_POLICY.min || excerpt.text.length > QUOTE_POLICY.max)
      return res.status(422).json({ message: `Alıntı ${QUOTE_POLICY.min}–${QUOTE_POLICY.max} karakter olmalı.` });
    if (excerpt.wholeChapter && work.publishedChapterIds.length === 1) return res.status(422).json({ message: 'Eserin tamamı alıntılanamaz.' });

    const key = { user: req.user.id, work: work._id, text: excerpt.text };
    const snapshot = { ...key, workTitle: work.title, authorName: serializeWorkAuthor(work)?.kullaniciAdi || 'Anonim yazar',
      genre: work.universe?.genres?.[0] || 'belirtilmemiş', source: { chapter: chapter._id, chapterTitle: chapter.title, contentVersion, start, end } };
    let quote;
    try { quote = await Quote.create(snapshot); }
    catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await Quote.findOne(key).lean();
      const [item] = existing ? await visibleQuotes([existing], req.user, true) : [];
      return res.status(200).json({ item, existing: true });
    }

    const [item] = await visibleQuotes([quote.toObject()], req.user, true);
    return res.status(201).json({ item });

  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: "Bu alıntıyı zaten kaydetmişsin." });
    }
    console.error("Quote POST hatası:", err);
    return res.status(500).json({ error: "Alıntı kaydedilemedi." });
  }
});

/* ────────────────────────────────────────
   GET /api/quotes/my
   Giriş yapmış kullanıcının alıntıları (tümü)
   ?page=1&limit=20&genre=roman&tag=karakter
──────────────────────────────────────── */
router.get("/my", ensureAuth, async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit) || 20));
    const skip  = (page - 1) * limit;

    const filter = { user: req.user.id };
    if (req.query.genre) filter.genre = req.query.genre;
    if (req.query.tag)   filter.tags  = req.query.tag;

    const [items, total] = await Promise.all([
      Quote.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Quote.countDocuments(filter),
    ]);

    return res.json({
      items: await visibleQuotes(items, req.user, true),
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });

  } catch (err) {
    console.error("Quote GET /my hatası:", err);
    return res.status(500).json({ error: "Alıntılar yüklenemedi." });
  }
});

/* ────────────────────────────────────────
   GET /api/quotes/user/:userId
   Başka bir kullanıcının PUBLIC alıntıları
   (giriş gerekmez; gizli alıntı konsepti
    şu an modelde yok, tümü public sayılır)
   ?page=1&limit=20&genre=roman
──────────────────────────────────────── */
router.get("/user/:userId", async (req, res) => {
  if (!req.user) return res.status(401).json({ message: 'Herkese açık alıntıları görmek için giriş yap.' });
  try {
    const { userId } = req.params;

    // Geçerli bir ObjectId mi?
    if (!userId.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).json({ error: "Geçersiz kullanıcı ID." });
    }

    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit) || 20));
    const skip  = (page - 1) * limit;

    const filter = { user: userId };
    if (req.query.genre) filter.genre = req.query.genre;
    if (req.query.tag)   filter.tags  = req.query.tag;

    const [items, total] = await Promise.all([
      Quote.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Quote.countDocuments(filter),
    ]);

    return res.json({
      items: await visibleQuotes(items, req.user, String(req.user.id) === userId),
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });

  } catch (err) {
    console.error("Quote GET /user/:userId hatası:", err);
    return res.status(500).json({ error: "Alıntılar yüklenemedi." });
  }
});

/* ────────────────────────────────────────
   PATCH /api/quotes/:id/tags
   Alıntıya etiket ekle / güncelle
──────────────────────────────────────── */
router.patch("/:id/tags", ensureAuth, async (req, res) => {
  try {
    const { tags } = req.body;
    if (!Array.isArray(tags)) {
      return res.status(400).json({ error: "tags bir dizi olmalıdır." });
    }

    const quote = await Quote.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      { tags: tags.slice(0, 10) },
      { new: true, runValidators: true }
    );

    if (!quote) return res.status(404).json({ error: "Alıntı bulunamadı." });
    const [item] = await visibleQuotes([quote.toObject()], req.user, true);
    return res.json({ item });

  } catch (err) {
    console.error("Quote PATCH tags hatası:", err);
    return res.status(500).json({ error: "Etiketler güncellenemedi." });
  }
});

/* ────────────────────────────────────────
   DELETE /api/quotes/:id
   Alıntıyı sil (sadece sahibi)
──────────────────────────────────────── */
router.delete("/:id", ensureAuth, async (req, res) => {
  try {
    if (!validId(req.params.id)) return res.status(404).json({ error: 'Alıntı bulunamadı.' });
    const quote = await Quote.deleteOne({
      _id:  req.params.id,
      user: req.user.id,
    });

    if (!quote.deletedCount) return res.status(404).json({ error: "Alıntı bulunamadı." });
    return res.json({ success: true });

  } catch (err) {
    console.error("Quote DELETE hatası:", err);
    return res.status(500).json({ error: "Alıntı silinemedi." });
  }
});

export default router;
