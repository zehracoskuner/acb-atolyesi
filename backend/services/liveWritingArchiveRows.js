import mongoose from 'mongoose';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import LiveWritingText from '../models/LiveWritingText.js';
import LiveWritingAchievement from '../models/LiveWritingAchievement.js';
import User from '../models/User.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review, LiveWritingResult as Result, LiveWritingResultVersion as Version,
  LiveWritingReviewSignal as Signal } from '../models/LiveWritingReview.js';
import { LiveWritingArchiveAccess as Access, LiveWritingModerationCase as Case } from '../models/LiveWritingAdministration.js';
import { achievementDisplay, criterionTitles } from '../config/liveWritingAchievements.js';
import { minimumRankedReviewCount } from '../config/liveWritingEvents.js';
import { eventFilter, fail, missing, validId } from './liveWritingParticipation.js';
import { liveSetting } from './liveWritingTimeline.js';
import { readLeaderboardConsent, readVisibility } from './liveWritingVisibility.js';
import { requireArchiveScope, requireLiveWritingRole } from './liveWritingStaffAccess.js';
import { lateFeedbackText, regularFeedback, reviewStatus, scoreRules } from './liveWritingReviews.js';

export const archiveFiles = {
  participants: ['02_Katilimcilar.csv', ['id','userId','username','requestedAt','order','status','confirmed','waitlisted','attendance','enteredWritingAt','delivery','reviewProgress','group','assigned','reviewed','textVisibility','feedbackVisibility','leaderboardConsent','showAward','shareText']],
  texts: ['03_Metinler.json'],
  reviews: ['04_Degerlendirmeler.csv', ['id','group','reviewerId','reviewerUsername','submissionId','code','authorId','authorUsername','exercise_fit','originality','style','reader_impact','total','recordedAt','extra','status','valid','invalidReason','feedbackRef']],
  feedback: ['05_Geri_Bildirimler.json'],
  results: ['06_Grup_Sonuclari.csv', ['group','userId','username','code','reviewCount','exercise_fit','originality','style','reader_impact','averageScore','rank','tied','rankEligible','version','leaderboardConsent']],
  awards: ['07_Kupalar_ve_Basarilar.csv', ['userId','username','eventNumber','group','trophyLabel','criterion','title','earnedAt','valid','showAward','shareText','pinned','version']],
  moderation: ['08_Moderasyon_Kayitlari.json'],
  administration: ['09_Yonetici_Islemleri.json'],
  technical: ['10_Teknik_Olaylar.json'],
};
const reviewFilters = ['reviewStatus','minScore','maxScore','feedback','late','invalid','moderation'];
export const archiveFilterOptions = {
  user: 'id', group: 'number', delivery: ['submitted','technical','missing'],
  reviewStatus: ['pending','reading','draft','completed','expired','cancelled','reassign'],
  minScore: 'number', maxScore: 'number', feedback: ['yes','no'], late: ['yes','no'], invalid: ['yes','no'],
  moderation: ['reported','hidden','invalidated','none'], rank: 'number', consent: ['yes','no'], technical: ['yes','no'],
};
export function archiveFilters(input = {}) {
  if (!input || Array.isArray(input) || typeof input !== 'object') throw fail(400, 'Geçersiz arşiv filtresi.');
  const filters = {};
  for (const [key, value] of Object.entries(input)) {
    const type = Object.hasOwn(archiveFilterOptions, key) && archiveFilterOptions[key];
    if (type && (value === '' || value == null)) continue;
    if (type === 'id' && validId(value)) filters[key] = value.toLowerCase();
    else if (type === 'number' && ['number','string'].includes(typeof value) &&
        /^\d{1,4}$/.test(String(value)) && (Number(value) > 0 || key.endsWith('Score'))) filters[key] = Number(value);
    else if (Array.isArray(type) && type.includes(value)) filters[key] = value;
    else throw fail(400, 'Geçersiz arşiv filtresi.');
  }
  if (filters.minScore > filters.maxScore) throw fail(400, 'Puan aralığını kontrol edin.');
  return filters;
}

const id = value => value == null ? null : String(value);
const matchesFlag = (flag, value) => !flag || (flag === 'yes') === Boolean(value);
const scoreFields = scores => Object.fromEntries((scores ?? []).map(row => [row.criterion, row.score]));
const withIdentity = ({ id, username }) => ({ userId: id, username });
const validSubmission = text => Boolean(text && !text.withdrawnAt && !text.invalidAt);
const delivery = text => !text ? 'missing' : text.submission.kind === 'technical' ? 'technical' : 'submitted';
const each = async (model, filter, fields, session, callback, { limit = 40000, signal } = {}) => {
  const cursor = model.find(filter).select(fields).sort('_id').session(session).maxTimeMS(20000).lean().cursor({ batchSize: 100 });
  let count = 0;
  try {
    for await (const row of cursor) {
      signal?.throwIfAborted();
      if (++count > limit) throw fail(413, 'Bu arşiv kayıt sınırını aşıyor.');
      await callback(row);
    }
  } finally { await cursor.close(); }
};
async function list(model, filter, fields, session, signal) {
  const rows = [];
  await each(model, filter, fields, session, row => rows.push(row), { signal });
  return rows;
}
export function archiveSnapshot(eventId, admin, filters, read) {
  return mongoose.connection.transaction(async session => {
    await requireLiveWritingRole(admin, 'admin', session);
    const event = await LiveWritingEvent.findOne(eventFilter(eventId)).session(session).lean();
    if (!event) throw missing();
    await requireArchiveScope(event, admin, session, filters.group);
    return read(event, session);
  }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}

const submissionFields = 'user anonymousCode reviewGroup invalidAt withdrawnAt submission.submittedAt submission.kind submission.words';
const reviewFields = 'assignment submission reviewer group status recordedAt scores extraReason lateFeedback.recordedAt hiddenAt lateHiddenAt invalidatedAt reports moderation feedbackPresent';
const awardFields = 'user submission group kind earnedAt valid showAward shareText pinned version';

export async function archiveRows(event, session, filters, admin, signal) {
  const base = { event: event._id };
  const version = event.reviewResultVersion ?? event.resultsPublication?.version ?? null;
  const versionRow = version && await Version.findOne({ ...base, version }).select('minReviews rulesVersion').session(session).lean();
  const minimum = Math.max(minimumRankedReviewCount, versionRow?.minReviews ?? liveSetting(event, 'minRankingReviews'));
  const participants = await list(Participant, base, 'user firstRequestedAt firstQueueOrder status confirmedAt attendance enteredWritingAt reviewTechnicalAt visibility leaderboardConsent', session, signal);
  const texts = await list(LiveWritingText, { ...base, 'submission.text': { $type: 'string' } }, submissionFields, session, signal);
  const recoveryLate = Object.keys(filters).length ? null : await LiveWritingText.countDocuments({
    ...base, 'recovery.kind': 'late_submission',
  }).session(session);
  const found = await Review.aggregate([{ $match: base }, { $sort: { _id: 1 } }, { $limit: 40001 },
    { $project: { ...Object.fromEntries(reviewFields.split(' ').map(field => [field, 1])),
      feedbackPresent: { $and: [{ $ne: [{ $ifNull: ['$recordedAt', null] }, null] },
        { $or: ['$feedback', '$feedbackParts.liked', '$feedbackParts.improve'].map(field => ({ $ne: [{ $ifNull: [field, ''] }, ''] })) }] } } }])
    .session(session).option({ maxTimeMS: 20000 });
  if (found.length > 40000) throw fail(413, 'Bu arşiv kayıt sınırını aşıyor.');
  const results = version ? await list(Result, { ...base, version: event.reviewResultVersion == null ? null : version },
    'submission reviewCount averageScore rank criterionAverages group version limited', session, signal) : [];
  const awards = version ? await list(LiveWritingAchievement, base, awardFields, session, signal) : [];
  const cases = await list(Case, base, 'review kind status history', session, signal);
  const signals = await list(Signal, base, 'actor kind at count', session, signal);
  const accounts = new Map();
  const people = [...new Set([admin, ...participants.map(row => row.user), ...texts.map(row => row.user), ...found.map(row => row.reviewer),
    ...event.history.flatMap(row => [row.by, row.subject]), ...signals.map(row => row.actor), ...cases.flatMap(row => row.history.map(entry => entry.by)),
    ...found.flatMap(row => (row.moderation ?? []).map(entry => entry.by))].filter(Boolean).map(id))];
  for (let offset = 0; offset < people.length; offset += 500) {
    const users = await User.find({ _id: { $in: people.slice(offset, offset + 500) } }).select('kullaniciAdi').session(session).lean();
    users.forEach(row => accounts.set(id(row._id), row.kullaniciAdi));
  }
  const identity = user => ({ id: id(user), username: accounts.get(id(user)) ?? null });
  const members = new Map(participants.map(row => [id(row.user), row]));
  const byId = new Map(texts.map(row => [id(row._id), row]));
  const byUser = new Map(texts.map(row => [id(row.user), row]));
  const byResult = new Map(results.map(row => [id(row.submission), row]));
  const byReviewer = Map.groupBy(found, row => id(row.reviewer));
  const bySubmission = Map.groupBy(found, row => id(row.submission));
  const groupCounts = Map.groupBy(texts.filter(validSubmission).filter(row => row.reviewGroup != null), row => row.reviewGroup);
  const rankCounts = Map.groupBy(results.filter(row => row.reviewCount >= minimum && row.rank != null), row => `${row.group}:${row.rank}`);
  const limited = row => row && (row.limited || row.reviewCount < minimum);
  const technical = (text, person) => text?.submission.kind === 'technical' || !!person?.reviewTechnicalAt;
  const participantGroup = user => byUser.get(id(user))?.reviewGroup ?? byReviewer.get(id(user))?.[0]?.group;
  const scoring = scoreRules(event);
  function validReview(row) {
    const source = byId.get(id(row.submission));
    if (reviewStatus(row) !== 'completed' || !row.recordedAt || row.invalidatedAt || !validSubmission(source) || id(row.reviewer) === id(source.user)) return false;
    if (!scoring) return !row.scores?.length;
    const scores = scoreFields(row.scores);
    return row.scores?.length === scoring.criteria.length && scoring.criteria.every(({ id: criterion }) =>
      Number.isInteger(scores[criterion]) && scores[criterion] >= scoring.minScore && scores[criterion] <= scoring.maxScore);
  }
  const total = row => row.recordedAt && row.scores?.length ? row.scores.reduce((sum, score) => sum + score.score, 0) : null;
  const passesReview = row => (!filters.reviewStatus || filters.reviewStatus === reviewStatus(row)) &&
    (filters.minScore == null || (total(row) != null && total(row) >= filters.minScore)) &&
    (filters.maxScore == null || (total(row) != null && total(row) <= filters.maxScore)) &&
    matchesFlag(filters.feedback, row.feedbackPresent || row.lateFeedback?.recordedAt) &&
    matchesFlag(filters.late, row.lateFeedback?.recordedAt) && matchesFlag(filters.invalid, row.invalidatedAt) &&
    (!filters.moderation || ({ reported: row.reports?.length, hidden: row.hiddenAt || row.lateHiddenAt, invalidated: row.invalidatedAt,
      none: !row.reports?.length && !row.moderation?.length })[filters.moderation]);
  const reviewSelected = reviewFilters.some(name => filters[name] != null);
  const textSpecific = ['delivery','consent','rank','technical'].some(name => filters[name] != null);
  function passesSubject(user, text, group) {
    const person = members.get(id(user));
    const result = byResult.get(id(text?._id));
    return (!filters.group || filters.group === group) &&
      (!filters.delivery || filters.delivery === delivery(text)) &&
      (!filters.rank || (result && !limited(result) && filters.rank === result.rank)) &&
      matchesFlag(filters.consent, readLeaderboardConsent(person).allowed) && matchesFlag(filters.technical, technical(text, person));
  }
  const selectedReviews = found.filter(row => {
    const text = byId.get(id(row.submission));
    return passesReview(row) && (!filters.group || filters.group === (text?.reviewGroup ?? row.group)) &&
      (!filters.user || [id(text?.user), id(row.reviewer)].includes(filters.user)) &&
      (!textSpecific || passesSubject(text?.user, text, text?.reviewGroup ?? row.group));
  });
  const selectedReviewIds = new Set(selectedReviews.map(row => id(row._id)));
  const selectedTexts = texts.filter(row => passesSubject(row.user, row, row.reviewGroup) &&
    (!filters.user || filters.user === id(row.user) || (bySubmission.get(id(row._id)) ?? []).some(review => id(review.reviewer) === filters.user && selectedReviewIds.has(id(review._id)))) &&
    (!reviewSelected || (bySubmission.get(id(row._id)) ?? []).some(review => selectedReviewIds.has(id(review._id)))));
  const selectedTextIds = new Set(selectedTexts.map(row => id(row._id)));
  const adminEventScope = !Object.keys(filters).length;
  const scopedPeople = participants.filter(row => {
    const uid = id(row.user);
    const text = byUser.get(uid);
    return (!filters.user || uid === filters.user) && passesSubject(row.user, text, participantGroup(row.user)) &&
      (!reviewSelected || [...(byReviewer.get(uid) ?? []), ...(bySubmission.get(id(text?._id)) ?? [])].some(review => selectedReviewIds.has(id(review._id))));
  });
  const awardRow = row => {
    const result = byResult.get(id(row.submission));
    const display = Object.hasOwn(criterionTitles, row.kind) || /^rank_[1-3]$/.test(row.kind) ? achievementDisplay(event, row.kind, row.group) : {};
    return { ...withIdentity(identity(row.user)), submissionId: id(row.submission), eventNumber: event.eventNumber, group: row.group,
      title: display.title, trophyLabel: display.trophyLabel, criterion: display.criterion, earnedAt: row.earnedAt,
      valid: row.valid && row.version === version && result?.rank != null && !limited(result), showAward: row.showAward,
      shareText: row.shareText, pinned: row.pinned, version: row.version };
  };
  const resultRow = row => {
    const text = byId.get(id(row.submission));
    const rank = limited(row) ? null : row.rank ?? null;
    return { ...withIdentity(identity(text?.user)), code: text?.anonymousCode, group: row.group, reviewCount: row.reviewCount,
      ...scoreFields(row.criterionAverages), averageScore: row.averageScore, rank,
      tied: rank != null && (rankCounts.get(`${row.group}:${rank}`)?.length ?? 0) > 1,
      rankEligible: rank != null, version: row.version, leaderboardConsent: readLeaderboardConsent(members.get(id(text?.user))).allowed };
  };
  const mappedAwardRows = awards.map(awardRow);
  const files = {
    participants: scopedPeople.map(row => {
      const text = byUser.get(id(row.user));
      const reviews = byReviewer.get(id(row.user)) ?? [];
      const required = reviews.filter(review => !review.extraReason && !['cancelled','reassign'].includes(review.status));
      const visibility = readVisibility(row);
      return { id: id(row._id), ...withIdentity(identity(row.user)), requestedAt: row.firstRequestedAt, order: row.firstQueueOrder,
        status: row.status, confirmed: !!row.confirmedAt || row.status === 'confirmed', waitlisted: row.status === 'waitlisted',
        attendance: row.attendance?.kind, enteredWritingAt: row.enteredWritingAt, delivery: delivery(text),
        reviewProgress: required.length ? (required.every(review => review.recordedAt) ? 'completed' : 'incomplete') : null,
        group: participantGroup(row.user), assigned: reviews.length, reviewed: reviews.filter(review => review.recordedAt).length,
        textVisibility: visibility.text, feedbackVisibility: visibility.feedback, leaderboardConsent: readLeaderboardConsent(row).allowed,
        showAward: mappedAwardRows.some(award => award.userId === id(row.user) && award.showAward),
        shareText: mappedAwardRows.some(award => award.userId === id(row.user) && award.shareText) };
    }),
    texts: selectedTexts.map(row => ({ id: id(row._id), ...withIdentity(identity(row.user)), code: row.anonymousCode, group: row.reviewGroup,
      exercise: event.exercise?.title, words: row.submission.words, submittedAt: row.submission.submittedAt, kind: row.submission.kind,
      technical: row.submission.kind === 'technical', rankEligible: (byResult.get(id(row._id))?.rank ?? null) !== null && !limited(byResult.get(id(row._id))),
      invalidReason: row.withdrawnAt ? 'withdrawn' : row.invalidAt ? 'invalidated' : null, version })),
    reviews: selectedReviews.map(row => {
      const text = byId.get(id(row.submission));
      const reviewer = identity(row.reviewer), author = identity(text?.user);
      return { id: id(row._id), assignment: row.assignment, group: row.group ?? text?.reviewGroup, reviewerId: reviewer.id,
        reviewerUsername: reviewer.username, submissionId: id(row.submission), code: text?.anonymousCode, authorId: author.id,
        authorUsername: author.username, ...(row.recordedAt && scoreFields(row.scores)), total: total(row), recordedAt: row.recordedAt,
        extra: !!row.extraReason, status: reviewStatus(row), valid: row.recordedAt ? validReview(row) : null,
        invalidReason: row.moderation?.findLast(entry => entry.action === 'invalidate')?.reason,
        feedbackRef: row.feedbackPresent ? `${row._id}:regular` : null };
    }),
    feedback: selectedReviews.flatMap(row => ['regular','late'].filter(kind => kind === 'late' ? !!row.lateFeedback?.recordedAt : row.feedbackPresent)
      .map(kind => {
        const text = byId.get(id(row.submission));
        const late = kind === 'late';
        const decision = row.moderation?.findLast(entry => entry.action === (late ? 'hide_late' : 'hide'));
        return { id: `${row._id}:${kind}`, reviewId: id(row._id), submissionId: id(row.submission), code: text?.anonymousCode,
          sender: identity(row.reviewer), recipient: identity(text?.user), recordedAt: late ? row.lateFeedback.recordedAt : row.recordedAt,
          visibility: readVisibility(members.get(id(row.reviewer))).feedback, late, hidden: !!(late ? row.lateHiddenAt : row.hiddenAt),
          invalid: !late && !!row.invalidatedAt, decision: decision && { action: decision.action, at: decision.at, reason: decision.reason } };
      })),
    results: results.filter(row => selectedTextIds.has(id(row.submission))).map(resultRow)
      .sort((left, right) => (left.group ?? 0) - (right.group ?? 0) ||
        (left.rank ?? Infinity) - (right.rank ?? Infinity) || (left.code ?? '').localeCompare(right.code ?? '')),
    awards: mappedAwardRows.filter(row => selectedTextIds.has(row.submissionId)),
    moderation: [...selectedReviews.filter(row => row.reports?.length || row.moderation?.length).map(row => ({
      reviewId: id(row._id), reports: row.reports?.map(({ kind, reason, at }) => ({ kind, reason, at })),
      decisions: row.moderation?.map(({ action, by, at, reason }) => ({ action, by: identity(by), at, reason })),
    })), ...cases.filter(row => selectedReviewIds.has(id(row.review))).map(row => ({
      caseId: id(row._id), reviewId: id(row.review), kind: row.kind, status: row.status,
      history: row.history.map(({ action, by, at, reason, version }) => ({ action, by: identity(by), at, reason, version })),
    }))],
    administration: adminEventScope ? event.history.map(({ action, by, subject, at, from, to, reason, minutes, permissions }) => ({
      action, by: identity(by), subject: subject ? identity(subject) : undefined, at, from, to, reason, minutes, permissions,
    })) : [],
    technical: [...selectedTexts.filter(row => delivery(row) === 'technical').map(row => ({
      kind: 'technical_submission', user: identity(row.user), submissionId: id(row._id), at: row.submission.submittedAt,
    })), ...scopedPeople.filter(row => row.reviewTechnicalAt).map(row => ({
      kind: 'review_technical', user: identity(row.user), at: row.reviewTechnicalAt, submissionId: id(byUser.get(id(row.user))?._id),
    })), ...signals.filter(row => adminEventScope || scopedPeople.some(member => id(member.user) === id(row.actor))).map(row => ({
      kind: row.kind, user: identity(row.actor), at: row.at, count: row.count,
    }))],
  };
  if (adminEventScope) files.technical.push(...files.administration.filter(row => /^(?:(?:reviews_)?(?:pause|resume|extend)|moderator_technical)$/.test(row.action)));
  const criterionDistribution = {};
  for (const row of selectedReviews.filter(validReview)) for (const { criterion, score } of row.scores ?? []) {
    criterionDistribution[criterion] ??= {};
    criterionDistribution[criterion][score] = (criterionDistribution[criterion][score] ?? 0) + 1;
  }
  const summary = {
    name: event.name, eventNumber: event.eventNumber, status: event.status, type: event.type, start: event.startsAt,
    actualStart: event.writingStartedAt, writingMinutes: liveSetting(event, 'writingMinutes'), reviewMinutes: liveSetting(event, 'reviewMinutes'),
    writingExtension: event.extendedMinutes ?? 0, reviewExtension: event.reviewExtendedMinutes ?? 0,
    pauses: event.history.filter(row => /^(?:reviews_)?pause$/.test(row.action)).length,
    exercise: { title: event.exercise?.title, prompt: event.exercise?.prompt, constraints: event.exercise?.constraints },
    version, publishedVersion: event.resultsPublication?.version ?? null, preliminary: !version || version !== event.resultsPublication?.version,
    capacity: event.settings?.totalCapacity, applications: files.participants.length, confirmed: files.participants.filter(row => row.confirmed).length,
    waitlisted: files.participants.filter(row => row.waitlisted).length, attendance: files.participants.filter(row => row.attendance).length,
    writing: files.participants.filter(row => row.enteredWritingAt).length, validTexts: selectedTexts.filter(validSubmission).length,
    lateTexts: selectedTexts.filter(row => row.submission.kind === 'technical').length, recoveryLate,
    reviewCompletedPeople: files.participants.filter(row => row.reviewProgress === 'completed').length,
    incompletePeople: files.participants.filter(row => row.confirmed && (row.delivery === 'missing' || row.reviewProgress === 'incomplete')).length,
    assignments: selectedReviews.length, complete: selectedReviews.filter(row => row.recordedAt).length,
    missing: selectedReviews.filter(row => !row.recordedAt && !['cancelled','reassign'].includes(row.status)).length,
    extra: selectedReviews.filter(row => row.extraReason).length, late: selectedReviews.filter(row => row.lateFeedback?.recordedAt).length,
    invalid: selectedReviews.filter(row => row.invalidatedAt).length, insufficient: version && scoring ? files.results.filter(row => row.reviewCount < minimum).length : null,
    reports: selectedReviews.reduce((sum, row) => sum + (row.reports?.length ?? 0), 0), hidden: files.feedback.filter(row => row.hidden).length,
    corrections: version ? await Version.countDocuments({ ...base, version: { $gt: 1, $lte: version } }).session(session) : 0,
    groupSizes: [...groupCounts].filter(([group]) => !filters.group || filters.group === group).map(([group, rows]) => ({ group, size: rows.length })),
    criterionDistribution, minimum,
  };
  return { files, summary, identity };
}

export async function archiveContent(event, session, category, rows, receive, signal) {
  const model = category === 'texts' ? LiveWritingText : Review;
  const fields = category === 'texts' ? 'submission.text' : 'feedback feedbackParts lateFeedback.text lateFeedback.parts';
  const ids = new Map();
  for (const row of rows) {
    const key = row.reviewId ?? row.id;
    if (!ids.has(key)) ids.set(key, []);
    ids.get(key).push(row);
  }
  const keys = [...ids.keys()];
  for (let index = 0; index < keys.length; index += 500) {
    await each(model, { event: event._id, _id: { $in: keys.slice(index, index + 500) } }, fields, session, source => {
      for (const row of ids.get(id(source._id))) {
        const parts = row.late ? source.lateFeedback?.parts : source.feedbackParts;
        receive({ ...row, text: category === 'texts' ? source.submission?.text :
          row.late ? lateFeedbackText(source) : regularFeedback(source), ...(parts && { feedbackParts: parts }) });
      }
    }, { signal });
  }
}

export async function readArchivePage(eventId, admin, { category, page, filters, submission, participant }) {
  if (!Object.hasOwn(archiveFiles, category) && !['summary','history','detail','person'].includes(category)) throw fail(400, 'Geçersiz arşiv kategorisi.');
  if ((category === 'detail' && !validId(submission)) || (category === 'person' && !validId(participant))) throw missing();
  const groupFilter = filters.group ? { group: filters.group } : {};
  const detailFilters = category === 'person' ? { ...groupFilter, user: participant } : category === 'detail' ? groupFilter : filters;
  const result = await archiveSnapshot(eventId, admin, detailFilters, async (event, session) => {
    const { files, summary } = await archiveRows(event, session, detailFilters, admin);
    if (category === 'summary') return { summary };
    const limit = 15, offset = (page - 1) * limit;
    if (category === 'history') {
      const items = await Access.find({ event: event._id }).sort({ _id: -1 }).skip(offset).limit(limit + 1).session(session).lean();
      return { items: items.slice(0, limit), nextPage: items.length > limit ? page + 1 : null, summary };
    }
    if (category === 'detail' || category === 'person') {
      const person = files.participants.find(row => row.userId === participant);
      const text = files.texts.find(row => category === 'person' ? row.userId === participant : row.id === submission);
      if (category === 'person' ? !person : !text) throw missing();
      const reviews = files.reviews.filter(row => category === 'person' ? row.reviewerId === participant : row.submissionId === text.id);
      const items = reviews.slice(offset, offset + limit);
      const reviewIds = new Set(items.map(row => row.id));
      const feedback = [], originals = [];
      await archiveContent(event, session, 'feedback', files.feedback.filter(row => reviewIds.has(row.reviewId)), row => feedback.push(row));
      if (text) await archiveContent(event, session, 'texts', [text], row => originals.push(row));
      return { person, text: originals[0], items, feedback, summary, nextPage: reviews.length > offset + limit ? page + 1 : null,
        result: files.results.find(row => row.code === text?.code), awards: files.awards.filter(row => row.submissionId === text?.id),
        moderation: files.moderation.filter(row => reviewIds.has(row.reviewId)) };
    }
    const all = files[category], items = all.slice(offset, offset + limit);
    // Original submissions and feedback are delivered only for the selected page or detail.
    if (category === 'feedback') {
      const content = [];
      await archiveContent(event, session, category, items, row => content.push(row));
      return { items: content, nextPage: all.length > offset + limit ? page + 1 : null, summary };
    }
    return { items, nextPage: all.length > offset + limit ? page + 1 : null, summary };
  });
  await requireLiveWritingRole(admin, 'admin');
  await Access.create({ event: eventId, admin, at: new Date(), action: 'inspect', status: 'completed',
    version: result.summary.version, categories: [category], count: result.items?.length ?? 0 });
  return result;
}
