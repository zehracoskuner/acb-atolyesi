import mongoose from 'mongoose';

const { Schema } = mongoose;
const receipt = new Schema({
  event: { type: Schema.Types.ObjectId, required: true },
  user: { type: Schema.Types.ObjectId, required: true },
  writerId: String,
  revision: Number,
  text: String,
  receivedAt: Date,
});
receipt.index({ event: 1, user: 1 }, { unique: true });
receipt.index({ user: 1 });
const gate = new Schema({ _id: String, sealed: Boolean, sequence: Number }, { versionKey: false });

export const LiveWritingSubmissionReceipt = mongoose.model('LiveWritingSubmissionReceipt', receipt);
export const LiveWritingSubmissionGate = mongoose.model('LiveWritingSubmissionGate', gate);
