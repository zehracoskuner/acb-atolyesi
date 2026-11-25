import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  url: { type: String, required: true, unique: true },
  publicId: String, providerVersion: String, providerUrl: String,
  privatePortrait: Boolean,
  evidence: { type: new mongoose.Schema({ publicId: String, version: String, format: String, sha256: String }, { _id: false }), default: undefined },
  bytes: { type: Buffer, select: false }, mime: String,
  state: { type: String, enum: ['active', 'removed'], default: 'active' },
  delivery: { type: String, enum: ['available', 'restricted', 'purge_pending', 'purged', 'external'], default: 'available' },
  deliveryError: String,
  characterStage: {
    kind: { type: String, enum: ['avatar', 'banner'] },
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'CharacterApplication' },
    evidenceKey: String,
    expiresAt: Date,
  },
}, { timestamps: true });
schema.index({ 'characterStage.expiresAt': 1 }, {
  partialFilterExpression: { 'characterStage.expiresAt': { $type: 'date' } },
});
export default mongoose.model('ImageAsset', schema);
