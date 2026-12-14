import mongoose from 'mongoose';

const { Schema } = mongoose;
const reference = ref => ({ type: Schema.Types.ObjectId, ref, required: true });
const evidence = {
  result: reference('LiveWritingResult'),
  version: { type: Number, required: true },
  valid: { type: Boolean, required: true },
};

const schema = new Schema({
  user: reference('User'),
  event: reference('LiveWritingEvent'),
  submission: reference('LiveWritingText'),
  group: { type: Number, required: true },
  kind: { type: String, required: true },
  earnedAt: { type: Date, required: true },
  validSinceVersion: Number,
  ...evidence,
  showAward: { type: Boolean, default: false },
  shareText: { type: Boolean, default: false },
  pinned: { type: Boolean, default: false },
  identityAcknowledgedAt: Date,
  history: [new Schema({ ...evidence, at: Date }, { _id: false })],
});

schema.index({ event: 1, user: 1, kind: 1 }, { unique: true });
schema.index({ user: 1, valid: 1, showAward: 1 });
schema.index({ user: 1, pinned: 1 });

export default mongoose.model('LiveWritingAchievement', schema);
