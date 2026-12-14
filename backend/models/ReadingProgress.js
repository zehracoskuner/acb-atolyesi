// backend/models/ReadingProgress.js
import mongoose from "mongoose";
import { protectWorkReferences } from "../services/matureAccess.js";

function hasPosition() { return this.clearedAt == null; }

const schema = new mongoose.Schema(
  {
    user:    { type: mongoose.Schema.Types.ObjectId, ref: "User",    required: true },
    story:   { type: mongoose.Schema.Types.ObjectId, ref: "Work",    required: true },
    chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", required: hasPosition },
    chapterNumber:  { type: Number, required: hasPosition },
    chapterTitle:   { type: String, required: hasPosition },
    scrollPosition: { type: Number, default: 0, min: 0, max: 100 },
    clientSavedAt: { type: Number },
    clearedAt: { type: Number },
  },
  { timestamps: true }
);

schema.index({ user: 1, story: 1 }, { unique: true });
protectWorkReferences(schema, "story");

export default mongoose.model("ReadingProgress", schema);
