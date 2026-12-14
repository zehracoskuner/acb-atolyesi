import { createHash, randomUUID } from 'node:crypto';
import { activeReviewStatuses, LiveWritingReview as Review, LiveWritingReviewSignal as Signal, reportReasons } from '../models/LiveWritingReview.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import LiveWritingText from '../models/LiveWritingText.js';
import Event from '../models/LiveWritingEvent.js';
import { activeOrganizationScope, reviewTarget, scoringV1 } from '../config/liveWritingEvents.js';
import { fail, mutateEvent, publicEvents, readParticipationSnapshot, validRequestId } from './liveWritingParticipation.js';
import { liveSetting, refreshLiveEvent } from './liveWritingTimeline.js';
import { pooledTexts, shuffleReviewEntries } from './liveWritingReviewPool.js';
import { constructiveReviewNotice, workshopFeedbackFields } from '../../shared/liveWritingOrganization.js';
import { writeWorkshopNotice } from './liveWritingSessionNotices.js';
import { resultsArePublished } from './liveWritingVisibility.js';

export { submittedTexts, distributeLiveWritingReviews } from './liveWritingReviewPool.js';
export const recordedReviews = { recordedAt: { $type: 'date' } };
export const reviewScores = row => (row.scores ?? []).map(({ criterion, score }) => ({ criterion, score }));
export const scoreRules = event => event.type === 'scored' && (event.organizationKind || !event.rankingDisabled) ? event.scoring ?? scoringV1 : null;
export const feedbackText = (legacy, parts) => parts ? [parts.liked, parts.improve].filter(Boolean).join('\n\n') : legacy ?? '';
export const regularFeedback = row => feedbackText(row.feedback, row.feedbackParts);
export const lateFeedbackText = row => feedbackText(row.lateFeedback?.text, row.lateFeedback?.parts);
const feedbackLimit = event => event.organizationKind ? Math.min(500, liveSetting(event, 'feedbackLimit')) : liveSetting(event, 'feedbackLimit');
export const reviewDeadline = event => event.pilotReview && !event.reviewAsyncAt ? event.reviewLiveEndsAt ?? event.reviewEndsAt : event.reviewEndsAt;
export const canReview = (event, at) => event.status === 'reviewing' && reviewDeadline(event) > at;
export const reviewStatus = row => row.status ?? (row.recordedAt ? 'completed' : 'pending');
export const activeReview = row => activeReviewStatuses.includes(reviewStatus(row));
export const extraLimit = 2;
export const lateWindow = 24 * 60 * 60_000;
export const reviewProjection = '-exercise -history';
const closed = () => fail(409, 'Değerlendirme bu aşamada açık değil.');
const missingReview = () => fail(404, 'Değerlendirme bulunamadı.');
const owns = (object, key) => Object.hasOwn(object, key);
const sameId = (left, right) => String(left) === String(right);
const phase = (event, now) => event.status === 'reviewing' && !canReview(event, now) ? 'results_review' : event.status;
const ownPoolText = (event, user, session) => LiveWritingText.findOne({ event: event._id, user, ...pooledTexts }).select('reviewGroup').session(session).lean();
const confirmedParticipant = (event, user) => ({ event: event._id, user, status: 'confirmed', 'attendance.at': { $type: 'date' } });
const hasAgreement = (event, member) => !event.organizationKind ||
  (member?.constructiveAgreement?.noticeVersion === constructiveReviewNotice.version && !!member.constructiveAgreement.acceptedAt);
const agreementRequired = () => fail(409, 'Güncel yapıcı değerlendirme onayı gerekli.');

export async function listOwnLiveReviewLinks(user, now = new Date()) {
  if (!user) return [];
  const assigned = await Participant.distinct('event', { user, status: 'confirmed', 'attendance.at': { $type: 'date' } });
  const events = await Event.find({ ...publicEvents, ...activeOrganizationScope(), _id: { $in: assigned }, deletedAt: null,
    status: 'reviewing', contestCommunityAt:null, reviewEndsAt: { $gt: now }, $or: [{ pilotReview: { $ne:true } }, { reviewAsyncAt: { $type:'date' } },
      { reviewLiveEndsAt: { $gt:now } }] }).sort('reviewEndsAt').limit(20).select('name eventNumber sessionNumber reviewEndsAt reviewLiveEndsAt reviewAsyncAt pilotReview').lean();
  if (!events.length) return [];
  const stats = await Review.find({ event: { $in: events.map(event => event._id) }, reviewer: user,
    invalidatedAt: null, status: { $in: [...activeReviewStatuses, 'completed'] } }).select('event status recordedAt').lean();
  const byEvent = Map.groupBy(stats, row => String(row.event));
  return events.flatMap(event => {
    const id = String(event._id);
    const rows = byEvent.get(id) ?? [];
    if (!rows.length) return [];
    return [{ id, name: event.name, eventNumber: event.eventNumber, sessionNumber: event.sessionNumber,
      completed: rows.filter(row => row.recordedAt).length, assigned: rows.length, deadline: reviewDeadline(event) }];
  });
}

export async function markOwnReviewReturn(id, user, now) {
  return mutateEvent(id, async (event, session, at) => {
    const filter = confirmedParticipant(event, user);
    if (!canReview(event, at) || !await Participant.exists(filter).session(session) || !await ownPoolText(event, user, session)) {
      throw missingReview();
    }
    if (event.pilotReview && at >= event.reviewLiveEndsAt &&
        await Review.exists({ event: event._id, reviewer: user, status: { $in: activeReviewStatuses }, invalidatedAt: null }).session(session)) {
      await Participant.updateOne({ ...filter, reviewReturnedAt: null }, { $set: { reviewReturnedAt: at } }, { session });
    }
  }, { now, scope: { ...publicEvents, ...activeOrganizationScope() }, user });
}

export const progressDetails = (participant, submission, reviews) => {
  const required = reviews.filter(row => !row.extraReason);
  const completed = required.filter(row => row.recordedAt).length;
  return {
    enteredWriting: !!participant?.enteredWritingAt, validSubmission: !!submission,
    required: required.length, completed, partiallyCompleted: completed > 0 && completed < required.length,
    completedRequired: !!submission && required.length > 0 && completed === required.length,
    assignedExtra: reviews.filter(row => row.extraReason && !['cancelled','reassign'].includes(reviewStatus(row))).length,
    completedExtra: reviews.filter(row => row.extraReason && row.recordedAt).length,
    feedbackCount: reviews.filter(row => row.recordedAt ? regularFeedback(row).trim() : lateFeedbackText(row).trim()).length,
    technicalIssue: !!participant?.reviewTechnicalAt,
  };
};

function ownReview(row) {
  return { assignment: row.assignment, status: reviewStatus(row), revision: row.revision ?? 0, extra: !!row.extraReason,
    receipt: row.requestId ?? null, ...(row.invalidatedAt && { invalid:true }),
    ...(row.reports?.some(report => report.kind === 'text') && { reported:true }),
    ...(row.lateFeedback && { lateReceipt:row.lateFeedback.requestId ?? null,
      lateFeedback:lateFeedbackText(row), lateFeedbackParts:row.lateFeedback.parts }),
    review: row.recordedAt || row.status === 'draft' || row.scores?.length || regularFeedback(row)
      ? { scores: reviewScores(row), feedback: regularFeedback(row), ...(row.feedbackParts && { feedbackParts: row.feedbackParts }) } : null };
}

export async function readLiveWritingReviews(id, user, now) {
  await refreshLiveEvent(id, now);
  return readParticipationSnapshot(id, async (event, session, at) => {
    if (event.contestPolicy && event.contestCommunityAt) throw missingReview();
    const items = [];
    const participant = await Participant.findOne(confirmedParticipant(event, user))
      .select('enteredWritingAt reviewTechnicalAt constructiveAgreement').session(session).lean();
    if (!participant) throw missingReview();
    const ownText = await ownPoolText(event, user, session);
    const assignments = ownText || (!event.reviewPoolAt && event.reviewEndsAt)
      ? await Review.find({ event: event._id, reviewer: user }).sort('position assignment').session(session).lean() : [];
    if (canReview(event, at) || event.status === 'review_paused') {
      const texts = await LiveWritingText.find({ event: event._id, _id: { $in: assignments.map(row => row.submission) },
        user: { $ne: user }, ...(event.reviewPoolAt && pooledTexts) }).select('submission.text').session(session).lean();
      const byId = new Map(texts.map(row => [String(row._id), row.submission?.text]));
      for (const row of assignments) {
        const text = byId.get(String(row.submission));
        if (!text || !(activeReview(row) || row.recordedAt)) continue;
        items.push({ ...ownReview(row), ...(canReview(event, at) && hasAgreement(event, participant) &&
          (!event.organizationKind || (event.finalizedAt && event.reviewPoolAt)) && { text }) });
      }
    } else if (!event.contestPolicy && !event.pilotReview && event.reviewClosedAt && +at < +event.reviewClosedAt + lateWindow && event.status !== 'cancelled') {
      for (const row of assignments.filter(row => ['expired', 'completed'].includes(reviewStatus(row)))) {
        items.push(ownReview(row));
      }
    }
    const scoring = scoreRules(event);
    const progress = progressDetails(participant, ownText, assignments);
    const extra = canReview(event, at) && hasAgreement(event, participant) && ownText && progress.completedRequired &&
      (event.contestPolicy || event.pilotReview || assignments.filter(row => row.extraReason).length < extraLimit)
      ? await extraCandidates(event, user, ownText, session) : [];
    return { id: String(event._id), name:event.name, organizationKind:event.organizationKind, seriesNumber:event.seriesNumber,
      eventNumber:event.eventNumber, sessionNumber:event.sessionNumber, beta:!!event.beta,
      status: phase(event, at), serverTime: at, reviewEndsAt: reviewDeadline(event) ?? null,
      extraAvailable: extra.length > 0, resultsPublished: resultsArePublished(event),
      ...(event.pilotReview && { reviewAsyncOpen:!!event.reviewAsyncAt && canReview(event,at),
        suggestedExtrasRemaining:Math.max(0, extraLimit - assignments.filter(row => row.extraReason).length) }),
      technicalNotice:event.technicalNotice?.message,
      reviewLiveEndsAt: event.reviewLiveEndsAt ?? null,
      lateEndsAt: !event.contestPolicy && !event.pilotReview && event.reviewClosedAt ? new Date(+event.reviewClosedAt + lateWindow) : null,
      pausedAt: event.reviewPausedAt ?? null, feedbackLimit: feedbackLimit(event),
      ...(event.organizationKind && { feedbackFields: workshopFeedbackFields, reminder: constructiveReviewNotice.reminder,
        emptyFeedbackAllowed: true, scoresRequired: !!scoring,
        agreement: { accepted:hasAgreement(event, participant), version:constructiveReviewNotice.version, label:constructiveReviewNotice.label } }),
      scoring, items, progress };
  }, { scope: publicEvents, project: reviewProjection, now });
}

export function cleanReviewFeedback(value, max, preserveLayout = false) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || [...value].length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(value) ||
      /<[^>]*>|&(?:lt|#0*60|#x0*3c);|(?:https?:|javascript:|data:|www\.|\/profil(?:e)?\/|\/user\/|\]\(\/)/iu.test(value)) {
    throw fail(400, `Geri bildirim en fazla ${max} karakterlik, bağlantısız düz metin olmalıdır.`);
  }
  return preserveLayout && value.trim() ? value : value.trim();
}

function reviewFeedback(body, max) {
  if (!owns(body, 'feedbackParts')) return { feedback: cleanReviewFeedback(body.feedback, max) };
  const limit = Math.min(500, max);
  const input = body.feedbackParts;
  if (owns(body, 'feedback') || !input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !owns(workshopFeedbackFields, key))) throw fail(400, 'Geri bildirim alanları geçersiz.');
  const feedbackParts = { liked: cleanReviewFeedback(input.liked, limit, true), improve: cleanReviewFeedback(input.improve, limit, true) };
  if ([...(input.liked ?? ''), ...(input.improve ?? '')].length > limit) {
    throw fail(400, `İki geri bildirim alanının toplamı en fazla ${limit} karakter olabilir.`);
  }
  return { feedbackParts };
}

export function reviewContent(body, rules, max, draft = false) {
  const feedback = reviewFeedback(body, max);
  const input = body.scores;
  const invalid = () => fail(400, 'Her ölçüt için geçerli bir tam sayı puanı girin.');
  if (!rules) {
    if (input !== undefined) throw invalid();
    return { scores: [], ...feedback };
  }
  if (draft && input === undefined) return { scores: [], ...feedback };
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  const ids = new Set(rules.criteria.map(({ id }) => id));
  if (Object.keys(input).some(id => !ids.has(id)) || rules.criteria.some(({ id }) =>
    (!draft || owns(input, id)) && (!owns(input, id) || !Number.isInteger(input[id]) || input[id] < rules.minScore || input[id] > rules.maxScore))) throw invalid();
  return { scores: rules.criteria.filter(({ id }) => owns(input, id)).map(({ id }) => ({ criterion: id, score: input[id] })), ...feedback };
}

async function recordSignal(event, actor, kind, at, session) {
  await Signal.updateOne({ event: event._id, actor, kind }, { $set: { at }, $inc: { count: 1 } }, { upsert: true, session });
}

export async function readLiveWritingAssignment(id, user, assignment) {
  try {
    const state = await readLiveWritingReviews(id, user);
    const item = state.items.find(row => row.assignment === assignment);
    if (item) return { item };
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  await mutateEvent(id, async (event, session, at) => {
    if (!validRequestId(assignment) || !await Review.exists({ event: event._id, reviewer: user, assignment }).session(session)) {
      await recordSignal(event, user, 'unauthorized', at, session);
    }
  }, { scope: publicEvents, user });
  throw missingReview();
}

export async function saveLiveWritingReview(id, user, assignment, body, now) {
  const action = body?.action ?? 'complete';
  if (!body || Array.isArray(body) || typeof body !== 'object' ||
      !['reading', 'draft', 'complete', 'decline', 'late'].includes(action) ||
      Object.keys(body).some(key => !['action', 'scores', 'feedback', 'feedbackParts', 'requestId', 'revision'].includes(key))) throw fail(400, 'Geçersiz değerlendirme isteği.');
  const { requestId, revision } = body;
  const legacy = !owns(body, 'action') && requestId === undefined && revision === undefined;
  if (!legacy && (!validRequestId(requestId) || !Number.isSafeInteger(revision) || revision < 0)) throw fail(400, 'İstek kimliği ve kayıt sürümü gerekli.');
  if (!['draft', 'complete'].includes(action) && (owns(body, 'scores') || (action !== 'late' && (owns(body, 'feedback') || owns(body, 'feedbackParts'))))) {
    throw fail(400, 'Bu işlem puan veya geri bildirim kabul etmiyor.');
  }
  const result = await mutateEvent(id, async (event, session, at) => {
    if (event.contestPolicy && (event.contestCommunityAt || action === 'late')) throw closed();
    const row = validRequestId(assignment) && await Review.findOne({ event: event._id, reviewer: user, assignment }).session(session).lean();
    const target = row && await LiveWritingText.findOne({ event: event._id, _id: row.submission, user: { $ne: user },
      ...(event.reviewPoolAt && pooledTexts) }).select('user').session(session).lean();
    const participant = target && await Participant.findOne(confirmedParticipant(event, user)).select('constructiveAgreement').session(session).lean();
    if (!target || !participant || ((event.reviewPoolAt || event.organizationKind) && !await ownPoolText(event, user, session))) {
      await recordSignal(event, user, 'unauthorized', at, session);
      return { error: missingReview() };
    }
    if (!hasAgreement(event, participant)) throw agreementRequired();
    const filter = { _id: row._id };
    const max = feedbackLimit(event);
    if (action === 'late') {
      if (event.pilotReview) throw closed();
      const feedback = reviewFeedback(body, max);
      if (!regularFeedback(feedback)) throw fail(400, 'Geç geri bildirim metni gerekli.');
      const lateContent = feedback.feedbackParts ? { parts: feedback.feedbackParts } : { text: feedback.feedback };
      const previous = row.lateFeedback;
      if (previous?.requestId === requestId && previous.text === lateContent.text &&
          previous.parts?.liked === lateContent.parts?.liked && previous.parts?.improve === lateContent.parts?.improve) return { lateFeedbackSaved: true };
      const end = event.reviewClosedAt ?? (event.status === 'reviewing' && event.reviewEndsAt);
      if (!end || at < end || +at >= +end + lateWindow || event.status === 'cancelled' || row.recordedAt ||
          !(activeReview(row) || row.status === 'expired') || row.lateFeedback || revision !== (row.revision ?? 0)) throw closed();
      await Review.updateOne(filter, { $set: { lateFeedback: { ...lateContent, requestId, recordedAt: at } } }, { session });
      await writeWorkshopNotice(event, [target.user], 'late', `${event._id}:late:${row._id}`, at, session);
      return { lateFeedbackSaved: true };
    }
    const writesContent = ['draft', 'complete'].includes(action);
    const content = writesContent ? reviewContent(body, scoreRules(event), max, action === 'draft') : {};
    const commandHash = createHash('sha256').update(JSON.stringify([action, revision ?? null, content])).digest('hex');
    if (row.commandHash === commandHash && (legacy || requestId === row.requestId)) return ownReview(row);
    if (row.recordedAt && action === 'complete') {
      await recordSignal(event, user, 'duplicate', at, session);
      return { error: fail(409, 'Bu atama için değerlendirme zaten tamamlandı.') };
    }
    if (!canReview(event, at) || !activeReview(row)) throw closed();
    if (!legacy && (revision !== (row.revision ?? 0) || row.requestId === requestId)) throw fail(409, 'Değerlendirme taslağının sürümü değişti.');
    if (legacy && (row.revision ?? 0) > 0) throw fail(409, 'Değerlendirme taslağının sürümü değişti.');
    if (action === 'decline' && !row.extraReason) throw fail(409, 'Yalnızca isteğe bağlı atamalar geri çevrilebilir.');
    if (action === 'reading' && (row.readingAt || row.status === 'draft')) return ownReview(row);
    const status = { reading: 'reading', draft: 'draft', complete: 'completed', decline: 'reassign' }[action];
    const fields = { ...content, status, commandHash, requestId, revision: (row.revision ?? 0) + 1,
      ...(action === 'complete' && { recordedAt: at }), ...(action === 'reading' && { readingAt: at }) };
    const replaced = content.feedbackParts ? 'feedback' : 'feedbackParts';
    await Review.updateOne(filter, { $set: fields, ...(writesContent && { $unset: { [replaced]: 1 } }) }, { session });
    if (action === 'complete' && event.pilotReview && !event.reviewCoverageNotifiedAt) {
      await Event.updateOne({ _id: event._id }, { $min: { nextLiveActionAt: at } }, { session });
    }
    return ownReview({ ...row, ...(writesContent && { [replaced]: undefined }), ...fields });
  }, { now, scope: publicEvents, user, project: reviewProjection });
  if (result.error) throw result.error;
  return result;
}

async function extraCandidates(event, user, own, session, reviews, random = false) {
    const group = { event: event._id, group: own.reviewGroup };
    reviews ??= await Review.find(group).select('reviewer submission status recordedAt invalidatedAt extraReason').session(session).lean();
    const mine = reviews.filter(row => sameId(row.reviewer, user));
    const texts = await LiveWritingText.find({ event: event._id, reviewGroup: own.reviewGroup }).select('_id').session(session).lean();
    const seen = new Set([String(own._id), ...mine.map(row => String(row.submission))]);
    const incoming = Map.groupBy(reviews, row => String(row.submission));
    const target = Math.min(reviewTarget(event), texts.length - 1);
    const unseen = texts.filter(row => !seen.has(String(row._id)));
    return (random ? shuffleReviewEntries(unseen) : unseen).map(row => ({
      id: row._id,
      count: (incoming.get(String(row._id)) ?? []).filter(review =>
        (review.recordedAt && !review.invalidatedAt) || (review.extraReason && activeReview(review))).length,
    })).filter(row => event.pilotReview || row.count < target).sort((a, b) => a.count - b.count);
}

export async function requestExtraReview(id, user, body, now) {
  if (!validRequestId(body?.requestId) || Object.keys(body).length !== 1) throw fail(400, 'İstek kimliği gerekli.');
  return mutateEvent(id, async (event, session, at) => {
    if (event.contestPolicy && event.contestCommunityAt) throw closed();
    const participant = await Participant.findOne(confirmedParticipant(event, user)).select('constructiveAgreement').session(session).lean();
    const own = participant && await ownPoolText(event, user, session);
    if (!own) throw missingReview();
    if (!hasAgreement(event, participant)) throw agreementRequired();
    const group = { event: event._id, group: own.reviewGroup };
    const reviews = await Review.find(group).select('assignment reviewer submission status recordedAt invalidatedAt extraReason extraRequestId').session(session).lean();
    const mine = reviews.filter(row => sameId(row.reviewer, user));
    const existing = mine.find(row => row.extraRequestId === body.requestId);
    if (existing) return { assignment: existing.assignment };
    if (!canReview(event, at)) throw closed();
    if (mine.some(row => !row.extraReason && !row.recordedAt) || (!event.contestPolicy && !event.pilotReview && mine.filter(row => row.extraReason).length >= extraLimit)) {
      throw fail(409, event.contestPolicy ? 'Ek atama için önce zorunlu değerlendirmeleri tamamlayın.' :
        'Ek atama için önce zorunlu değerlendirmeleri tamamlayın. En fazla iki ek atama alınabilir.');
    }
    const candidates = await extraCandidates(event, user, own, session, reviews, true);
    if (!candidates.length) return { assignment: null };
    const assignment = randomUUID();
    await Review.create([{ ...group, reviewer: user, submission: candidates[0].id, assignment,
      assignedAt: at, status: 'pending', revision: 0, position: mine.length, extraReason: 'insufficient_reviews', extraRequestId: body.requestId }], { session });
    return { assignment };
  }, { now, scope: publicEvents, user, project: reviewProjection });
}

export async function acceptLiveReviewAgreement(id, user, body) {
  if (body?.noticeVersion !== constructiveReviewNotice.version || Object.keys(body).length !== 1) throw agreementRequired();
  return mutateEvent(id, async (event, session, at) => {
    const filter = confirmedParticipant(event, user);
    const member = await Participant.findOne(filter).select('constructiveAgreement').session(session).lean();
    if (!event.organizationKind || !member || !await ownPoolText(event, user, session)) throw missingReview();
    if (event.status === 'cancelled' || (!event.reviewPoolAt && !event.reviewEndsAt)) throw closed();
    if (!hasAgreement(event, member)) await Participant.updateOne(filter, { $set:{ constructiveAgreement:{
      noticeVersion:constructiveReviewNotice.version, acceptedAt:at,
    } } }, { session });
    return { accepted:true };
  }, { scope: publicEvents, user, project: reviewProjection });
}

export async function reportLiveWritingFeedback(id, user, assignment, body) {
  const kind = body?.kind ?? 'regular';
  if (!validRequestId(assignment) || !reportReasons.includes(body?.reason) || !['regular', 'late', 'text'].includes(kind) ||
      Object.keys(body).some(key => !['kind', 'reason'].includes(key))) throw fail(400, 'Geçerli bir bildirim nedeni seçin.');
  return mutateEvent(id, async (event, session, at) => {
    if (kind === 'text') {
      if (event.contestPolicy && event.contestCommunityAt) throw missingReview();
      const member = await Participant.findOne(confirmedParticipant(event, user)).select('constructiveAgreement').session(session).lean();
      if (!canReview(event, at) || !member || !hasAgreement(event, member) || !await ownPoolText(event, user, session)) throw missingReview();
      const row = await Review.findOne({ event:event._id, reviewer:user, assignment }).select('submission status recordedAt reports').session(session).lean();
      if (!row || !(activeReview(row) || row.recordedAt) || !await LiveWritingText.exists({ event:event._id, _id:row.submission,
        user:{ $ne:user }, ...pooledTexts }).session(session)) throw missingReview();
      if (!row.reports?.some(report => report.kind === kind)) await Review.updateOne({ _id:row._id }, {
        $push:{ reports:{ kind, reason:body.reason, at } },
      }, { session });
      return { reported:true };
    }
    if (!resultsArePublished(event)) throw missingReview();
    if (event.organizationKind && (!resultsArePublished(event) ||
        event.reviewResultVersion !== event.resultsPublication.version)) throw missingReview();
    const text = await ownPoolText(event, user, session);
    const row = text && await Review.findOne({ event: event._id, submission: text._id, assignment }).session(session).lean();
    if (!row || !(kind === 'late' ? lateFeedbackText(row) : row.recordedAt && regularFeedback(row))) throw missingReview();
    if (!row.reports?.some(report => report.kind === kind)) {
      if (event.organizationKind && (kind === 'late' ? row.lateHiddenAt : row.hiddenAt)) throw missingReview();
      await Review.updateOne({ _id: row._id }, { $push: { reports: { kind, reason: body.reason, at } } }, { session });
    }
    return { reported: true };
  }, { scope: publicEvents, user });
}

export async function recordLiveReviewTechnicalIssue(id, user) {
  return mutateEvent(id, async (event, session, at) => {
    if (!event.writingStartedAt || event.status === 'cancelled') throw closed();
    const member = await Participant.findOne({ event: event._id, user, 'attendance.at': { $type: 'date' } }).select('reviewTechnicalAt').session(session).lean();
    if (!member) throw missingReview();
    if (!member.reviewTechnicalAt) {
      await Participant.updateOne({ _id: member._id }, { $set: { reviewTechnicalAt: at } }, { session });
      if (event.pilotReview && ['writing','writing_paused','submission','reviewing','review_paused'].includes(event.status)) {
        await Event.updateOne({ _id: event._id }, { $set: { reviewHoldAt: at }, $inc: { revision: 1 } }, { session });
      }
    }
    return { technicalIssue: true };
  }, { scope: publicEvents, user });
}
