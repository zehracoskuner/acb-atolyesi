import { randomInt, randomUUID } from 'node:crypto';
import { balancedLiveWritingGroups } from '../../shared/liveWritingEvents.js';
import { validateLiveText } from '../../shared/liveWriting.js';
import { numberSettings, reviewTarget } from '../config/liveWritingEvents.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import { balancedContestAssignments } from './liveWritingContestPolicy.js';

export const submittedTexts = { 'submission.text': { $type: 'string' }, withdrawnAt: null };
export const pooledTexts = { reviewGroup: { $gte: 1 } };
const setting = (event, key) => event.settings?.[key] ?? numberSettings[key].default;

export function shuffleReviewEntries(items, random = randomInt) {
  const shuffled = [...items];
  for (let end = shuffled.length - 1; end > 0; end--) {
    const other = random(end + 1);
    [shuffled[end], shuffled[other]] = [shuffled[other], shuffled[end]];
  }
  return shuffled;
}

export function distributeLiveWritingReviews(texts, capacity, target) {
  let start = 0;
  return balancedLiveWritingGroups(texts.length, capacity).flatMap((size, group) => {
    const members = texts.slice(start, start + size);
    start += size;
    return members.flatMap((entry, index) => Array.from({ length: Math.min(target, size - 1) }, (_, offset) => ({
      group: group + 1, reviewer: entry.user, submission: members[(index + offset + 1) % size]._id,
    })));
  });
}

function validSubmission(row, event) {
  const submission = row.submission;
  if (!['early', 'automatic', 'technical'].includes(submission.kind) ||
      !validateLiveText(submission.text, setting(event, 'maxWords')).valid) return false;
  // Older finalized records may predate the room's timing and revision fields.
  if (!event.writingEndsAt) return !!event.finalizedAt;
  return submission.savedAt instanceof Date && submission.submittedAt instanceof Date &&
    Number.isSafeInteger(submission.revision) && submission.revision > 0 &&
    (!event.writingStartedAt || submission.savedAt >= event.writingStartedAt) &&
    submission.savedAt <= event.writingEndsAt && submission.submittedAt >= submission.savedAt &&
    (submission.kind !== 'technical' || submission.submittedAt >= event.writingEndsAt) &&
    submission.submittedAt <= (submission.kind === 'early' ? event.writingEndsAt : event.submissionEndsAt);
}

async function eligiblePoolEntries(event, session) {
  const memberFilter = { event: event._id, status: 'confirmed', 'attendance.at': { $type: 'date' } };
  if (event.writingStartedAt) memberFilter.enteredWritingAt = { $type: 'date' };
  const members = await Participant.distinct('user', memberFilter).session(session);
  const texts = await LiveWritingText.find({ event: event._id, user: { $in: members }, ...submittedTexts })
    .select('user submission').session(session).lean();
  return texts.filter(row => validSubmission(row, event));
}

async function saveGroups(event, at, groups, session) {
  if (groups.length) await LiveWritingText.bulkWrite(groups.map((ids, index) => ({
    updateMany: { filter: { event: event._id, _id: { $in: ids } }, update: { $set: { reviewGroup: index + 1 } } },
  })), { session });
  return { reviewPoolAt: at, reviewGroupCount: groups.length };
}

// Called under the event write lock, after automatic submissions are stored.
export async function freezeReviewPool(event, at, session) {
  const texts = await eligiblePoolEntries(event, session);
  const ids = shuffleReviewEntries(texts.map(row => row._id));
  if (event.contestPolicy) return saveGroups(event, at, ids.length ? [ids] : [], session);
  const sizes = balancedLiveWritingGroups(ids.length, setting(event, 'groupCapacity'));
  let start = 0;
  const groups = sizes.map(size => {
    const group = ids.slice(start, start + size);
    start += size;
    return group;
  });
  return saveGroups(event, at, groups, session);
}

// Pre-versioning cyclic assignments encode their group in graph connectivity.
export async function adoptLegacyReviewPool(event, at, session) {
  const texts = await eligiblePoolEntries(event, session);
  const records = await Review.find({ event: event._id }).select('reviewer submission recordedAt').session(session).lean();
  const byUser = new Map(texts.map(text => [String(text.user), String(text._id)]));
  const neighbors = new Map(texts.map(text => [String(text._id), []]));
  const children = new Map();
  for (const row of records) {
    const source = byUser.get(String(row.reviewer));
    const target = String(row.submission);
    if (source && source !== target && neighbors.has(target)) {
      neighbors.get(source).push(target);
      neighbors.get(target).push(source);
      children.set(String(row._id), target);
    }
  }
  const groups = [];
  const groupOf = new Map();
  for (const textId of neighbors.keys()) {
    if (groupOf.has(textId)) continue;
    const group = [textId];
    groups.push(group);
    groupOf.set(textId, groups.length);
    for (const current of group) for (const neighbor of neighbors.get(current)) {
      if (groupOf.has(neighbor)) continue;
      groupOf.set(neighbor, groups.length);
      group.push(neighbor);
    }
  }
  const assignedAt = event.history?.find(entry => entry.action === 'reviews_open')?.at ??
    new Date(+(event.reviewEndsAt ?? at) - setting(event, 'reviewMinutes') * 60_000);
  if (records.length) await Review.bulkWrite(records.map(row => {
    const group = groupOf.get(children.get(String(row._id)));
    return { updateOne: { filter: { _id: row._id }, update: { $set: { group, assignedAt,
      revision: 0, status: group ? row.recordedAt ? 'completed' : 'expired' : 'cancelled' } } } };
  }), { session });
  return saveGroups(event, at, groups, session);
}

export async function createReviewAssignments(event, at, session) {
  const texts = await LiveWritingText.find({ event: event._id, ...pooledTexts }).select('user reviewGroup').session(session).lean();
  const assignments = [];
  for (const [group, members] of Map.groupBy(texts, row => row.reviewGroup)) {
    const ordered = shuffleReviewEntries(members);
    const rows = event.contestPolicy ? balancedContestAssignments(ordered) :
      distributeLiveWritingReviews(ordered, Math.max(2, ordered.length), reviewTarget(event));
    for (const reviewerRows of Map.groupBy(rows, row => String(row.reviewer)).values()) {
      shuffleReviewEntries(reviewerRows).forEach((row, position) => assignments.push({
        ...row, group, position, event: event._id, assignment: randomUUID(), assignedAt: at, status: 'pending', revision: 0,
      }));
    }
  }
  if (assignments.length) await Review.insertMany(assignments, { session });
}
