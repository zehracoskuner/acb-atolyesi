import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  work: { type: ObjectId, ref: "Work", required: true, immutable: true },
  author: { type: ObjectId, ref: "User", required: true, immutable: true },
  characterName: { type: String, required: true, immutable: true, maxlength: 100 },
  characterKey: { type: String, required: true, immutable: true, maxlength: 200 },
  authorConsentAt: { type: Date, required: true, immutable: true },
  username: { type: String, match: /^[a-z0-9_]{3,30}$/ },
  avatarAsset: { type: ObjectId, ref: "ImageAsset" },
  bannerAsset: { type: ObjectId, ref: "ImageAsset" },
  consentWithdrawnAt: Date,
  status: { type: String, enum: ["pending", "approved", "rejected", "withdrawn"], default: "pending", required: true },
  reviewedBy: { type: ObjectId, ref: "User" },
  reviewedAt: Date,
  reviewNote: { type: String, maxlength: 500 },
  characterUser: { type: ObjectId, ref: "User" },
}, { timestamps: true });

schema.index({ work: 1, characterKey: 1 }, { unique: true });
schema.index({ author: 1, createdAt: -1 });
schema.index({ status: 1, createdAt: 1 });
schema.index({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: "string" }, status: "pending" } });

export default mongoose.model("CharacterApplication", schema);
