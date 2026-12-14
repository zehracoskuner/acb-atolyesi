import mongoose from 'mongoose';

const { Schema } = mongoose;
const ref = type => ({ type: Schema.Types.ObjectId, ref: type });
const event = ref('LiveWritingEvent');
const user = ref('User');

const access = new Schema({
  event, admin: user, at: Date, finishedAt: Date, action: String, status: String,
  type: String, version: Number, categories: [String], count: Number, failure: String,
});
access.index({ event: 1, _id: -1 });
access.index({ admin: 1, at: -1 });

const archiveLease = new Schema({ _id: String, owner: String, expiresAt: Date }, { versionKey: false });

const moderator = new Schema({
  event, user, pause: Boolean, resume: Boolean, extend: Boolean,
});
moderator.index({ event: 1, user: 1 }, { unique: true });
moderator.index({ user: 1, event: 1 });

const moderationCase = new Schema({
  event, review: ref('LiveWritingReview'), kind: String, status: String, assignedTo: user,
  history: [new Schema({ action: String, by: user, at: Date, reason: String, version: Number }, { _id: false })],
}, { timestamps: true });
moderationCase.index({ event: 1, review: 1, kind: 1 }, { unique: true });
moderationCase.index({ event: 1, _id: 1 });

export const LiveWritingArchiveAccess = mongoose.model('LiveWritingArchiveAccess', access);
export const LiveWritingArchiveLease = mongoose.model('LiveWritingArchiveLease', archiveLease);
export const LiveWritingModerator = mongoose.model('LiveWritingModerator', moderator);
export const LiveWritingModerationCase = mongoose.model('LiveWritingModerationCase', moderationCase);
