import mongoose from 'mongoose';

const { Schema } = mongoose;
const reference = ref => ({ type: Schema.Types.ObjectId, ref, required: true });
const criterionScore = new Schema({ criterion: String, score: Number }, { _id: false });
const detail = fields => new Schema(fields, { _id: false });
const feedbackParts = detail({ liked: String, improve: String });
export const activeReviewStatuses = ['pending', 'reading', 'draft'];
export const reportReasons = ['abuse', 'harassment', 'personal_information', 'irrelevant'];
const review = new Schema({
  event: reference('LiveWritingEvent'),
  submission: reference('LiveWritingText'),
  reviewer: reference('User'),
  assignment: { type: String, required: true },
  group: Number,
  assignedAt: Date,
  readingAt: Date,
  status: { type: String, enum: [...activeReviewStatuses, 'completed', 'expired', 'cancelled', 'reassign'] },
  revision: Number,
  position: Number,
  community: Boolean,
  communityOpen: Boolean,
  communityExpiresAt: Date,
  firstAssignedAt: Date,
  extraReason: String,
  extraRequestId: String,
  requestId: String,
  commandHash: String,
  recordedAt: Date,
  scores: [criterionScore],
  feedback: String,
  feedbackParts,
  lateFeedback: detail({ text: String, parts: feedbackParts, recordedAt: Date, requestId: String }),
  reports: [detail({ kind: String, reason: String, at: Date })],
  hiddenAt: Date,
  lateHiddenAt: Date,
  reportDismissedAt: Date,
  lateReportDismissedAt: Date,
  textReportDismissedAt: Date,
  invalidatedAt: Date,
  moderation: [detail({ action: String, by: Schema.Types.ObjectId, at: Date, reason: String })],
});
review.index({ event: 1, reviewer: 1, submission: 1 }, { unique: true });
review.index({ event: 1, submission: 1 });
review.index({ event: 1, assignment: 1 }, { unique: true });
review.index({ reviewer: 1 });
review.index({ event: 1, group: 1, reviewer: 1 });
review.index({ event: 1, status: 1 });
review.index({ event: 1, _id: 1 });
review.index({ event:1, reviewer:1 }, { unique:true, partialFilterExpression:{ communityOpen:true } });

const result = new Schema({
  event: reference('LiveWritingEvent'),
  submission: reference('LiveWritingText'),
  reviewCount: Number,
  averageScore: Number,
  scoreMax: Number,
  rank: Number,
  orderRank: Number,
  version: Number,
  group: Number,
  limited: Boolean,
  criterionAverages: [criterionScore],
  achievements: [String],
  reviews: [Schema.Types.ObjectId],
});
result.index({ event: 1, submission: 1, version: 1 }, { unique: true });
result.index({ event: 1, version: 1, group: 1, orderRank: 1, submission: 1 });
result.index({ submission: 1 });

const version = new Schema({
  event: reference('LiveWritingEvent'),
  version: { type: Number, required: true },
  rulesVersion: Number,
  scoringVersion: Number,
  minReviews: Number,
  approvedAt: Date,
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User', required() { return !this.automatic; } },
  automatic: Boolean,
  reason: String,
  publishedAt: Date,
  publishedBy: Schema.Types.ObjectId,
  publicationKey: String,
});
version.index({ event: 1, version: 1 }, { unique: true });
version.index({ publicationKey: 1 }, { unique: true, sparse: true });

const signal = new Schema({
  event: reference('LiveWritingEvent'),
  actor: reference('User'),
  kind: String,
  at: Date,
  count: Number,
});
signal.index({ event: 1, actor: 1, kind: 1 }, { unique: true });
signal.index({ actor: 1 });

const access = new Schema({
  event: reference('LiveWritingEvent'),
  admin: reference('User'),
  action: { type: String, enum: ['participants', 'privacy_records', 'evaluation_records', 'publish_leaderboard'], required: true },
  page: Number,
  subjects: [Schema.Types.ObjectId],
  at: { type: Date, required: true },
});
access.index({ event: 1, at: -1 });
access.index({ subjects: 1 });

export const LiveWritingReview = mongoose.model('LiveWritingReview', review);
export const LiveWritingResult = mongoose.model('LiveWritingResult', result);
export const LiveWritingAccess = mongoose.model('LiveWritingAccess', access);
export const LiveWritingResultVersion = mongoose.model('LiveWritingResultVersion', version);
export const LiveWritingReviewSignal = mongoose.model('LiveWritingReviewSignal', signal);
