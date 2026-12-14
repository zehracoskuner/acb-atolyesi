import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingAccess as Access, LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import LiveWritingText from '../models/LiveWritingText.js';
import User from '../models/User.js';
import { eventSelect, lockEvent, readParticipationSnapshot } from './liveWritingParticipation.js';
import { recordedReviews, regularFeedback, reviewScores } from './liveWritingReviews.js';
import { readLeaderboardConsent, readVisibility } from './liveWritingVisibility.js';
import { requireArchiveScope } from './liveWritingStaffAccess.js';

export async function auditLiveWritingAccess(event, admin, action, page, subjects, session) {
  if (session && subjects.length) await lockEvent(String(event), session, undefined, '_id');
  await Access.create([{ event, admin, action, page, subjects, at: new Date() }], { session });
}

export async function readAdminPrivacyRecords(id, admin, page) {
  const limit = 10;
  return readParticipationSnapshot(id, async (event, session) => {
    await requireArchiveScope(event, admin, session);
    const filter = { event: event._id };
    const people = await Participant.find(filter).select('user visibility leaderboardConsent').sort('_id')
      .skip((page - 1) * limit).limit(limit + 1).session(session).lean();
    const subjects = people.slice(0, limit);
    const owners = subjects.map(person => person.user);
    const texts = await LiveWritingText.find({ ...filter, user: { $in: owners } })
      .select('user anonymousCode submission.text showcase.mode reviewGroup').session(session).lean();
    const reviews = await Review.find({ ...filter, submission: { $in: texts.map(text => text._id) }, ...recordedReviews })
      .select('submission reviewer scores feedback feedbackParts').session(session).lean();
    const ids = [...new Set([...owners, ...reviews.map(review => review.reviewer)].map(String))];
    const reviewers = await Participant.find({ ...filter, user: { $in: reviews.map(review => review.reviewer) } })
      .select('user visibility').session(session).lean();
    const byReviewer = new Map(reviewers.map(row => [String(row.user), row]));
    const accounts = await User.find({ _id: { $in: ids } }).select('kullaniciAdi').session(session).lean();
    const usernames = new Map(accounts.map(account => [String(account._id), account.kullaniciAdi]));
    const account = id => ({ id: String(id), username: usernames.get(String(id)) ?? null });
    const byOwner = new Map(texts.map(text => [String(text.user), text]));
    const byText = Map.groupBy(reviews, row => String(row.submission));
    const items = subjects.map(person => {
      const text = byOwner.get(String(person.user));
      return { owner: account(person.user), visibility: readVisibility(person), leaderboardConsent: readLeaderboardConsent(person),
        showcase: text?.showcase?.mode ?? 'private',
        submission: typeof text?.submission?.text === 'string'
          ? { code: text.anonymousCode, text: text.submission.text, group: text.reviewGroup } : null,
        reviews: (byText.get(String(text?._id)) ?? []).map(row => ({
          reviewer: account(row.reviewer), visibility: readVisibility(byReviewer.get(String(row.reviewer))).feedback,
          scores: reviewScores(row), feedback: regularFeedback(row), feedbackParts: row.feedbackParts,
        })) };
    });
    await auditLiveWritingAccess(event._id, admin, 'privacy_records', page, ids, session);
    return { items, page, nextPage: people.length > limit ? page + 1 : null };
  }, { project: eventSelect });
}
