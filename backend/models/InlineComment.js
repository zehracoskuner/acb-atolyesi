// backend/models/InlineComment.js
// Mevcut modeline şu alanları ekle (yoksa):
//
//   status: {
//     type: String,
//     enum: ["published", "pending_review", "rejected"],
//     default: "published",
//   },
//   reviewNote: { type: String, default: "" },
//
// Örnek tam schema:

import mongoose from "mongoose";

const inlineCommentSchema = new mongoose.Schema({
  workId:         { type: mongoose.Schema.Types.ObjectId, ref: "Work",    required: true },
  chapterId:      { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", required: true },
  paragraphIndex: { type: Number, required: true },
  blockId:        { type: String },
  paragraphId:    { type: String },
  paragraphText:  { type: String },
  contentVersion: { type: String },
  parentId: { type: mongoose.Schema.Types.ObjectId, ref: 'InlineComment', default: null },
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'InlineComment' },
  requestId: { type: String, select: false },
  isDeleted: { type: Boolean, default: false },
    mentions: [{ user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, name: String, _id: false }],
    content: { type: String, required: true, maxlength: 1000 },
  author:         { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

  // Moderasyon — route'daki /report endpoint'i için gerekli
  status: {
    type:    String,
    enum:    ["published", "pending_review", "rejected"],
    default: "published",
  },
  reviewNote: { type: String, default: "", select: false },
}, { timestamps: true });

inlineCommentSchema.index({ chapterId: 1, paragraphIndex: 1, createdAt: 1 });
inlineCommentSchema.index({ chapterId: 1, blockId: 1, createdAt: 1 });
inlineCommentSchema.index({ chapterId: 1, paragraphId: 1, createdAt: 1 });
inlineCommentSchema.index({ chapterId: 1, parentId: 1, status: 1, createdAt: 1 });
inlineCommentSchema.index({ author: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } });

export default mongoose.model("InlineComment", inlineCommentSchema);
