import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  user: { type: ObjectId, ref: "User", required: true, immutable: true, unique: true },
  work: { type: ObjectId, ref: "Work", required: true, immutable: true },
  author: { type: ObjectId, ref: "User", required: true, immutable: true },
  characterName: { type: String, required: true, immutable: true, maxlength: 100 },
  displayName: { type: String, trim: true, maxlength: 100 },
  characterKey: { type: String, required: true, immutable: true, maxlength: 200 },
  provider: { type: String, enum: ["grok", "gemini"], default: "gemini", required: true },
  activationSource: { type: String, enum: ["approved_application", "admin_pilot"], required: true, immutable: true },
  activatedBy: { type: ObjectId, ref: "User", required: true, immutable: true },
  subscription: { type: ObjectId, ref: "Subscription", required: true },
  status: { type: String, enum: ["active", "paused", "archived"], default: "active", required: true },
  aiState: { type: String, enum: ["pending_setup", "ready"], default: "pending_setup", required: true },
  aiRevision: { type: Number, select: false },
}, { timestamps: true });

schema.index({ work: 1, characterKey: 1 }, { unique: true });
schema.index({ subscription: 1, status: 1 });
schema.index({ author: 1, createdAt: -1 });

export default mongoose.model("CharacterProfile", schema);
