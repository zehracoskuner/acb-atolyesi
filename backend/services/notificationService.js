// backend/services/notificationService.js
import Notification from "../models/Notification.js";
import User         from "../models/User.js";
import Work         from "../models/Work.js";
import Chapter from "../models/Chapter.js";
import { threadMuted } from './notificationPreferences.js';

/* ─── Ortak yardımcı ─── */
const createNotification = async ({ recipientId, senderId, type, workId, logId, chapterId, text, passageId, inlineCommentId }) => {
  if (senderId && String(recipientId) === String(senderId)) return;
  if (['comment', 'log_comment'].includes(type) && await threadMuted(recipientId, { workId, chapterId, logId })) return;

  const fields = {
    recipient: recipientId,
    sender:    senderId || null,
    type,
    work:      workId || null,
    log:       logId  || null,
    chapter:   chapterId || null,
    text,
    read:      false,
  };
  if (inlineCommentId) {
    await Notification.updateOne({ recipient: recipientId, inlineCommentId }, { $setOnInsert: { ...fields, passageId } },
      { upsert: true, timestamps: { createdAt: true, updatedAt: false } });
  } else await Notification.create(fields);
};

/* ═══════════════════════════════════════════
   Tüm admin ve moderatörlere bildirim gönder
   (chapter_pending, chapter_rejected vb. sistem olayları için)
═══════════════════════════════════════════ */
export const notifyStaff = async ({ type, workId, text, excludeUserId = null }) => {
  try {
    const staff = await User.find({ role: { $in: ["admin", "moderator"] } })
      .select("_id")
      .lean();

    await Promise.all(
      staff
        .filter(u => !excludeUserId || String(u._id) !== String(excludeUserId))
        .map(u =>
          Notification.create({
            recipient: u._id,
            sender:    null,
            type,
            work:      workId || null,
            text,
            read:      false,
          }).catch(() => {}) // tek bir kullanıcı patlarsa diğerleri etkilenmesin
        )
    );
  } catch (err) {
    console.error("notifyStaff hatası:", err.message);
  }
};

/* ═══════════════════════════════════════════
   Sadece adminlere bildirim
   (ban bildirimi, kritik sistem olayları)
═══════════════════════════════════════════ */
export const notifyAdmins = async ({ type, workId, text }) => {
  try {
    const admins = await User.find({ role: "admin" }).select("_id").lean();

    await Promise.all(
      admins.map(u =>
        Notification.create({
          recipient: u._id,
          sender:    null,
          type,
          work:      workId || null,
          text,
          read:      false,
        }).catch(() => {})
      )
    );
  } catch (err) {
    console.error("notifyAdmins hatası:", err.message);
  }
};

/* ═══════════════════════════════════════════
   Eser beğeni bildirimi
═══════════════════════════════════════════ */
export const notifyLike = async ({ senderId, workId, chapterId }) => {
  const [sender, work] = await Promise.all([
    User.findById(senderId).select("username kullaniciAdi").lean(),
    Work.findById(workId).select("title user").lean(),
  ]);
  if (!work?.user) return;

  const senderName = sender?.kullaniciAdi || sender?.username || "Bir okur";
  const chapter = chapterId ? await Chapter.findById(chapterId).select("title").lean() : null;
  const workTitle = chapter ? `${work.title} · ${chapter.title}` : (work.title || "bir eser");

  await createNotification({
    recipientId: work.user,
    senderId,
    type:   "like",
    workId,
    chapterId,
    text:   `${senderName}, "${workTitle}" ${chapter ? "bölümünü" : "adlı eserini"} beğendi.`,
  });
};

/* ═══════════════════════════════════════════
   Eser yorum bildirimi (eser sahibine)
═══════════════════════════════════════════ */
export const notifyComment = async ({ senderId, workId, commentPreview, chapterId }) => {
  const [sender, work] = await Promise.all([
    User.findById(senderId).select("username kullaniciAdi").lean(),
    Work.findById(workId).select("title user").lean(),
  ]);
  if (!work?.user) return;

  const senderName = sender?.kullaniciAdi || sender?.username || "Bir okur";
  const chapter = chapterId ? await Chapter.findById(chapterId).select("title").lean() : null;
  const workTitle = chapter ? `${work.title} · ${chapter.title}` : (work.title || "bir eser");
  const preview    = commentPreview?.slice(0, 50) || "";

  await createNotification({
    recipientId: work.user,
    senderId,
    type:   "comment",
    workId,
    chapterId,
    text:   `${senderName}, "${workTitle}" ${chapter ? "bölümüne" : "eserine"} yorum yaptı${preview ? `: "${preview}…"` : "."}`,
  });
};

/* ═══════════════════════════════════════════
   Yorum yanıt bildirimi (yanıtlanan yorumun sahibine)
   — type olarak "comment" kullanıyoruz (frontend zaten tanıyor);
     metinle yanıt olduğu belli. İstersen enum'a "comment_reply" ekleyip
     burada değiştirebilirsin.
═══════════════════════════════════════════ */
export const notifyReply = async ({ senderId, recipientId, workId, chapterId, passageId, inlineCommentId }) => {
  if (String(senderId) === String(recipientId)) return;

  const sender = await User.findById(senderId).select("username kullaniciAdi").lean();
  const senderName = sender?.kullaniciAdi || sender?.username || "Bir okur";

  await createNotification({
    recipientId,
    senderId,
    type:   "comment",
    workId,
    chapterId,
    passageId,
    inlineCommentId,
    text:   `${senderName} bir yorumunuza yanıt verdi.`,
  });
};

/* ═══════════════════════════════════════════
   Yorum kaldırıldı bildirimi (moderasyon — sistem, sender: null)
   moderateComment / deleteComment / adminReports comment silme
═══════════════════════════════════════════ */
export const notifyCommentRemoved = async ({ recipientId, workId = null }) => {
  await createNotification({
    recipientId,
    senderId: null,
    type:    "comment_removed",
    workId,
    text:    "Bir yorumunuz moderatör kararıyla kaldırıldı.",
  });
};

/* ═══════════════════════════════════════════
   Kullanıcı uyarısı (adminReports /warn — sistem, sender: null)
═══════════════════════════════════════════ */
export const notifyWarning = async ({ recipientId, message, context = "bir içeriğiniz", workId = null }) => {
  await createNotification({
    recipientId,
    senderId: null,
    type:    "warning",
    workId,
    text:    `Şikayet edilen ${context} nedeniyle uyarı aldınız: ${message}`,
  });
};

/* ═══════════════════════════════════════════
   Takip bildirimi — duplicate korumalı
═══════════════════════════════════════════ */
export const notifyFollow = async ({ senderId, receiverId }) => {
  if (String(senderId) === String(receiverId)) return;

  const existing = await Notification.findOne({
    recipient: receiverId,
    sender:    senderId,
    type:      "follow",
  });

  if (existing) {
    existing.read      = false;
    existing.createdAt = new Date();
    await existing.save();
    return;
  }

  const sender = await User.findById(senderId).select("username kullaniciAdi").lean();
  if (!sender) return;

  await Notification.create({
    recipient: receiverId,
    sender:    senderId,
    type:      "follow",
    text:      `${sender.kullaniciAdi || sender.username} seni takip etmeye başladı.`,
    read:      false,
  });
};

/* ═══════════════════════════════════════════
   Günlük beğeni bildirimi
═══════════════════════════════════════════ */
export const notifyLogLike = async ({ senderId, logId, logAuthorId }) => {
  if (String(senderId) === String(logAuthorId)) return;

  const existing = await Notification.findOne({
    recipient: logAuthorId,
    sender:    senderId,
    type:      "log_like",
    log:       logId,
  });
  if (existing) return;

  const sender = await User.findById(senderId).select("username kullaniciAdi").lean();
  if (!sender) return;

  await createNotification({
    recipientId: logAuthorId,
    senderId,
    type:  "log_like",
    logId,
    text:  `${sender.kullaniciAdi || sender.username} günlük girdini beğendi.`,
  });
};

/* ═══════════════════════════════════════════
   Günlük yorum bildirimi
═══════════════════════════════════════════ */
export const notifyLogComment = async ({ senderId, logId, logAuthorId, commentPreview, replyAuthorId, excludeRecipientIds = [] }) => {
  const sender = await User.findById(senderId).select("username kullaniciAdi").lean();
  if (!sender) return;

  const preview    = commentPreview?.slice(0, 50) || "";
  const senderName = sender.kullaniciAdi || sender.username;

  const recipients = [...new Set([logAuthorId, replyAuthorId].filter(Boolean).map(String))];
  await Promise.all(recipients.filter(id => id !== String(senderId) && !excludeRecipientIds.includes(id)).map(recipientId => {
    const action = recipientId === String(replyAuthorId) ? "yorumuna yanıt verdi" : "günlük girdine yorum yaptı";
    return createNotification({ recipientId, senderId, type: "log_comment", logId,
      text: preview ? `${senderName} ${action}: "${preview}${commentPreview.length > 50 ? "…" : ""}"` : `${senderName} ${action}.`,
    });
  }));
};
// Report detail remains the durable inbox even when a notification delivery fails.
export async function notifyReport(report, operation) {
  const recipients = [report.reporter];
  if (report.decisions?.length && report.targetOwner) recipients.push(report.targetOwner);
  await Promise.all([...new Set(recipients.map(String))].map(recipient => Notification.create({
    recipient, type: 'report_update', report: report._id,
    text: operation === 'decision' ? 'Başvurunuza ilişkin gerekçeli karar yayımlandı.' : 'Başvuru dosyanız güncellendi.',
  })));
}
