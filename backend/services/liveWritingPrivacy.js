import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingResult as Result, LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import LiveWritingText from '../models/LiveWritingText.js';
import User from '../models/User.js';
import Note from '../models/Note.js';
import { contestTournamentEnabled, liveWritingResultExtrasEnabled, minimumRankedReviewCount } from '../config/liveWritingEvents.js';
import { liveWritingShowcaseModes } from '../../shared/liveWritingPrivacy.js';
import { countLiveWords } from '../../shared/liveWriting.js';
import { humanAccounts } from '../config/accountTypes.js';
import { eventSelect, fail, missing, mutateEvent, publicEvents, readParticipationSnapshot } from './liveWritingParticipation.js';
import { canReview, lateFeedbackText, progressDetails, recordedReviews, regularFeedback, reviewScores, reviewStatus, scoreRules, submittedTexts } from './liveWritingReviews.js';
import { pooledTexts } from './liveWritingReviewPool.js';
import { publicExercise } from './liveWritingCatalog.js';
import { parseVisibility, publishedResultsScope as publishedScope, readLeaderboardConsent, readVisibility, resultsArePublished } from './liveWritingVisibility.js';
import { readPublishedAchievements } from './liveWritingAchievements.js';
import { canAward } from './liveWritingOrganization.js';
import Achievement from '../models/LiveWritingAchievement.js';
import { lockActiveAccount } from './accountWrites.js';

export async function readOwnPublicationPreferences(user) {
  const [official, profile, showcase] = await Promise.all([
    Participant.countDocuments({ user, 'leaderboardConsent.allowed': true }),
    Achievement.countDocuments({ user, $or: [{ showAward: true }, { shareText: true }, { pinned: true }] }),
    LiveWritingText.countDocuments({ user, 'showcase.mode': { $in: ['anonymous','username'] } }),
  ]);
  return { official, profile, showcase };
}

export async function withdrawAllOwnPublications(user) {
  return mongoose.connection.transaction(async session => {
    await lockActiveAccount(user, session);
    const now = new Date();
    const official = await Participant.updateMany({ user, 'leaderboardConsent.allowed': true },
      { $set: { 'leaderboardConsent.allowed': false, 'leaderboardConsent.changedAt': now } }, { session });
    const profile = await Achievement.updateMany({ user, $or: [{ showAward: true }, { shareText: true }, { pinned: true }] },
      { $set: { showAward: false, shareText: false, pinned: false } }, { session });
    const showcase = await LiveWritingText.updateMany({ user, 'showcase.mode': { $in: ['anonymous','username'] } },
      { $set: { showcase: { mode: 'private', changedAt: now } } }, { session });
    const texts = await LiveWritingText.distinct('_id', { user }).session(session);
    if (texts.length) await LiveWritingEvent.updateMany({ 'pilotHighlight.submission':{ $in:texts } }, { $unset:{ pilotHighlight:1 } }, { session });
    return { official: official.modifiedCount, profile: profile.modifiedCount, showcase: showcase.modifiedCount };
  });
}

export async function changeOwnVisibility(id, user, body) {
  const patch = parseVisibility(body);
  if (!patch) throw fail(400, 'Görünürlük tercihleri geçersiz.');
  return mutateEvent(id, async (event, session) => {
    const filter = { event: event._id, user };
    const member = await Participant.findOne(filter).select('visibility').session(session).lean();
    if (!member) throw missing();
    const current = readVisibility(member);
    if ((event.resultsPublication?.publishedAt || ['results_published', 'completed'].includes(event.status)) &&
        Object.entries(patch).some(([key, mode]) => mode === 'username' && current[key] !== mode)) {
      throw fail(409, 'Bu aşamada yalnızca görünürlüğü azaltabilirsiniz.');
    }
    await Participant.updateOne(filter, { $set: Object.fromEntries(Object.entries(patch).map(([key, mode]) => [`visibility.${key}`, mode])) },
      { session, runValidators: true });
    return { visibility: { ...current, ...patch } };
  }, { scope: publicEvents, user });
}

function publishedRead(id, read) {
  return readParticipationSnapshot(id, read, { scope: publishedScope, project: eventSelect });
}

async function visibleUsernames(event, userIds, field, session) {
  if (!resultsArePublished(event)) return new Map();
  const people = await Participant.find({ event: event._id, user: { $in: userIds }, [`visibility.${field}`]: 'username' })
    .select('user').session(session).lean();
  return liveWritingUsernames(people.map(row => row.user), session);
}

export async function liveWritingUsernames(ids, session) {
  const users = await User.find({ _id: { $in: ids }, ...humanAccounts, role: { $ne: 'banned' } }).select('kullaniciAdi').session(session).lean();
  return new Map(users.map(user => [String(user._id), user.kullaniciAdi]));
}

const identity = username => username ? { username } : null;
export const resultDetails = (row, event) => {
  const insufficient = !event?.contestPolicy && row.rank != null && !(row.reviewCount >= minimumRankedReviewCount);
  const awardsApproved = !event?.organizationKind || (event.organizationKind === 'contest' &&
    event.awardApproval?.version === event.resultsPublication?.version);
  return { rank: insufficient || event?.organizationKind === 'meetup' ? null : row.rank ?? null, reviewCount: row.reviewCount, averageScore: row.averageScore ?? null,
    ...(row.scoreMax && { scoreMax:row.scoreMax }),
    group: row.group ?? null, limited: insufficient || !!row.limited, criterionAverages: row.criterionAverages ?? [],
    achievements: insufficient || !awardsApproved ? [] : row.achievements ?? [] };
};
const publishedVersion = event => event.reviewResultVersion
  ? { version: event.resultsPublication.version } : { version: null };
const eligibleTexts = event => event.reviewPoolAt ? pooledTexts : submittedTexts;
const ownTextFilter = (event, user) => ({ event: event._id, user, ...eligibleTexts(event) });
const correctionPending = event => event.reviewResultVersion > (event.resultsPublication?.version ?? 0);
const modernResult = event => ['meetup', 'contest'].includes(event.organizationKind);

function resultEvent(event, id) {
  return { id, name: event.name, eventNumber: event.eventNumber, organizationKind: event.organizationKind,
    seriesNumber: event.seriesNumber, sessionNumber: event.sessionNumber, beta: event.beta === true,
    startsAt: event.startsAt, timeZone: event.timeZone };
}

export async function readLiveWritingResults(id, user) {
  return publishedRead(id, async (event, session) => {
    if (modernResult(event) && correctionPending(event)) throw missing();
    const filter = { event: event._id };
    if (!await Participant.exists({ ...filter, user, status: 'confirmed', 'attendance.at': { $type: 'date' } }).session(session)) throw missing();
    const own = await LiveWritingText.findOne({ ...filter, user, ...eligibleTexts(event) }).select('anonymousCode').session(session).lean();
    if (!own) throw missing();
    const result = await Result.findOne({ ...filter, ...publishedVersion(event), submission: own._id }).select('-reviews').session(session).lean();
    if (!result) throw missing();
    const names = await visibleUsernames(event, [user], 'text', session);
    const author = identity(names.get(String(user)));
    const items = [{ ...resultDetails(result, event), code: own.anonymousCode, ...(author && { author }) }];
    return { publishedAt: event.resultsPublication.publishedAt, version: event.resultsPublication.version, items };
  });
}

export async function readOwnWritingArchive(id, user) {
  return publishedRead(id, (event, session) => ownedArchive(id, event, user, session));
}

async function ownedArchive(id, event, user, session, personal = false) {
  if (modernResult(event) && correctionPending(event)) throw missing();
  const text = await LiveWritingText.findOne(ownTextFilter(event, user))
    .select('submission.text submission.words anonymousCode showcase.mode').session(session).lean();
  if (!text) throw missing();
  const archive = await writingArchive(id, event, user, text, session, personal);
  if (!archive) throw missing();
  return archive;
}

async function writingArchive(id, event, user, text, session, personal = false) {
    const filter = { event: event._id, submission: text._id };
    const result = await Result.findOne({ ...filter, ...publishedVersion(event) }).session(session).lean();
    if (!result) return null;
    const reviews = await Review.find({ ...filter, $or: [recordedReviews, { 'lateFeedback.recordedAt': { $type: 'date' } }] })
      .select('assignment reviewer feedback feedbackParts scores status recordedAt hiddenAt lateFeedback lateHiddenAt invalidatedAt reports.kind').session(session).lean();
    const names = await visibleUsernames(event, reviews.map(review => review.reviewer), 'feedback', session);
    const authors = personal ? new Map() : await visibleUsernames(event, [user], 'text', session);
    const ownReviews = await Review.find({ event: event._id, reviewer: user })
      .select('submission status recordedAt extraReason feedback feedbackParts lateFeedback').session(session).lean();
    const member = await Participant.findOne({ event: event._id, user }).select('enteredWritingAt reviewTechnicalAt').session(session).lean();
    const exercise = personal ? publicExercise(event) : (await LiveWritingEvent.findById(event._id).select('exercise').session(session).lean())?.exercise;
    const accepted = new Set((result.reviews ?? []).map(String));
    const feedback = reviews.flatMap(review => {
        if (personal && review.invalidatedAt) return [];
        const scores = !personal && (!result.version || accepted.has(String(review._id))) ? reviewScores(review) : [];
        const status = reviewStatus(review);
        const text = review.hiddenAt || !review.recordedAt || (personal && status !== 'completed') ? '' : regularFeedback(review);
        const late = review.lateHiddenAt || (personal && (!review.lateFeedback?.recordedAt || !['expired', 'completed'].includes(status)))
          ? '' : lateFeedbackText(review);
        const reviewer = identity(names.get(String(review.reviewer)));
        const report = kind => personal ? { reported: review.reports?.some(row => row.kind === kind) ?? false } : { scores: kind === 'regular' ? scores : [] };
        return [
          ...((text.trim() || scores.length) ? [{ id: review.assignment, kind: 'regular', reviewer, text: text.trim() ? text : null, ...report('regular'),
            ...(text.trim() && review.feedbackParts && { feedbackParts: review.feedbackParts }) }] : []),
          ...(late.trim() ? [{ id: review.assignment, kind: 'late', reviewer, text: late, ...report('late'),
            ...(review.lateFeedback.parts && { feedbackParts: review.lateFeedback.parts }) }] : []),
        ];
    });
    const readers = modernResult(event)
      ? new Set(reviews.filter(row => row.recordedAt && reviewStatus(row) === 'completed' && String(row.reviewer) !== String(user))
        .map(row => String(row.reviewer))).size
      : (await Review.distinct('reviewer', { ...filter, reviewer: { $ne: user },
        $or: [{ readingAt: { $type: 'date' } }, recordedReviews, { 'lateFeedback.recordedAt': { $type: 'date' } }] }).session(session)).length;
    const details = resultDetails(result, event);
    const axes = details.criterionAverages.filter(({ score }) => Number.isFinite(score) && score >= 1 && score <= 5)
      .map(({ criterion, score }) => ({ criterion, score }));
    const max = Math.max(...axes.map(({ score }) => score));
    return { event: { ...resultEvent(event, id), exercise: exercise ?? null }, publishedAt: event.resultsPublication.publishedAt,
      version: event.resultsPublication.version, participation: progressDetails(member, text, ownReviews),
      submission: { code: text.anonymousCode, text: text.submission.text, author: identity(authors.get(String(user))), showcase: text.showcase?.mode ?? 'private' },
      ...(personal && { activity: {
        read: new Set(ownReviews.filter(row => row.recordedAt || row.lateFeedback?.recordedAt).map(row => String(row.submission))).size,
        feedbackGiven: ownReviews.reduce((count, row) => count + Number(!!(row.recordedAt && regularFeedback(row).trim())) +
          Number(!!(row.lateFeedback?.recordedAt && lateFeedbackText(row).trim())), 0),
        lateReceived: feedback.filter(row => row.kind === 'late').length,
      } }),
      result: details, feedback, development: { words: text.submission.words ?? countLiveWords(text.submission.text), readers,
        feedbackCount: feedback.filter(row => row.text).length, scored: !!scoreRules(event), insufficient: details.limited,
        radar: { min: 1, max: 5, axes }, relativeStrengths: details.limited || axes.length !== 4 || axes.every(({ score }) => score === max) ? [] :
          axes.filter(({ score }) => score === max).map(({ criterion }) => criterion) } };
}

export function readOwnPersonalResult(id, user) {
  return readParticipationSnapshot(id, async (event, session, now) => {
    const member = await Participant.findOne({ event: event._id, user }).select('status attendance visibility leaderboardConsent').session(session).lean();
    if (!member) throw missing();
    const text = await LiveWritingText.findOne({ event: event._id, user })
      .select('submission.text submission.words anonymousCode withdrawnAt invalidAt reviewGroup recovery.kind').session(session).lean();
    const eligible = text?.submission?.text && !text.withdrawnAt && (!event.reviewPoolAt || text.reviewGroup >= 1);
    const identity = { event: { ...resultEvent(event, id), ...(event.resultThemeId && { resultThemeId: event.resultThemeId }) },
      participated: !!member.attendance?.at,
      hasSubmission: !!eligible, hasRecovery: !!text?.recovery?.length };
    if (event.status === 'cancelled') return { ...identity, state: 'cancelled' };
    if (event.closedWithoutResults) return { ...identity, state:'without_results', reason:event.closedWithoutResults.reason };
    if (event.organizationKind === 'contest' && (member.status === 'withdrawn' || text?.withdrawnAt)) {
      return { ...identity, state: 'withdrawn' };
    }
    if ((event.finalizedAt || resultsArePublished(event)) && !eligible) {
      const recovery = text?.recovery ?? [];
      const submissionIssue = recovery.some(row => ['late_submission', 'after_deadline'].includes(row.kind)) ? 'unverified' :
        text?.invalidAt || recovery.some(row => row.kind === 'invalid') ? 'invalid' : undefined;
      return { ...identity, state: 'no_submission', ...(event.organizationKind === 'contest' && submissionIssue && { submissionIssue }) };
    }
    if (resultsArePublished(event) && !correctionPending(event) && member.status === 'confirmed' && member.attendance?.at && eligible) {
      const archive = await writingArchive(id, event, user, text, session, true);
      if (!archive) return { ...identity, state: 'no_submission' };
      const { version, publishedAt, feedback, activity, development, result, submission } = archive;
      return { ...identity, state: 'ready', version, publishedAt, updated: version > 1,
        exercise: archive.event.exercise, text: submission.text, feedback, activity, development,
        evaluation: { reviewCount: result.reviewCount, averageScore: result.averageScore, ...(result.scoreMax && { scoreMax:result.scoreMax }) },
        ...(event.organizationKind === 'contest' && { competition: await ownCompetition(event, member, result, user, session) }) };
    }
    const state = event.reviewsFinalizedAt ? 'awaiting_approval' : event.status === 'review_paused' || canReview(event,now) ? 'reviewing' : 'preparing';
    return { ...identity, state };
  }, { scope: { ...publicEvents, organizationKind: { $in: ['meetup', 'contest'] } }, project: '-history' });
}

async function ownCompetition(event, member, result, user, session) {
  const version = event.resultsPublication.version;
  const extras = liveWritingResultExtrasEnabled();
  const awardsEnabled = canAward(event);
  const awardsApproved = awardsEnabled && event.awardApproval?.version === version;
  const awards = awardsApproved ? await readPublishedAchievements(event, user, session) : null;
  return {
    placement: result.rank == null ? null : await competitionPlacement(event, result, session),
    awardState: awardsApproved ? 'approved' : awardsEnabled && extras ? 'pending' : 'unavailable',
    awards: awards?.items.filter(row => row.valid) ?? [],
    awardsChanged: awards?.items.some(row => !row.valid) ?? false,
    ...(awards && extras && { identityLinkNotice: awards.identityLinkNotice, maxPinned: awards.maxPinned }),
    publicPublished: extras && event.leaderboardPublication?.version === version && !!event.leaderboardPublication.publishedAt,
    publicationAllowed: readLeaderboardConsent(member, event).allowed,
    anonymous: readVisibility(member).text === 'anonymous',
  };
}

async function competitionScope(event, session) {
  const sessionNumber = event.sessionNumber ?? 1;
  const hasSessions = sessionNumber > 1 || await LiveWritingEvent.exists({ parentEvent: event._id,
    ...publicEvents, deletedAt: null, status: { $nin: ['draft', 'cancelled'] } }).session(session);
  return { showGroup: event.reviewGroupCount > 1, ...(event.contestPolicy && { overall:true }), ...(hasSessions && { sessionNumber }) };
}

async function competitionPlacement(event, result, session) {
  const count = await Result.countDocuments({ event: event._id, ...publishedVersion(event),
    group: result.group, rank: result.rank, ...(!event.contestPolicy && { reviewCount: { $gte:minimumRankedReviewCount } }) }).limit(2).session(session);
  return { group: result.group, place: result.rank, ...await competitionScope(event, session), ...(count > 1 && { tied: true }) };
}

export function copyOwnWritingToNote(id, user) {
  return mutateEvent(id, async (event, session) => {
    if (modernResult(event) && correctionPending(event)) throw missing();
    const text = await LiveWritingText.findOne({ event: event._id, user, ...eligibleTexts(event) })
      .select('submission.text').session(session).lean();
    if (!text || !await Result.exists({ event: event._id, submission: text._id, ...publishedVersion(event) }).session(session)) throw missing();
    return writeWorkshopOriginalNote(event, text, user, session);
  }, { user, scope: publishedScope });
}

export async function writeWorkshopOriginalNote(event, text, user, session) {
  const existing = await Note.findOne({ user, 'liveWritingSource.submission': text._id }).select('_id').session(session).lean();
  if (existing) return { noteId: String(existing._id), created: false };
  const [note] = await Note.create([{ user, title: event.name, content: text.submission.text,
    liveWritingSource: { event: event._id, submission: text._id } }], { session });
  return { noteId: String(note._id), created: true };
}

export async function listOwnWritingArchive(user, page, organization) {
  const limit = 25;
  const eventFields = { organizationKind: 1, seriesNumber: 1, sessionNumber: 1, startsAt: 1, timeZone: 1, beta: 1 };
  const rows = await LiveWritingText.aggregate([
    { $match: { user: new mongoose.Types.ObjectId(user), ...submittedTexts } },
    { $lookup: { from: LiveWritingEvent.collection.name, localField: 'event', foreignField: '_id', as: 'event',
      pipeline: [{ $match: { ...publishedScope, deletedAt: null, ...(!contestTournamentEnabled() && { contestPolicy:{ $ne:true } }),
        ...(organization && { organizationKind: organization === 'all' ? { $in: ['meetup', 'contest'] } : organization }) } },
        { $project: { name: 1, eventNumber: 1, reviewPoolAt: 1, publishedAt: '$resultsPublication.publishedAt',
          ...(organization && eventFields) } }] } },
    { $unwind: '$event' }, { $sort: { 'event.publishedAt': -1, 'event._id': 1 } },
    { $match: { $or: [{ 'event.reviewPoolAt': null }, pooledTexts] } },
    { $skip: (page - 1) * limit }, { $limit: limit + 1 },
    { $project: { _id: 0, id: { $toString: '$event._id' }, name: '$event.name', eventNumber: '$event.eventNumber', publishedAt: '$event.publishedAt',
      ...(organization && Object.fromEntries(Object.keys(eventFields).map(field => [field, `$event.${field}`]))) } },
  ]);
  return { items: rows.slice(0, limit), nextPage: rows.length > limit ? page + 1 : null };
}

export async function changeOwnShowcase(id, user, body) {
  const mode = body?.mode;
  if (!liveWritingShowcaseModes.includes(mode) || Object.keys(body).length !== 1) throw fail(400, 'Seçki tercihi geçersiz.');
  return mutateEvent(id, async (event, session, now) => {
    if (event.organizationKind && mode !== 'private') throw fail(409, 'Bu etkinlikte metin yayımı yönetici onayı gerektirir.');
    const filter = { event: event._id, user, ...eligibleTexts(event) };
    const text = await LiveWritingText.findOne(filter).select('showcase').session(session).lean();
    if (!text || !await Result.exists({ event: event._id, submission: text._id, ...publishedVersion(event) }).session(session)) throw missing();
    if ((text.showcase?.mode ?? 'private') === mode) return { mode };
    await LiveWritingText.updateOne(filter, { $set: { showcase: {
      mode, changedAt: now, ...(mode !== 'private' && { code: text.showcase?.code ?? randomUUID() }),
    } } }, { session, runValidators: true });
    return { mode };
  }, { scope: publishedScope, user });
}

export async function readLiveWritingShowcase(id, page) {
  const limit = 10;
  return publishedRead(id, async (event, session) => {
    if (event.organizationKind) throw missing();
    const rows = await LiveWritingText.find({ event: event._id, ...eligibleTexts(event), 'showcase.mode': { $in: ['anonymous', 'username'] },
      'showcase.code': { $type: 'string' }, 'showcase.changedAt': { $type: 'date' } }).select('submission.text showcase user')
      .sort('showcase.code').skip((page - 1) * limit).limit(limit + 1).session(session).lean();
    const names = await liveWritingUsernames(rows.filter(row => row.showcase.mode === 'username').map(row => row.user), session);
    const items = rows.slice(0, limit).map(row => ({ code: row.showcase.code, text: row.submission.text, author: identity(names.get(String(row.user))) }));
    return { items, nextPage: rows.length > limit ? page + 1 : null };
  });
}

const shareDefaults = Object.freeze({ username: false, event: true, beta: true, date: true, words: true, readers: true,
  feedbackCount: true, score: false, radar: false, award: false, rank: false, excerpt: false });

export async function readOwnWritingSharePreview(id, user, body) {
  const selection = body?.selection ?? {};
  const png = body?.purpose === 'png';
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['selection', 'excerpt', 'version', 'purpose'].includes(key)) ||
      (body.purpose !== undefined && (!png || body.version === undefined)) ||
      (body.version !== undefined && (!Number.isSafeInteger(body.version) || body.version < 1)) ||
      !selection || typeof selection !== 'object' || Array.isArray(selection) ||
      Object.entries(selection).some(([key, value]) => (!Object.hasOwn(shareDefaults, key) && key !== 'criterionAwards') || typeof value !== 'boolean')) {
    throw fail(400, 'Paylaşım alanları geçersiz.');
  }
  return publishedRead(id, async (source, session) => {
    const contest = source.organizationKind === 'contest';
    const modern = modernResult(source);
    if (modern) {
      if (!await Participant.exists({ event: source._id, user, status: 'confirmed', 'attendance.at': { $type: 'date' } }).session(session)) throw missing();
    }
    const selected = { ...shareDefaults, ...(contest && { criterionAwards: false }), ...selection };
    const { event, version, submission, result, development } = await ownedArchive(id, source, user, session, modern);
    if (body.version !== undefined && body.version !== version) throw fail(409, 'Sonuç sürümü değişti. Güncel sonucu açıp yeniden deneyin.');
    if (selected.excerpt && (typeof body.excerpt !== 'string' || !body.excerpt.trim() || [...body.excerpt].length > 180 ||
        !submission.text.includes(body.excerpt))) throw fail(400, 'Kendi metninizden en fazla 180 karakterlik açık bir alıntı seçin.');
    if (!selected.excerpt && body.excerpt !== undefined) throw fail(400, 'Alıntı paylaşımı seçili olmalıdır.');
    const account = selected.username ? await User.findOne({ _id: user, ...humanAccounts, role: { $ne: 'banned' } })
      .select('kullaniciAdi').session(session).lean() : null;
    const awardDetails = (selected.award || selected.criterionAwards) && event.organizationKind !== 'meetup'
      ? await readPublishedAchievements(source, user, session) : null;
    const awards = awardDetails?.items.filter(row => row.valid && (png || row.preferences.showAward)) ?? [];
    const rank = selected.rank && result.rank != null && (contest ? await competitionPlacement(source, result, session) :
      { group: result.group, place: result.rank });
    const awardContext = contest && awards.length && !rank && await competitionScope(source, session);
    return { version, selection: selected, fields: {
      ...(account && { username: account.kullaniciAdi }),
      ...(selected.event && { event: { name: event.name, number: event.seriesNumber ?? event.eventNumber,
        kind: event.organizationKind, sessionNumber: event.sessionNumber, ...(selected.beta && { beta: event.beta }) } }),
      ...(!selected.event && selection.beta === true && event.beta && { beta: true }),
      ...(selected.date && { date: event.startsAt, timeZone: event.timeZone }),
      ...(selected.words && development.words != null && { words: development.words }),
      ...(selected.readers && { readers: development.readers }),
      ...(selected.feedbackCount && { feedbackCount: development.feedbackCount }),
      ...(selected.score && (!modern || development.scored) && result.averageScore != null && { score:result.averageScore, ...(result.scoreMax && { scoreMax:result.scoreMax }) }),
      ...(selected.radar && (modern ? development.scored && development.radar.axes.length === 4 : development.radar.axes.length > 0) && { radar: development.radar }),
      ...(rank && { rank }),
      ...(selected.award && { awards: awards.filter(row => row.trophy).map(({ title, trophy }) => ({ title, trophy })) }),
      ...(selected.criterionAwards && contest && { criterionAwards: awards.filter(row => row.criterion)
        .map(({ title, criterion }) => ({ title, criterion })) }),
      ...(awardContext && { awardContext: { ...awardContext, group: result.group } }),
      ...(selected.excerpt && { excerpt: body.excerpt }),
    } };
  });
}
