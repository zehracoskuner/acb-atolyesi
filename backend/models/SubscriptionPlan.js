import mongoose from "mongoose";

export const quotaFields = {
  activeCharacterLimit: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  aiUsageLimit: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
};

const schema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, immutable: true, match: /^[a-z0-9_-]{2,50}$/ },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  kind: { type: String, enum: ["free", "paid"], required: true, immutable: true },
  enabled: { type: Boolean, default: true, required: true },
  visibility: { type: String, enum: ["private", "public"], default: "private", required: true },
  ...quotaFields,
}, { timestamps: true });

export default mongoose.model("SubscriptionPlan", schema);
