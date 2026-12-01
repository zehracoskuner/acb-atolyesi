import { Router } from "express";
import mongoose   from "mongoose";
import Report     from "../models/Report.js";
import Comment    from "../models/Comment.js";
import InlineComment from '../models/InlineComment.js';
import LogComment from '../models/LogComment.js';
import { commentTarget } from '../services/commentTarget.js';
import User       from "../models/User.js";
import { notifyWarning, notifyCommentRemoved } from "../services/notificationService.js";

import { transition } from '../services/reportWorkflow.js';
import requireRole from '../middlewares/requireRole.js';
import { reportCategoryFilter } from '../services/reportCategories.js';
const router = Router();
router.use(requireRole('admin', 'moderator'));
// Apply the same scope to every ID operation, not just the list.
router.param('id', async (req, res, next, id) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Geçersiz ID.' });
    const r = await Report.findById(id).lean();
    if (!r) return res.status(404).json({ message: 'Başvuru bulunamadı.' });
    // Moderators may inspect reports, including copyright evidence. Only admins
    // manage copyright cases; moderators may mutate non-copyright comments.
    if (req.method !== 'GET' && req.user.role === 'moderator' && (r.targetType !== 'comment' || r.reason === 'telif_ihlali')) return res.status(403).json({ message: 'Bu dosya için yetkiniz yok.' });
    if (r.contentCase) return res.status(409).json({ message: "G?rsel/b?l?m inceleme ekran?n? kullan?n." });
    req.report = r;
    next();
  } catch { res.status(500).json({ message: 'Sunucu hatası.' }); }
});
router.get('/:id', async (req, res) => {
  try {
    const report = await Report.findById(req.params.id).select('+evidenceSnapshot').lean();
    const { id, role } = req.user;
    const canManage = role === 'admin' && (report.reason === 'telif_ihlali' ||
      (String(report.reporter) !== id && String(report.targetOwner) !== id));
    res.json({ report: { ...report, canManage } });
  } catch { res.status(500).json({ message: 'Sunucu hatası.' }); }
});
router.post('/:id/workflow', async (req, res) => {
  try {
    if (req.report.reason !== 'telif_ihlali') return res.status(400).json({ message: 'Bu işlem telif dosyaları içindir.' });
    const report = await transition(req.report, req.user, req.body.operation, req.body);
    res.json({ report });
  } catch(e) { res.status(e.status || 500).json({ message: e.status ? e.message : 'Sunucu hatası.' }); }
});
router.use('/:id', (req, res, next) => {
  if (req.report?.reason === 'telif_ihlali') return res.status(409).json({ message: 'Telif dosyasında gerekçeli inceleme akışını kullanın.' });
  next();
});
function isValidId(id) { return mongoose.Types.ObjectId.isValid(id); }
function getPageQuery(req) {
  return Math.max(1, parseInt(req.query.sayfa ?? req.query.page, 10) || 1);
}

/* ─────────────────────────────────────────────────────────────
   targetObj populate — targetType'a göre ilgili dökümanı doldur
───────────────────────────────────────────────────────────── */
async function populateTarget(report) {
  const r = { ...report };
  try {
    if (r.targetType === "comment") {
      // originalContent dahil — soft delete sonrası admin görebilmeli
      const comment = await Comment.findById(r.targetId)
        .select("content originalContent isDeleted deletedAt deletedBy deletedReason author work chapter")
        .populate("author",    "kullaniciAdi avatarUrl email")
        .populate("work",      "title _id")
        .populate("chapter",   "title order")
        .populate("deletedBy", "kullaniciAdi")
        .lean();
      const inline = !comment ? await InlineComment.findById(r.targetId).select('content status author workId chapterId')
        .populate('author', 'kullaniciAdi avatarUrl email').populate('workId', 'title').populate('chapterId', 'title order').lean() : null;
      r.targetObj = comment || (inline ? { ...inline, work: inline.workId, chapter: inline.chapterId } :
        await LogComment.findById(r.targetId).select('content author log')
          .populate('author', 'kullaniciAdi avatarUrl email').lean());

    } else if (r.targetType === "work") {
      const Work = (await import("../models/Work.js")).default;
      r.targetObj = await Work.findById(r.targetId)
        .select("title coverImage status")
        .populate("user", "kullaniciAdi email avatarUrl")
        .lean();

    } else if (r.targetType === "chapter") {
      const Chapter = (await import("../models/Chapter.js")).default;
      r.targetObj = await Chapter.findById(r.targetId)
        .select("title order")
        .populate({ path: "work", select: "title _id", populate: { path: "user", select: "kullaniciAdi email" } })
        .lean();

    } else if (r.targetType === "user") {
      r.targetObj = await User.findById(r.targetId)
        .select("kullaniciAdi email avatarUrl role commentBanned contentBanned")
        .lean();
    }
  } catch {
    r.targetObj = null;
  }
  return r;
}

/* ─────────────────────────────────────────────────────────────
   GET /api/admin/reports
───────────────────────────────────────────────────────────── */
router.get("/", async (req, res) => {
  try {
    const sayfa      = getPageQuery(req);
    const limit      = Math.min(50, parseInt(req.query.limit, 10) || 15);
    const status     = req.query.status     || "pending";
    const targetType = req.query.targetType || "all";

    const filtre = { $and: [reportCategoryFilter(req.query.category)] };
    if (status !== "all")     filtre.status     = status;
    if (targetType !== "all") filtre.targetType = targetType;
    if (req.query.reason) filtre.reason = req.query.reason;

    const [raporlar, toplam] = await Promise.all([
      Report.find(filtre)
        .sort({ createdAt: -1 })
        .skip((sayfa - 1) * limit)
        .limit(limit)
        .populate("reporter",   "kullaniciAdi email avatarUrl")
        .populate("resolvedBy", "kullaniciAdi")
        .lean(),
      Report.countDocuments(filtre),
    ]);

    const sikayetler = await Promise.all(raporlar.map(populateTarget));

    return res.json({
      sikayetler,
      meta: { toplam, sayfa, limit, toplamSayfa: Math.ceil(toplam / limit) },
    });
  } catch (err) {
    console.error("GET /admin/reports:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─────────────────────────────────────────────────────────────
   PUT /api/admin/reports/:id/resolve
   PUT /api/admin/reports/:id/dismiss
───────────────────────────────────────────────────────────── */
router.put("/:id/resolve", async (req, res) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Geçersiz ID." });
    const rapor = await Report.findByIdAndUpdate(
      req.params.id,
      { $set: { status: "resolved", resolvedBy: req.user.id, resolvedAt: new Date() } },
      { new: true }
    );
    if (!rapor) return res.status(404).json({ message: "Şikayet bulunamadı." });
    return res.json({ message: "Şikayet çözüldü.", rapor });
  } catch (err) {
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

router.put("/:id/dismiss", async (req, res) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Geçersiz ID." });
    const rapor = await Report.findByIdAndUpdate(
      req.params.id,
      { $set: { status: "dismissed", resolvedBy: req.user.id, resolvedAt: new Date() } },
      { new: true }
    );
    if (!rapor) return res.status(404).json({ message: "Şikayet bulunamadı." });
    return res.json({ message: "Şikayet geçersiz sayıldı.", rapor });
  } catch (err) {
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─────────────────────────────────────────────────────────────
   DELETE /api/admin/reports/:id/comment
   Şikayet edilen yorumu SOFT DELETE yap + şikayeti kapat
   Admin ve moderatör kullanabilir
───────────────────────────────────────────────────────────── */
router.delete("/:id/comment", async (req, res) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: "Geçersiz ID." });

    const rapor = await Report.findById(req.params.id);
    if (!rapor) return res.status(404).json({ message: "Şikayet bulunamadı." });
    if (rapor.targetType !== "comment")
      return res.status(400).json({ message: "Bu şikayet bir yorum şikayeti değil." });

    const comment = await commentTarget(rapor.targetId);
    if (comment?.log) {
      await comment.deleteOne();
      notifyCommentRemoved({ recipientId: comment.author }).catch(console.error);
    } else if (comment?.constructor.modelName === 'InlineComment') {
      comment.status = 'rejected';
      comment.reviewNote = req.body?.reason?.trim() || 'Şikâyet sonucu kaldırıldı';
      await comment.save();
      notifyCommentRemoved({ recipientId: comment.author, workId: comment.workId }).catch(console.error);
    } else if (comment && !comment.isDeleted) {
      comment.isDeleted       = true;
      comment.deletedAt       = new Date();
      comment.deletedBy       = req.user.id;
      comment.deletedReason   = req.body?.reason?.trim() || "Şikayet sonucu kaldırıldı";
      comment.originalContent = comment.content;  // saklıyoruz
      comment.content         = "[Bu yorum kaldırıldı]";
      await comment.save();
      notifyCommentRemoved({ recipientId: comment.author, workId: comment.work })
        .catch((e) => console.error("notifyCommentRemoved:", e.message));
    }

    // Bu şikayeti ve aynı yoruma gelen diğer bekleyenleri kapat
    await Report.updateMany(
      { targetType: "comment", targetId: rapor.targetId, status: "pending", reason: { $ne: "telif_ihlali" } },
      { $set: { status: "resolved", resolvedBy: req.user.id, resolvedAt: new Date(), adminNote: "Yorum moderatör kararıyla kaldırıldı." } }
    );

    return res.json({ message: "Yorum kaldırıldı, ilgili şikayetler kapatıldı." });
  } catch (err) {
    console.error("DELETE comment:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ─────────────────────────────────────────────────────────────
   POST /api/admin/reports/:id/warn
   Kullanıcıya uyarı gönder (sadece admin)
   Body: { message: "Uyarı metni" }
───────────────────────────────────────────────────────────── */
router.post("/:id/warn", async (req, res) => {
  try {
    if (req.user.role !== "admin")
      return res.status(403).json({ message: "Sadece admin uyarı verebilir." });
    if (!isValidId(req.params.id))
      return res.status(400).json({ message: "Geçersiz ID." });

    const rapor = await Report.findById(req.params.id).lean();
    if (!rapor) return res.status(404).json({ message: "Şikayet bulunamadı." });

    // Şikayet edilen içeriğin sahibini bul
    // Şikayet edilen içeriğin sahibini + bağlamını bul
    let targetUserId = null;
    let context      = "davranışınız";   // user fallback
    let workId       = null;

    if (rapor.targetType === "comment") {
      const doc = await commentTarget(rapor.targetId);
      const comment = doc?.toObject();
      targetUserId = comment?.author;
      workId       = comment?.work || comment?.workId || null;
      const raw = (comment?.content || comment?.originalContent || "").trim();
      context = raw
        ? `yorumunuz ("${raw.slice(0, 60)}${raw.length > 60 ? "…" : ""}")`
        : "yorumunuz";
    } else if (rapor.targetType === "work") {
      const Work = (await import("../models/Work.js")).default;
      const work = await Work.findById(rapor.targetId).select("user title").lean();
      targetUserId = work?.user;
      workId       = rapor.targetId;
      context = work?.title ? `"${work.title}" adlı eseriniz` : "bir eseriniz";
    } else if (rapor.targetType === "chapter") {
      const Chapter = (await import("../models/Chapter.js")).default;
      const chapter = await Chapter.findById(rapor.targetId).select("title work").lean();
      workId  = chapter?.work || null;
      context = chapter?.title ? `"${chapter.title}" adlı bölümünüz` : "bir bölümünüz";
      if (chapter?.work) {
        const Work = (await import("../models/Work.js")).default;
        const work = await Work.findById(chapter.work).select("user").lean();
        targetUserId = work?.user;
      }
    } else if (rapor.targetType === "user") {
      targetUserId = rapor.targetId;
      context = "davranışınız";
    }

    if (!targetUserId)
      return res.status(404).json({ message: "Uyarılacak kullanıcı bulunamadı." });

    const warnMessage = req.body.message?.trim() || "İçeriğiniz topluluk kurallarımıza aykırı bulundu.";

    // 1) Audit kaydı — User.warnings (alanın şemada olması şart)
    await User.findByIdAndUpdate(targetUserId, {
      $push: {
        warnings: { message: warnMessage, issuedBy: req.user.id, issuedAt: new Date(), reportId: rapor._id },
      },
    });

    // 2) Kullanıcıya bildirim — merkezi servis üzerinden
    await notifyWarning({ recipientId: targetUserId, message: warnMessage, context, workId })
      .catch((e) => console.error("notifyWarning:", e.message));

    // 3) Raporu kapat
    await Report.findByIdAndUpdate(req.params.id, {
      $set: { status: "resolved", resolvedBy: req.user.id, resolvedAt: new Date(), adminNote: `Uyarı verildi: ${warnMessage}` },
    });

    return res.json({ message: "Uyarı gönderildi, şikayet kapatıldı." });
  } catch (err) {
    console.error("warn:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

export default router;
