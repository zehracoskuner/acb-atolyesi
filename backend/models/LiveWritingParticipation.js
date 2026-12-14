import mongoose from 'mongoose';
import { participationCommands, participationLabels } from '../../shared/liveWritingEvents.js';
import { liveWritingVisibility } from '../../shared/liveWritingPrivacy.js';

const { Schema } = mongoose;
const event = { type: Schema.Types.ObjectId, ref: 'LiveWritingEvent', required: true };
const user = { type: Schema.Types.ObjectId, ref: 'User', required: true };
const status = { type: String, enum: Object.keys(participationLabels) };
const visibility = new Schema({
  text: { type: String, enum: liveWritingVisibility },
  feedback: { type: String, enum: liveWritingVisibility },
}, { _id: false });
const participant = new Schema({
  event, user,
  seriesEvent: { type: Schema.Types.ObjectId, ref: 'LiveWritingEvent' },
  requestedSession: { type: Schema.Types.ObjectId, ref: 'LiveWritingEvent' },
  visibility,
  leaderboardConsent: new Schema({ allowed: Boolean, changedAt: Date, noticeVersion: Number }, { _id: false }),
  contestCommunityConsent: Date,
  constructiveAgreement: new Schema({ acceptedAt: Date, noticeVersion: Number }, { _id: false }),
  firstRequestedAt: { type: Date, required: true }, firstQueueOrder: Number,
  requestedAt: Date, queueOrder: Number, joinCount: Number,
  status: { ...status, required: true }, statusChangedAt: Date, withdrawnAt: Date,
  offerExpiresAt: Date, offerVersion: { type: Number, default: 0 },
  confirmedAt: Date,
  previousSession: new Schema({ startsAt: Date, timeZone: String, number: Number }, { _id: false }),
  declinedSessionAt: Date,
  roomEnteredAt: Date,
  lastSeenAt: Date,
  reviewReturnedAt: Date,
  enteredWritingAt: Date,
  reviewTechnicalAt: Date,
  attendance: new Schema({ at: Date, kind: { type: String, enum: ['on_time', 'late'] } }, { _id: false }),
});
participant.index({ event: 1, user: 1 }, { unique: true });
participant.index({ seriesEvent: 1, user: 1 }, { unique: true, partialFilterExpression: { seriesEvent: { $type: 'objectId' } } });
participant.index({ event: 1, status: 1, queueOrder: 1 });
participant.index({ event: 1, queueOrder: 1 });
participant.index({ event: 1, status: 1, offerExpiresAt: 1 });
participant.index({ user: 1 });

const command = new Schema({
  event, user, requestId: { type: String, required: true },
  action: { type: String, enum: participationCommands, required: true },
  visibility,
  leaderboardConsent: Boolean,
  contestCommunityVersion: Number,
  publicationNoticeVersion: Number,
  constructiveNoticeVersion: Number,
  at: Date, scheduleVersion: Number, offerVersion: Number, from: status, to: status, attendanceKind: String, effect: Boolean,
});
command.index({ event: 1, user: 1, requestId: 1 }, { unique: true });
command.index({ user: 1 });

const invitation = new Schema({
  event, user, sourceRank: Number, preparedAt: Date,
});
invitation.index({ event: 1, user: 1 }, { unique: true });
invitation.index({ user: 1 });

export const LiveWritingParticipant = mongoose.model('LiveWritingParticipant', participant);
export const LiveWritingCommand = mongoose.model('LiveWritingCommand', command);
export const LiveWritingInvitation = mongoose.model('LiveWritingInvitation', invitation);
