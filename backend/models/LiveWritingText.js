import mongoose from 'mongoose';
import { liveWritingShowcaseModes } from '../../shared/liveWritingPrivacy.js';

const { Schema } = mongoose;
const embedded = fields => new Schema(fields, { _id: false });
const copy = { text: String, words: Number, savedAt: Date, revision: Number };
const schema = new Schema({
  event: { type: Schema.Types.ObjectId, ref: 'LiveWritingEvent', required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  anonymousCode: { type: String, required: true, immutable: true },
  writerId: String,
  revision: { type: Number, default: 0 },
  draft: embedded(copy),
  timely: embedded(copy),
  invalidAt: Date,
  recovery: [embedded({ ...copy, key: String, kind: { type: String, enum: ['device', 'invalid', 'late_submission', 'after_deadline'] } })],
  submission: embedded({ ...copy, submittedAt: Date, kind: { type: String, enum: ['early', 'technical', 'automatic'] } }),
  showcase: embedded({ mode: { type: String, enum: liveWritingShowcaseModes }, code: String, changedAt: Date }),
  withdrawnAt: Date,
  reviewGroup: Number,
  contestQualification: embedded({ category:String, sum:Number, count:Number, admitted:Boolean }),
});

schema.index({ event: 1, user: 1 }, { unique: true });
schema.index({ event: 1, anonymousCode: 1 }, { unique: true });
schema.index({ user: 1 });
schema.index({ event: 1, reviewGroup: 1, _id: 1 });
schema.index({ event:1, 'contestQualification.admitted':1 });

export default mongoose.model('LiveWritingText', schema);
