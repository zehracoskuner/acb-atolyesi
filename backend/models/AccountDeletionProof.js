import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  sessionHash: String,
  fingerprint: String,
  email: String,
  codeId: String,
  codeHash: String,
  attempts: Number,
  sentAt: Date,
  grantHash: String,
  expiresAt: { type: Date, required: true, expires: 0 },
}, { versionKey: false });

export default mongoose.model('AccountDeletionProof', schema);
