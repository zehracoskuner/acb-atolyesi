import mongoose from "mongoose";

const schema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  completedAt: { type: Date, required: true },
}, { versionKey: false });

// A short-lived receipt allows authorized retries without retaining account content.
schema.index({ completedAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export default mongoose.model("AccountErasure", schema);
