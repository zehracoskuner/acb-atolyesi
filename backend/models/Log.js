// backend/models/Log.js
import mongoose from "mongoose";

const logSchema = new mongoose.Schema(
  {
    author: {
      type:     mongoose.Schema.Types.ObjectId,
      ref:      "User",
      required: true,
      index:    true,
    },
    mentions: [{ user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, name: String, _id: false }],
    content: {
      type:      String,
      required:  true,
      maxlength: 800,
      trim:      true,
    },
    // İsteğe bağlı — hangi eserle ilgili olduğunu etiketleyebilir
    relatedWork: {
      type:    mongoose.Schema.Types.ObjectId,
      ref:     "Work",
      default: null,
    },
    visibility: {
      type:    String,
      enum:    ["public", "followers", "private"],
      default: "public",
    },
    moderationHold: Boolean,
    profilePinned: { type: Boolean, select: false },
    clientRequestId: { type: String, select: false },
    clientRequestFingerprint: { type: String, select: false },
    // Beğeni sayısı — basit tutalım, ayrı koleksiyon açmaya gerek yok
    likes: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true }
);

// Eski girdileri otomatik sil — 1 yıl
logSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 365 });
logSchema.index({ visibility: 1, createdAt: -1, _id: -1 });
logSchema.index({ author: 1, visibility: 1, createdAt: -1 });
logSchema.index({ author: 1, profilePinned: -1, createdAt: -1, _id: -1 });
logSchema.index({ author: 1, clientRequestId: 1 }, {
  unique: true,
  partialFilterExpression: { clientRequestId: { $type: "string" } },
});

function losesPin(visibility, moderationHold) {
  return (visibility !== undefined && visibility !== "public") || moderationHold === true;
}

logSchema.pre("save", function () {
  if (losesPin(this.visibility, this.moderationHold)) {
    this.profilePinned = undefined;
    this.markModified("profilePinned");
  }
});

logSchema.pre(["findOneAndUpdate", "updateOne", "updateMany"], function () {
  const update = this.getUpdate();
  if (!update || Array.isArray(update)) return;
  if (losesPin(update.$set?.visibility ?? update.visibility, update.$set?.moderationHold ?? update.moderationHold)) {
    update.$unset = { ...update.$unset, profilePinned: 1 };
  }
});

export default mongoose.model("Log", logSchema);
