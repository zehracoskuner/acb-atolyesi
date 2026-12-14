import readerAccess from "../middlewares/readerAccess.js";
// routes/user.js
import express from "express";
import rateLimit from 'express-rate-limit';
import emailChange from "./emailChange.js";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import Work from "../models/Work.js";
import Chapter from "../models/Chapter.js";
import { eraseAccount } from "../services/accountDeletion.js";
import { requestDeletionProof } from '../services/accountDeletionProof.js';
import { cookieOptions } from "../services/authSession.js";
import { serializeWorkAuthor } from "../services/publicWork.js";
import ReadingList from "../models/ReadingList.js";
import ensureAuth from "../middlewares/ensureAuth.js";
import uploadOrigin from "../middlewares/uploadOrigin.js";
import { uploadLimiter } from "../middlewares/rateLimiter.js";
import { UploadRateStore } from '../services/uploadRateStore.js';
import upload from "../config/cloudinary.js";
import { withImageChange } from "../services/imageAssets.js";
import { updateWritingStreak } from "../utils/streak.js";
import { readCoachPreference } from "../services/developmentConsent.js";
import { notePlainText } from "../utils/richNote.js";
import { DEVELOPMENT_COACH_LAUNCH_ENABLED } from "../../shared/features.js";
import { hasGoogleIdentity } from "../utils/googleUpsert.js";

const router = express.Router();
router.use(readerAccess);
router.use(emailChange);

// Match cover uploads: IP attempts, source verification, auth, account attempts.
router.post(["/avatar", "/banner"], uploadLimiter, uploadOrigin);

// Tüm rotalar giriş gerektirir
router.use(ensureAuth);

router.get("/chapter-ai-consent", async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("chapterAiConsentAt").lean();
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    return res.json({ enabled: Boolean(user.chapterAiConsentAt) });
  } catch {
    return res.status(503).json({ message: "Bölüm okuma izni yüklenemedi." });
  }
});

router.patch("/chapter-ai-consent", async (req, res) => {
  const { enabled } = req.body ?? {};
  if (typeof enabled !== "boolean") return res.status(400).json({ message: "Geçersiz bölüm okuma izni." });
  try {
    const update = enabled
      ? { $set: { chapterAiConsentAt: new Date() } }
      : { $unset: { chapterAiConsentAt: 1 } };
    const result = await User.updateOne({ _id: req.user.id }, update);
    if (!result.matchedCount) return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    return res.json({ enabled });
  } catch {
    return res.status(503).json({ message: "Bölüm okuma izni kaydedilemedi." });
  }
});

router.get("/development-coach", async (req, res) => {
  try { res.json({ preference: await readCoachPreference(req.user.id) }); }
  catch (error) { res.status(error.status || 503).json({ message: "Tercihin yüklenemedi." }); }
});
router.patch("/development-coach", async (req, res) => {
  const preference = req.body?.preference;
  if (!DEVELOPMENT_COACH_LAUNCH_ENABLED && preference === "enabled") return res.status(503).json({ code: "DEVELOPMENT_COMING_SOON", message: "Gelişim Koçu beta aşamasında. Çok yakında." });
  if (!["enabled", "disabled"].includes(preference)) return res.status(400).json({ message: "Geçersiz tercih." });
  try {
    const updated = await User.updateOne({ _id: req.user.id }, { $set: { "settings.developmentCoach": preference } });
    if (!updated.matchedCount) return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    res.json({ preference, message: preference === "enabled"
      ? "Gelişim Koçu açıldı."
      : "Gelişim Koçu kapatıldı. Önceki notların korunur." });
  } catch { res.status(503).json({ message: "Tercihin kaydedilemedi. Tekrar dene." }); }
});

/* ─── 1. Profil Bilgilerini Getir ─── */
// GET /api/user/profile
router.get("/profile", async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("-sifreHash -password -emailVerifyToken -emailVerifyExpires -emailVerifyOtp -emailVerifyOtpExpires -passwordResetToken -passwordResetExpires -passwordResetOtp -passwordResetOtpExpires");
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    const works = await Work.find({ user: req.user.id }).select("status likeCount").lean();
    const stats = {
      totalWorks: works.length,
      publishedWorks: works.filter(work => work.status === "published").length,
      totalWords: null,
      totalViews: null,
      totalLikes: works.reduce((total, work) => total + (work.likeCount ?? 0), 0),
    };

    const userObj = user.toObject();
    userObj.followerCount  = user.followers?.length  ?? 0;
    userObj.followingCount = user.following?.length  ?? 0;
    if (req.user.blockedCharacters?.length) userObj.blockedCharacterCount = req.user.blockedCharacters.length;

    res.json({ user: userObj, stats });
  } catch (err) {
    console.error("Profil Getirme Hatası:", err);
    res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─── 2. Profil Güncelle ─── */
// PATCH /api/user/profile
//
// FIX: Frontend hem "kullaniciAdi" hem "username" gönderebilir.
//      User modelinde field adı "kullaniciAdi" — ikisi de kabul ediliyor.
//      Kullanıcı adı değişiyorsa benzersizlik kontrolü yapılıyor.
router.patch("/profile", async (req, res) => {
  try {
    const {
      kullaniciAdi,
      username,        // frontend uyumluluk için alternatif alan adı
      bio,
      location,
      website,
    } = req.body;

    // Kullanıcı adı: kullaniciAdi veya username'den birini al
    const newUsername = (kullaniciAdi || username || "").trim();

    const updates = {};

    if (newUsername) {
      // Geçerlilik kontrolü
      if (newUsername.length < 3) {
        return res.status(400).json({ message: "Kullanıcı adı en az 3 karakter olmalıdır." });
      }
      if (newUsername.length > 30) {
        return res.status(400).json({ message: "Kullanıcı adı en fazla 30 karakter olabilir." });
      }
      if (/[^a-zA-Z0-9_çÇğĞıİöÖşŞüÜ]/.test(newUsername)) {
        return res.status(400).json({ message: "Kullanıcı adında geçersiz karakter var." });
      }

      // Benzersizlik kontrolü (kendisi hariç)
      const existing = await User.findOne({
        kullaniciAdi: newUsername,
        _id: { $ne: req.user.id },
      });
      if (existing) {
        return res.status(409).json({ message: "Bu kullanıcı adı zaten kullanılıyor." });
      }

      updates.kullaniciAdi = newUsername;
    }

    // Diğer alanlar — undefined gelirse güncelleme
    if (bio      !== undefined) updates.bio      = bio.trim();
    if (location !== undefined) updates.location = location.trim();
    if (website  !== undefined) updates.website  = website.trim();

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "Güncellenecek alan bulunamadı." });
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user.id,
      { $set: updates },
      { new: true, runValidators: true }
    ).select("-sifreHash -password -emailVerifyToken -emailVerifyExpires -emailVerifyOtp -emailVerifyOtpExpires -passwordResetToken -passwordResetExpires -passwordResetOtp -passwordResetOtpExpires");

    if (!updatedUser) {
      return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    }

    res.json({ user: updatedUser, message: "Profil güncellendi." });
  } catch (err) {
    // Mongoose unique index ihlali
    if (err.code === 11000) {
      return res.status(409).json({ message: "Bu kullanıcı adı zaten kullanılıyor." });
    }
    console.error("Profil Güncelleme Hatası:", err);
    res.status(500).json({ message: "Güncelleme başarısız." });
  }
});

/* ─── 3. Şifre Değiştir ─── */
// PATCH /api/user/password
router.patch("/password", async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: "Mevcut ve yeni şifre gereklidir." });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: "Yeni şifre en az 6 karakter olmalıdır." });
    }

    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    const isMatch = await bcrypt.compare(currentPassword, user.sifreHash);
    if (!isMatch) {
      return res.status(400).json({ message: "Mevcut şifre yanlış." });
    }

    const hashed = await bcrypt.hash(newPassword, 12);
    await User.findByIdAndUpdate(
      req.user.id,
      { $set: { sifreHash: hashed } },
      { runValidators: false }
    );

    res.json({ message: "Şifre başarıyla değiştirildi." });
  } catch (err) {
    console.error("Şifre Değiştirme Hatası:", err);
    res.status(500).json({ message: "Şifre değiştirilemedi." });
  }
});

/* ─── 5. İlk Şifre Belirle (Google ile kayıt olanlar) ─── */
// PATCH /api/user/set-password
router.patch("/set-password", async (req, res) => {
  try {
    const { newPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ message: "Şifre en az 6 karakter olmalı." });
    }

    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    if (user.sifreHash) {
      return res.status(400).json({
        message: "Zaten şifreniz var. Değiştirmek için mevcut şifrenizi girin.",
      });
    }

    if (!hasGoogleIdentity(user)) {
      return res.status(400).json({ message: "İlk şifreni doğrulanmış e-posta adresinle şifre sıfırlama ekranından belirle." });
    }
    const hashed = await bcrypt.hash(newPassword, 12);
    const changed = await User.updateOne(
      { _id: req.user.id, sifreHash: null, googleId: user.googleId },
      { $set: { sifreHash: hashed, authProvider: "both" } }
    );
    if (!changed.modifiedCount) return res.status(409).json({ message: "Şifren bu sırada değişti. Yeniden giriş yap." });

    res.json({ message: "Şifre belirlendi." });
  } catch (err) {
    console.error("set-password hatası:", err);
    res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─── 6. Okuma Listelerini Getir ─── */
// GET /api/user/reading-lists
router.get("/reading-lists", async (req, res) => {
  try {
    const lists = await ReadingList.find({ owner: req.user.id })
      .populate({
        path:   "works.work",
        select: "title coverImage genres author",
        populate: { path: "author", select: "kullaniciAdi" },
      })
      .sort({ updatedAt: -1 });

    res.json({ items: lists });
  } catch (err) {
    console.error("Okuma Listesi Getirme Hatası:", err);
    res.status(500).json({ message: "Okuma listeleri yüklenemedi." });
  }
});

/* ─── 7. Kullanıcının Eserlerini Getir ─── */
// GET /api/user/works
//
// FIX: status hesaplaması düzeltildi.
//      Eski kod publishedChapterIds.length > 0 ise "published" sayıyordu —
//      bu Work modelindeki gerçek status field'ını yok sayıyordu.
router.get("/works", async (req, res) => {
  try {
    const works = await Work.find({ user: req.user.id })
      .populate("user", "_id kullaniciAdi avatarUrl").sort({ updatedAt: -1 });

    // Owner-only summaries: publication and private working/review versions are distinct.
    const includeMetrics = req.query.metrics === "1";
    const fields = 'work status reviewStatus hasUnpublishedChanges updatedAt' + (includeMetrics ? ' content draftContent.content' : '');
    const summaries = new Map();
    const publishedIds = new Map(works.map(work => [String(work._id), new Set((work.publishedChapterIds || []).map(String))]));
    const chapters = Chapter.find({ work: { $in: works.map(w => w._id) } }).select(fields).lean().cursor();
    for await (const chapter of chapters) {
      const key = String(chapter.work);
      const summary = summaries.get(key) || { chapterCount: 0, pendingReviewCount: 0, rejectedCount: 0, unpublishedChangesCount: 0, lastEdited: null, words: 0 };
      if (chapter.status === 'published' && publishedIds.get(key)?.has(String(chapter._id))) summary.chapterCount++;
      if (chapter.status === 'pending_review' || chapter.reviewStatus === 'pending_review') summary.pendingReviewCount++;
      if (chapter.status === 'rejected' || chapter.reviewStatus === 'rejected') summary.rejectedCount++;
      if (chapter.hasUnpublishedChanges) summary.unpublishedChangesCount++;
      if (!summary.lastEdited || chapter.updatedAt > summary.lastEdited) summary.lastEdited = chapter.updatedAt;
      if (includeMetrics) {
        const prose = notePlainText(chapter.draftContent?.content ?? chapter.content ?? '').normalize('NFC');
        summary.words += prose.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0;
      }
      summaries.set(key, summary);
    }

    const cleanWorks = works.map(w => ({
      _id:         w._id,
      id:          w._id,           // frontend w.id || w._id kullanıyor
      title:       w.title,
      description: w.description,
      isAnonymous: w.isAnonymous ?? false,
      author: serializeWorkAuthor(w),
      coverImage:  w.coverImage,
      color:       w.color,
      genres:      w.universe?.genres || [],
      status:      w.status || "draft",   // modeldeki gerçek status
      totalWords:  includeMetrics ? (summaries.get(String(w._id))?.words ?? 0) : null,
      chapterCount: summaries.get(String(w._id))?.chapterCount || 0,
      pendingReviewCount: summaries.get(String(w._id))?.pendingReviewCount || 0,
      rejectedCount: summaries.get(String(w._id))?.rejectedCount || 0,
      unpublishedChangesCount: summaries.get(String(w._id))?.unpublishedChangesCount || 0,
      stats: {
        chapterCount: summaries.get(String(w._id))?.chapterCount || 0,
        totalWords:   includeMetrics ? (summaries.get(String(w._id))?.words ?? 0) : null,
        views:        null,
      },
      updatedAt: summaries.get(String(w._id))?.lastEdited > w.updatedAt ? summaries.get(String(w._id)).lastEdited : w.updatedAt,
      createdAt: w.createdAt,
    }));

    res.json({ items: cleanWorks });
  } catch (err) {
    console.error("Kullanıcı Eserleri Hatası:", err);
    res.status(500).json({ message: "Eserler yüklenemedi." });
  }
});

/* ─── 8. Avatar Yükle ─── */
// POST /api/user/avatar
router.post("/avatar", upload.single("avatar"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "Dosya seçilmedi." });

    const updatedUser = await withImageChange(req.user.id, req.file.path, '', session => User.findByIdAndUpdate(req.user.id, { avatarUrl: req.file.path, removedAvatarCase: '' }, { new: true, session }).select('-sifreHash -password'));

    res.json({ message: "Avatar güncellendi.", avatarUrl: updatedUser.avatarUrl });
  } catch (err) {
    console.error("Avatar Upload Hatası:", err);
    res.status(err.status || 500).json({ message: err.status ? err.message : "Avatar yüklenirken hata oluştu." });
  }
});

/* ─── 9. Banner Yükle ─── */
// POST /api/user/banner
router.post("/banner", upload.single("banner"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "Dosya seçilmedi." });

    const updatedUser = await withImageChange(req.user.id, req.file.path, '', session => User.findByIdAndUpdate(req.user.id, { bannerImage: req.file.path, removedBannerCase: '' }, { new: true, session }).select('-sifreHash -password'));

    res.json({ message: "Banner güncellendi.", bannerImage: updatedUser.bannerImage });
  } catch (err) {
    console.error("Banner Upload Hatası:", err);
    res.status(err.status || 500).json({ message: err.status ? err.message : "Banner yüklenirken hata oluştu." });
  }
});

/* ─── 10. Avatar Sil ─── */
// DELETE /api/user/avatar
router.delete("/avatar", async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, { $set: { avatarUrl: "", removedAvatarCase: "" } });
    res.json({ message: "Profil resmi kaldırıldı." });
  } catch (err) {
    console.error("Avatar silme hatası:", err);
    res.status(500).json({ message: "İşlem başarısız." });
  }
});

/* ─── 11. Banner Sil ─── */
// DELETE /api/user/banner
router.delete("/banner", async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, { $set: { bannerImage: "", removedBannerCase: "" } });
    res.json({ message: "Kapak resmi kaldırıldı." });
  } catch (err) {
    console.error("Banner silme hatası:", err);
    res.status(500).json({ message: "İşlem başarısız." });
  }
});

/* ─── 12. Yazma Serisi Bilgisi ─── */
// GET /api/user/streak
router.get("/streak", async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("currentStreak longestStreak lastWriteDate");
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    res.json({
      currentStreak: user.currentStreak || 0,
      longestStreak: user.longestStreak || 0,
      lastWriteDate: user.lastWriteDate,
    });
  } catch (err) {
    console.error("Streak Getirme Hatası:", err);
    res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─── 13. Yazma Serisi Check-in (günlük hedef tutturulduğunda) ─── */
// POST /api/user/streak/checkin
router.post("/streak/checkin", async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    updateWritingStreak(user);
    await user.save();

    res.json({
      currentStreak: user.currentStreak,
      longestStreak: user.longestStreak,
      lastWriteDate: user.lastWriteDate,
    });
  } catch (err) {
    console.error("Streak Check-in Hatası:", err);
    res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─── 13b. Tanıtım Turu Tamamlandı ─── */
// PATCH /api/user/tour-complete
router.patch("/tour-complete", async (req, res) => {
  try {
    const { tour, version, status } = req.body || {};
    // Keep old clients compatible; all new states are account- and version-specific.
    if (tour === undefined && version === undefined && status === undefined) {
      await User.updateOne({ _id: req.user.id }, { $set: { tourCompleted: true } });
      return res.json({ tourCompleted: true });
    }
    if (!["general", "studio", "work", "chapters", "characters", "plot"].includes(tour)
      || typeof version !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(version)
      || !["invited", "skipped", "started", "completed"].includes(status)) {
      return res.status(400).json({ message: "Geçersiz tur durumu." });
    }
    const key = `${version}_${tour}`;
    const field = `tourProgress.${key}`;
    const filter = { _id: req.user.id };
    if (status === "invited") filter[field] = { $exists: false };
    else if (status !== "completed") filter[field] = { $ne: "completed" };
    await User.updateOne(filter, { $set: { [field]: status } });
    res.json({ tourProgress: { [key]: status } });
  } catch (err) {
    console.error("Tour Complete Hatası:", err);
    res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─── 14. Hesap Sil ─── */
// DELETE /api/user/account
const deletionLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 8, keyGenerator: req => req.user.id,
  store: new UploadRateStore('account-deletion:'), standardHeaders: true, legacyHeaders: false,
  message: { message: 'Çok fazla onay isteği. Biraz sonra tekrar dene.' } });
router.post('/account/confirmation', deletionLimiter, async (req, res) => {
  try {
    res.json(await requestDeletionProof(req.user.id, req.sessionHash, req.body || {}));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('Hesap silme onayı:', error.name);
    res.status(503).json({ message: 'Silme onayı alınamadı. Biraz sonra tekrar dene.' });
  }
});

router.delete("/account", async (req, res) => {
  try {
    if (!await eraseAccount(req.user.id, { sessionHash: req.sessionHash, grant: req.body?.grant }))
      return res.status(403).json({ code: 'DELETION_CONFIRMATION_REQUIRED', message: 'Hesabını silmek için yeni bir doğrulama yap.' });
    res.clearCookie("token", cookieOptions());
    res.json({ deleted: true, message: "Hesap silindi." });
  } catch (err) {
    console.error("Hesap Silme Hatası:", err);
    res.status(500).json({ message: "Silinemedi." });
  }
});

export default router;
