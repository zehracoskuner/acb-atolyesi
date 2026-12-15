import mongoose from 'mongoose';
import { booleanSettings, contestCapacity, eventStatusLabels, eventTypes, numberSettings } from '../config/liveWritingEvents.js';

const { Schema } = mongoose;
const embedded = fields => new Schema(fields, { _id: false });
const admin = { type: Schema.Types.ObjectId, ref: 'User' };
const snapshot = embedded({
  id: String, catalogVersion: String, contentHash: String, capturedAt: Date,
  title: String, category: String, level: String, duration: Schema.Types.Mixed,
  prompt: String, constraints: String, gain: String, hint: String, examples: [String],
});
const scoring = embedded({
  version: Number, criteria: [embedded({ id: String, label: String, question: String })],
  minScore: Number, maxScore: Number, minTotal: Number, maxTotal: Number,
});
const settings = embedded({
  ...Object.fromEntries(Object.entries(numberSettings).map(([key, field]) => [key, {
    type: Number, min: field.min, max: key === 'totalCapacity' ? contestCapacity : field.max, validate: Number.isInteger,
  }])),
  ...Object.fromEntries(Object.keys(booleanSettings).map(key => [key, Boolean])),
});
const audit = embedded({
  action: { type: String, required: true }, by: admin, at: { type: Date, required: true },
  from: String, to: String, reason: String, previousExercise: snapshot,
  previousResultThemeId: String, resultThemeId: String,
  previousSchedule: embedded({ timeZone: String, startsAt: Date, registrationOpensAt: Date, registrationClosesAt: Date,
    confirmationOpensAt: Date, confirmationClosesAt: Date }),
  committedSeats: Number, previousCapacity: Number, capacity: Number,
  minutes: Number, startMode: String,
  sourceRevision: Number,
  requestId: String, requestHash: String, count: Number,
  subject: admin,
  permissions: embedded({ pause: Boolean, resume: Boolean, extend: Boolean }),
});

const schema = new Schema({
  name: String, shortDescription: String, description: String,
  eventNumber: { type: Number, min: 1, validate: Number.isSafeInteger, immutable: true },
  organizationKind: { type: String, enum: ['meetup', 'contest'], immutable: true },
  automaticFlow: Boolean,
  seriesNumber: { type: Number, min: 1, immutable: true },
  parentEvent: { type: Schema.Types.ObjectId, ref: 'LiveWritingEvent', immutable: true },
  sessionNumber: { type: Number, min: 1, immutable: true },
  sessionSequence: Number,
  seriesCompletedAt: Date,
  betaExtended: Boolean,
  beta: Boolean,
  pilotReview: Boolean,
  contestPolicy: Boolean,
  contestSettings: embedded({ communityDays:Number, minimum:Number, ideal:Number }),
  contestCommunityAt: Date,
  contestWithoutTrophy: Boolean,
  contestResultDelivery: embedded({ at:Date, cursor:Schema.Types.ObjectId, done:Boolean, version:Number }),
  reviewAsyncAt: Date,
  reviewCoverageNotifiedAt: Date,
  reviewLiveNotifiedAt: Date,
  closedWithoutResults: embedded({ at: Date, reason: String }),
  technicalEnd: embedded({ at: Date, reason: String }),
  technicalDraft: embedded({ message: String, feed: Boolean }),
  technicalNotice: embedded({ message: String, feed: Boolean, at: Date }),
  lobbyAnnouncement: embedded({ message: String, at: Date }),
  pilotHighlight: embedded({ submission: { type: Schema.Types.ObjectId, ref: 'LiveWritingText' }, at: Date, averageScore: Number, reviewCount: Number }),
  pilotAnnouncementDelivery: embedded({ at: Date, cursor: Schema.Types.ObjectId, done: Boolean }),
  pilotHighlightDelivery: embedded({ at: Date, cursor: Schema.Types.ObjectId, done: Boolean, submission: Schema.Types.ObjectId }),
  welcomeMessage: String,
  reminderScheduleVersion: Number,
  pilotResultNoticeAt: Date,
  rankingEnabled: Boolean,
  trophyEnabled: Boolean,
  criterionAwardsEnabled: Boolean,
  awardApproval: embedded({ version: Number, at: Date, by: admin }),
  exerciseReveal: embedded({ mode: { type: String, enum: ['start', 'offset', 'scheduled', 'manual'] }, minutes: Number, at: Date }),
  exerciseRevealedAt: Date,
  type: { type: String, enum: Object.keys(eventTypes) },
  status: { type: String, enum: Object.keys(eventStatusLabels), default: 'draft', required: true },
  timeZone: String, startsAt: Date, registrationOpensAt: Date, registrationClosesAt: Date,
  announcedAt: Date, approvedAt: Date, registrationClosedAt: Date,
  publicCategory: String, publicLevel: String,
  confirmation: embedded({ opensAt: Date, closesAt: Date, offerMinutes: Number, priorityMinutes: Number }),
  scheduleVersion: { type: Number, default: 1 },
  queueSequence: { type: Number, default: 0 },
  participationVersion: { type: Number, default: 0 },
  reconcileAt: Date,
  followUpFrom: { type: Schema.Types.ObjectId, ref: 'LiveWritingEvent' },
  invitationsPreparedAt: Date,
  priorityStartsAt: Date,
  priorityUntil: Date,
  settings, exercise: snapshot, scoring,
  createdBy: admin, requestId: { type: String, required: true, immutable: true, select: false },
  requestHash: { type: String, required: true, immutable: true, select: false },
  revision: { type: Number, default: 0, required: true },
  // Future child writers must set this in the same transaction as their first record.
  hasActivity: { type: Boolean, default: false, required: true },
  postponedFromStartsAt: Date,
  publicScheduleChange: embedded({ previousTimeZone: String, reason: String }),
  startMode: { type: String, enum: ['automatic', 'manual'], default: 'automatic' },
  gatheringOpenedAt: Date,
  writingStartedAt: Date,
  emptySessionCheckedAt: Date,
  writingEndsAt: Date,
  submissionEndsAt: Date,
  pausedAt: Date,
  pausedMilliseconds: { type: Number, default: 0 },
  extendedMinutes: { type: Number, default: 0 },
  nextLiveActionAt: Date,
  finalizedAt: Date,
  reviewPoolAt: Date,
  reviewGroupCount: Number,
  reviewStartedAt: Date,
  reviewLiveEndsAt: Date,
  reviewHoldAt: Date,
  reviewEndsAt: Date,
  reviewPausedAt: Date,
  reviewExtendedMinutes: Number,
  reviewClosedAt: Date,
  reviewsFinalizedAt: Date,
  reviewResultVersion: Number,
  resultThemeId: String,
  awardsVersion: Number,
  rankingDisabled: { type: Boolean, default: false },
  resultsPublication: embedded({ version: Number, publishedAt: Date, publishedBy: admin, automatic: Boolean }),
  leaderboardPublication: embedded({ version: Number, publishedAt: Date, publishedBy: admin }),
  history: { type: [audit], default: [] },
  deletedAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ requestId: 1 }, { unique: true });
schema.index({ eventNumber: 1 }, { unique: true, partialFilterExpression: { eventNumber: { $type: 'number' } } });
schema.index({ organizationKind: 1, seriesNumber: 1 }, { unique: true, partialFilterExpression: { seriesNumber: { $type: 'number' }, parentEvent: null } });
schema.index({ parentEvent: 1, sessionNumber: 1 }, { unique: true, partialFilterExpression: { parentEvent: { $type: 'objectId' } } });
schema.index({ organizationKind: 1, seriesCompletedAt: 1 });
schema.index({ deletedAt: 1, status: 1, startsAt: 1, _id: 1 });
schema.index({ deletedAt: 1, reconcileAt: 1, _id: 1 });
schema.index({ nextLiveActionAt: 1 }, { sparse: true });
schema.index({ status: 1, reviewEndsAt: 1 });
schema.index({ 'pilotAnnouncementDelivery.done':1, 'pilotAnnouncementDelivery.at':1 }, { partialFilterExpression:{ 'pilotAnnouncementDelivery.done':false } });
schema.index({ 'pilotHighlightDelivery.done':1, 'pilotHighlightDelivery.at':1 }, { partialFilterExpression:{ 'pilotHighlightDelivery.done':false } });
schema.index({ 'contestResultDelivery.done':1, 'contestResultDelivery.at':1 }, { partialFilterExpression:{ 'contestResultDelivery.done':false } });

export default mongoose.model('LiveWritingEvent', schema);
