// backend/models/Notification.js
import mongoose from "mongoose";
import { NOTIFICATION_RETENTION_SECONDS } from "../config/notificationRetention.js";
import { liveWritingFeedbackNotification } from '../config/liveWritingNotifications.js';

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      "User",
      required: true,
      index:    true,
    },
    sender: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     "User",
      default: null,
    },
    type: {
      type: String,
      enum: [
        "report_update", "new_log", "new_chapter", "new_registration", liveWritingFeedbackNotification, "live_writing_session",
        // Sosyal
        "like", "comment", "follow", "log_like", "log_comment", "mention",
        // Moderasyon (sistem bildirimleri — sender: null)
        "chapter_pending",   // incelemeye alındı
        "chapter_approved",  // onaylandı, yayında
        "chapter_rejected",  // reddedildi
        "comment_removed",   // ← YENİ: yorum moderatör kararıyla kaldırıldı
        "warning",           // ← YENİ: kullanıcıya uyarı (adminReports /warn)
      ],
      required: true,
    },
    work: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     "Work",
      default: null,
    },
    log: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     "Log",
      default: null,
    },
    chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", default: null },
    passageId: String,
    inlineCommentId: { type: mongoose.Schema.Types.ObjectId, ref: 'InlineComment' },
    liveWritingEvent: { type: mongoose.Schema.Types.ObjectId, ref: 'LiveWritingEvent' },
    liveWritingSubmission: { type: mongoose.Schema.Types.ObjectId, ref: 'LiveWritingText' },
    liveWritingNoticeKey: String,
    liveWritingNoticeKind: String,
    text: {
      type:     String,
      required: true,
    },
    read: {
      type:    Boolean,
      default: false,
      index:   true,
    },
  },
  { timestamps: true, strict: false }
);

// 90 gün sonra otomatik sil
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_RETENTION_SECONDS });
notificationSchema.index({ recipient: 1, inlineCommentId: 1 }, { unique: true,
  partialFilterExpression: { inlineCommentId: { $type: 'objectId' } } });
notificationSchema.index({ recipient: 1, liveWritingNoticeKey: 1 }, { unique: true,
  partialFilterExpression: { liveWritingNoticeKey: { $type: 'string' } } });

export default mongoose.model("Notification", notificationSchema);
