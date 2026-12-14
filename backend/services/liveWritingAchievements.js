import mongoose from 'mongoose';
import Achievement from '../models/LiveWritingAchievement.js';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import User from '../models/User.js';
import { LiveWritingResult as Result } from '../models/LiveWritingReview.js';
import { humanAccounts } from '../config/accountTypes.js';
import { contestTournamentEnabled, minimumRankedReviewCount } from '../config/liveWritingEvents.js';
import { achievementDisplay, identityLinkNotice, maxPinnedAchievements } from '../config/liveWritingAchievements.js';
import { auditLiveWritingAccess } from './liveWritingAdminAccess.js';
import { requireArchiveScope } from './liveWritingStaffAccess.js';
import { fail, missing, mutateEvent, readParticipationSnapshot, validId } from './liveWritingParticipation.js';
import { liveWritingEventLabel } from './liveWritingNumbers.js';
import { publishedResultsScope } from './liveWritingVisibility.js';

const preferenceKeys = ['showAward', 'shareText', 'pinned'];
const preferences = row => Object.fromEntries(preferenceKeys.map(key => [key, row[key] === true]));
const publicEventDetails = event => ({ id: String(event._id), eventNumber: event.eventNumber, name: event.name, title: liveWritingEventLabel(event),
  startsAt: event.startsAt, timeZone: event.timeZone, sessionNumber: event.sessionNumber ?? 1 });
const eventDetails = event => ({ ...publicEventDetails(event), exerciseTitle: event.exercise?.title ?? null });
const display = (event, row) => ({ ...achievementDisplay(event, row.kind, row.group), event: eventDetails(event), group: row.group, earnedAt: row.earnedAt });
const validForPublishedResults = (event, row) => row.valid && (row.validSinceVersion ?? row.version) <= event.resultsPublication.version &&
  (event.organizationKind !== 'contest' || row.version === event.resultsPublication.version);
const approvedForProfile = event => !event.organizationKind || (event.organizationKind === 'contest' && event.awardApproval?.version === event.reviewResultVersion &&
  event.resultsPublication?.version === event.reviewResultVersion);
const enoughReviews = { $or:[{ reviewCount:{ $gte:minimumRankedReviewCount } }, { scoreMax:5, rank:1, limited:false }] };
const owned = (event, row) => ({ ...display(event, row), id: String(row._id), kind: row.kind,
  version: row.history.findLast(entry => entry.version <= event.resultsPublication.version)?.version,
  valid: validForPublishedResults(event, row), preferences: preferences(row) });

export async function readPublishedAchievements(event, user, session) {
  const resultVersion = event.resultsPublication.version;
  if (!approvedForProfile(event)) return { items: [], identityLinkNotice, maxPinned: maxPinnedAchievements, resultVersion };
  const items = await Achievement.find({ event: event._id, user,
    history: { $elemMatch: { valid: true, version: { $lte: resultVersion } } } })
    .sort('kind').session(session).lean();
  const ranked = await Result.distinct('_id', { _id: { $in: items.map(row => row.result) }, ...enoughReviews }).session(session);
  const eligible = new Set(ranked.map(String));
  return { items: items.map(row => owned(event, { ...row, valid: row.valid && eligible.has(String(row.result)) })),
    identityLinkNotice, maxPinned: maxPinnedAchievements, resultVersion };
}

export async function readOwnAchievements(id, user) {
  return readParticipationSnapshot(id, (event, session) => readPublishedAchievements(event, user, session), { scope: publishedResultsScope });
}

export async function updateOwnAchievement(id, achievement, user, body) {
  const changes = Object.entries(body ?? {}).filter(([key]) => !['acknowledgeIdentityLink', 'version'].includes(key));
  if (!validId(achievement)) throw missing();
  if (!body || typeof body !== 'object' || Array.isArray(body) || !changes.length || changes.some(([key, value]) =>
    !preferenceKeys.includes(key) || typeof value !== 'boolean') ||
    (body.acknowledgeIdentityLink !== undefined && typeof body.acknowledgeIdentityLink !== 'boolean') ||
    (body.version !== undefined && (!Number.isSafeInteger(body.version) || body.version < 1))) {
    throw fail(400, 'Başarı tercihleri geçersiz.');
  }
  return mutateEvent(id, async (event, session, at) => {
    if (!approvedForProfile(event)) throw missing();
    if (body.version !== undefined && body.version !== event.resultsPublication.version) throw fail(409, 'Sonuç sürümü değişti.');
    const filter = { _id: achievement, event: event._id, user,
      history: { $elemMatch: { valid: true, version: { $lte: event.resultsPublication.version } } } };
    const current = await Achievement.findOne(filter).session(session).lean();
    if (!current) throw missing();
    const patch = Object.fromEntries(changes.filter(([key, value]) => (current[key] === true) !== value));
    const eligible = validForPublishedResults(event, current) &&
      !!await Result.exists({ _id: current.result, ...enoughReviews }).session(session);
    if (changes.some(([, value]) => value) && !eligible) {
      throw fail(409, 'Bu başarı güncel yayımlanmış sonuçta geçerli değil.');
    }
    if (patch.showAward || patch.shareText) {
      if (body.acknowledgeIdentityLink !== true) throw fail(400, identityLinkNotice);
      patch.identityAcknowledgedAt = at;
    }
    if (event.organizationKind === 'contest') {
      const showingAward = patch.showAward ?? current.showAward;
      if (patch.pinned && !showingAward) throw fail(409, 'Başarını öne çıkarmak için profil görünürlüğünü aç.');
      if (patch.showAward === false && current.pinned) patch.pinned = false;
    }
    if (patch.pinned) {
      const count = event.organizationKind === 'contest' ? await Achievement.aggregate([
        { $match: { user: current.user, valid: true, showAward: true, pinned: true } },
        ...releasedAchievementStages(), { $count: 'total' },
      ]).session(session).then(rows => rows[0]?.total ?? 0) : await Achievement.countDocuments({ user, pinned: true }).session(session);
      if (count >= maxPinnedAchievements) throw fail(409, 'Profilde en fazla üç başarı öne çıkarılabilir.');
    }
    if (event.organizationKind === 'contest' && body.shareText === false) {
      await Achievement.updateMany({ event: event._id, user, submission: current.submission, shareText: true },
        { $set: { shareText: false } }, { session });
    }
    if (Object.keys(patch).length) await Achievement.updateOne(filter, { $set: patch }, { session });
    return { item: owned(event, { ...current, ...patch, valid: eligible }) };
  }, { scope: publishedResultsScope, user, project: '' });
}

const releasedEvent = () => ({
  $lookup: { from: Event.collection.name, localField: 'event', foreignField: '_id', as: 'sourceEvent',
    pipeline: [{ $match: { ...publishedResultsScope, deletedAt: null, ...(!contestTournamentEnabled() && { contestPolicy:{ $ne:true } }),
      $or: [{ organizationKind: null }, {
      organizationKind: 'contest',
      $expr: { $and: [{ $eq: ['$awardApproval.version','$reviewResultVersion'] }, { $eq: ['$resultsPublication.version','$reviewResultVersion'] }] },
    }] } }] },
});
const releasedVersion = { $match: { $expr: { $and: [
  { $lte: [{ $ifNull: ['$validSinceVersion', '$version'] }, '$sourceEvent.resultsPublication.version'] },
  { $or: [{ $ne: ['$sourceEvent.organizationKind', 'contest'] }, { $eq: ['$version', '$sourceEvent.resultsPublication.version'] }] },
] } } };
const releasedResult = { $lookup: { from: Result.collection.name, localField: 'result', foreignField: '_id', as: 'rankedResult',
  pipeline: [{ $match: enoughReviews }, { $project: { _id: 1 } }] } };
export const releasedAchievementStages = () => [releasedEvent(), { $unwind: '$sourceEvent' }, releasedVersion, releasedResult,
  { $match: { 'rankedResult.0': { $exists: true } } }];

export async function releasedAwardEventIds(user, eventIds) {
  if (!eventIds.length) return new Set();
  const rows = await Achievement.aggregate([
    { $match: { user: new mongoose.Types.ObjectId(user), event: { $in: eventIds }, valid: true } },
    ...releasedAchievementStages(), { $group: { _id: '$event' } },
  ]);
  return new Set(rows.map(row => String(row._id)));
}

async function profileAccount(user) {
  if (!validId(user) || !await User.exists({ _id: user, ...humanAccounts, role: { $ne: 'banned' } })) throw missing();
  return new mongoose.Types.ObjectId(user);
}

const profileTexts = (summary = false) => [
  { $group: { _id: '$submission', sourceEvent: { $first: '$sourceEvent' }, earnedAt: { $max: '$earnedAt' } } },
  { $lookup: { from: Text.collection.name, localField: '_id', foreignField: '_id', as: 'text',
    pipeline: [
      { $match: { withdrawnAt: null, 'submission.text': { $type: 'string', $ne: '' } } },
      { $project: { _id: 0, words: '$submission.words', ...(summary
        ? { excerpt: { $substrCP: ['$submission.text', 0, 180] }, hasMore: { $gt: [{ $strLenCP: '$submission.text' }, 180] } }
        : { body: '$submission.text' }) } },
    ] } },
  { $unwind: '$text' },
];

export async function readProfileAchievements(user, view, page, organization, format) {
  const account = await profileAccount(user);
  if (!['awards', 'texts'].includes(view) || (organization !== undefined && organization !== 'contest')) throw fail(400, 'Geçersiz profil görünümü.');
  if (format !== undefined && format !== 'summary') throw fail(400, 'Geçersiz profil biçimi.');
  const limit = 25;
  const showingAwards = view === 'awards';
  const summary = format === 'summary';
  const rows = await Achievement.aggregate([
    { $match: { user: account, valid: true, [showingAwards ? 'showAward' : 'shareText']: true } },
    ...releasedAchievementStages(),
    ...(organization ? [{ $match: { 'sourceEvent.organizationKind': organization } }] : []),
    ...(showingAwards ? [{ $sort: { pinned: -1, earnedAt: -1, _id: 1 } }] : [
      ...profileTexts(summary), { $sort: { earnedAt: -1, _id: 1 } },
    ]),
    { $skip: (page - 1) * limit }, { $limit: limit + 1 },
  ]);
  return { items: rows.slice(0, limit).map(row => showingAwards
    ? { ...achievementDisplay(row.sourceEvent, row.kind, row.group), event: publicEventDetails(row.sourceEvent),
      group: row.group, earnedAt: row.earnedAt, pinned: row.pinned === true }
    : summary ? { event: publicEventDetails(row.sourceEvent), ...row.text } : { text: row.text.body }),
  nextPage: rows.length > limit ? page + 1 : null };
}

export async function readProfileWorkshopText(user, eventId) {
  const account = await profileAccount(user);
  if (!validId(eventId)) throw missing();
  const [row] = await Achievement.aggregate([
    { $match: { user: account, event: new mongoose.Types.ObjectId(eventId), valid: true, shareText: true } },
    ...releasedAchievementStages(),
    { $match: { 'sourceEvent.organizationKind': 'contest' } },
    ...profileTexts(),
    { $limit: 1 },
  ]);
  if (!row) throw missing();
  return { event: publicEventDetails(row.sourceEvent), text: row.text.body };
}

export async function readAdminAchievements(id, admin, page) {
  const limit = 25;
  return readParticipationSnapshot(id, async (event, session) => {
    await requireArchiveScope(event, admin, session);
    const rows = await Achievement.find({ event: event._id }).sort('_id').skip((page - 1) * limit).limit(limit + 1).session(session).lean();
    const batch = rows.slice(0, limit);
    await auditLiveWritingAccess(event._id, admin, 'evaluation_records', page, batch.map(row => row.user), session);
    return { items: batch.map(row => ({ ...display(event, row), userId: row.user, kind: row.kind, valid: row.valid,
      version: row.version, preferences: preferences(row), history: row.history })), page, nextPage: rows.length > limit ? page + 1 : null };
  });
}
