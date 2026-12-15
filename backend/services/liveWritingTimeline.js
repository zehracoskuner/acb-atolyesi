import LiveWritingEvent from '../models/LiveWritingEvent.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { activeOrganizationScope, contestTournamentEnabled, liveWritingContestEnabled, liveWritingEventsEnabled, numberSettings } from '../config/liveWritingEvents.js';
import { gatheringOpensAt, workshopListDeadline, workshopListDeadlineReached } from './liveWritingSchedule.js';
import mongoose from 'mongoose';
import { adoptLegacyReviewPool, freezeReviewPool } from './liveWritingReviewPool.js';
import { activeReviewStatuses, LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { lockEvent, mutateEvent, queueLiveEventWrite, reconcileSeats } from './liveWritingParticipation.js';
import { settleLiveSubmissions } from './liveWritingSubmission.js';
import { effectiveExerciseReveal, randomWorkshopExercise } from './liveWritingCatalog.js';
import { processPilotStartNotices, processWorkshopAnnouncements, writeWorkshopPhaseNotice } from './liveWritingSessionNotices.js';
import { evaluatePilotClosure, finishAutomaticReviews, openPilotReview } from './liveWritingReviewResults.js';
import { lockMeetupBetaChange } from './liveWritingMeetupBeta.js';

export const liveError = (status, message) => Object.assign(new Error(message), { status });
export const liveConflict = () => liveError(409, 'Etkinlik veya taslak değişti. Güncel bilgileri alıp yeniden deneyin.');
export const liveEnabled = liveWritingEventsEnabled;
export const minute = 60_000;
export const liveSetting = (event, key) => event.settings?.[key] ?? numberSettings[key].default;
export const eventFilter = event => ({ _id: event._id, deletedAt: null, revision: event.revision, status: event.status });

export async function loadLiveEvent(id, session) {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw liveError(404, 'Etkinlik bulunamadı.');
  const event = await LiveWritingEvent.findOne({ _id: id, deletedAt: null }).session(session ?? null).lean();
  if (!event) throw liveError(404, 'Etkinlik bulunamadı.');
  return event;
}

export const liveStartMode = event => event.startMode ?? 'automatic';
const hasApproval = event => Boolean(event.approvedAt && (!event.organizationKind || event.announcedAt));
const planned = event => +event.startsAt;
const deadline = value => new Date(value);
const writingOpen = (event, now) => event.status === 'writing' && event.writingEndsAt && now < event.writingEndsAt;
const canReveal = event => event.announcedAt && event.exercise && !event.exerciseRevealedAt &&
  ['announced','registration_open','approved','gathering'].includes(event.status);
const startReady = event => (!event.organizationKind || event.exercise) &&
  (event.exerciseReveal?.mode !== 'manual' || event.exerciseRevealedAt);
const awaitingWriting = ['announced', 'registration_open', 'approval_pending', 'approved', 'gathering', 'postponed'];
const unopenedSession = event => event.automaticFlow && event.writingStartedAt && !event.emptySessionCheckedAt && event.status !== 'cancelled';
export const workshopAdoptsLegacyFlow = () => process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT_ID) ||
  process.env.LIVE_WRITING_ADOPT_LEGACY === 'true';
const canAdoptLegacy = (event, at) => workshopAdoptsLegacyFlow() && event.organizationKind && !event.automaticFlow &&
  event.announcedAt && !event.writingStartedAt && event.startsAt > at && awaitingWriting.includes(event.status);

async function adoptLegacyWorkshop(id, now) {
  await mutateEvent(id, async (event, session, at) => {
    if (!canAdoptLegacy(event, at)) return;
    const fields = {
      automaticFlow:true, approvedAt:event.approvedAt ?? at,
      status:event.status === 'gathering' ? 'gathering' : 'approved', reconcileAt:null,
      ...((!event.exerciseRevealedAt && liveStartMode(event) !== 'manual') && { exerciseReveal:{ mode:'start' } }),
      ...(event.registrationClosesAt > at && { registrationClosesAt:new Date(+event.startsAt - minute) }),
    };
    const current = { ...event, ...fields };
    await Participant.updateMany({ event:event._id, status:{ $in:['reserved','offered'] } }, {
      $set:{ status:'confirmed', confirmedAt:at, statusChangedAt:at }, $unset:{ offerExpiresAt:1 },
    }, { session });
    await reconcileSeats(current, session, at);
    await LiveWritingEvent.updateOne(eventFilter(event), {
      $set:{ ...fields, nextLiveActionAt:nextLiveAction(current) ?? null }, $inc:{ revision:1 },
      $push:{ history:{ action:'automatic_flow', at, from:event.status, to:fields.status } },
    }, { session });
  }, { now });
  return loadLiveEvent(id);
}

export async function workshopWritersOpened(event, session) {
  return !!(await Participant.exists({ event:event._id, enteredWritingAt:{ $type:'date' } }).session(session) ||
    await LiveWritingText.exists({ event:event._id }).session(session));
}

async function verifyWorkshopOpened(id, now) {
  await mutateEvent(id, async (event, session, at) => {
    if (!unopenedSession(event) || at < workshopListDeadline(event)) return;
    if (await workshopWritersOpened(event, session)) {
      await LiveWritingEvent.updateOne(eventFilter(event), { $set:{ emptySessionCheckedAt:at } }, { session, timestamps:false });
      return;
    }
    await applyChange(event, { fields:{ status:'cancelled', emptySessionCheckedAt:at, registrationClosedAt:at, reconcileAt:null,
      pilotResultNoticeAt:null }, action:'cancelled', at, reason:'Yazı ekranını açan katılımcı olmadı.' }, session);
  }, { now });
  return loadLiveEvent(id);
}

export function nextLiveAction(event) {
  const reveal = canReveal(event) && effectiveExerciseReveal(event);
  const phase = nextPhaseAction(event);
  return reveal && (!phase || reveal < phase) ? reveal : phase;
}

function nextPhaseAction(event) {
  if (event.status === 'approved' && hasApproval(event)) return gatheringOpensAt(event);
  if (event.status === 'gathering' && event.organizationKind && !event.exercise) return gatheringOpensAt(event);
  if (event.status === 'gathering' && liveStartMode(event) === 'automatic' && startReady(event)) return event.startsAt;
  if (event.status === 'writing') return event.writingEndsAt;
  if (event.status === 'submission' && !event.finalizedAt) return event.submissionEndsAt;
  if (event.status === 'reviewing') return event.pilotReview ? event.nextLiveActionAt : event.reviewEndsAt;
  return null;
}

function writingChange(event, at) {
  const writingEndsAt = deadline(+at + liveSetting(event, 'writingMinutes') * minute);
  return { status: 'writing', writingStartedAt: at, writingEndsAt, exerciseRevealedAt: event.exerciseRevealedAt ?? at,
    submissionEndsAt: deadline(+writingEndsAt + liveSetting(event, 'submissionGraceMinutes') * minute) };
}

export function automaticLiveChange(event, now) {
  if (event.organizationKind && event.announcedAt && !event.writingStartedAt && awaitingWriting.includes(event.status) && now >= workshopListDeadline(event)) {
    return { fields: { status:'cancelled', registrationClosedAt:now, reconcileAt:null }, action:'cancelled', at:now,
      reason:'Yazma oturumu açılmadan kapanış süresi doldu.' };
  }
  if (event.organizationKind && !event.exercise && hasApproval(event) && !event.writingStartedAt &&
      ['approved', 'gathering'].includes(event.status) && now >= gatheringOpensAt(event)) {
    return { fields: { exercise: randomWorkshopExercise(now), exerciseReveal: { mode: 'start' } }, action: 'edited', at: now };
  }
  const reveal = canReveal(event) && effectiveExerciseReveal(event);
  if (reveal && now >= reveal) return { fields: { exerciseRevealedAt: now }, action: 'reveal', at: now };
  if (event.status === 'approved' && hasApproval(event) && !event.writingStartedAt && now >= gatheringOpensAt(event)) {
    return { fields: { status: 'gathering', gatheringOpenedAt: gatheringOpensAt(event) }, action: 'gather', at: gatheringOpensAt(event), reason: 'Planlanan toplanma saati' };
  }
  if (event.status === 'gathering' && hasApproval(event) && !event.writingStartedAt
      && liveStartMode(event) === 'automatic' && +now >= planned(event) && startReady(event)) {
    const at = event.exerciseReveal?.mode === 'manual' && event.exerciseRevealedAt > event.startsAt ? event.exerciseRevealedAt : event.startsAt;
    return { fields: writingChange(event, at), action: 'start', at, reason: 'Planlanan otomatik başlangıç' };
  }
  if (event.status === 'writing' && event.writingEndsAt && now >= event.writingEndsAt) {
    return { fields: { status: 'submission' }, action: 'submission', at: event.writingEndsAt, reason: 'Ortak yazma süresi sona erdi' };
  }
  return null;
}

export function availableLiveActions(event, now, enabled = liveEnabled()) {
  const actions = [];
  if (['draft', 'announced', 'registration_open', 'approval_pending', 'approved', 'gathering', 'postponed'].includes(event.status)) actions.push('start_mode');
  if (!enabled) return actions;
  if (event.exerciseReveal?.mode === 'manual' && canReveal(event)) actions.push('reveal');
  if (event.status === 'approved' && hasApproval(event) && event.confirmation?.closesAt <= now) actions.push('gather');
  if (event.status === 'gathering' && hasApproval(event) && !event.writingStartedAt && +now >= planned(event) && startReady(event)) actions.push('start');
  if (writingOpen(event, now)) actions.push('pause');
  if (event.status === 'writing_paused' && event.pausedAt) actions.push('resume');
  if ((writingOpen(event, now) || event.status === 'writing_paused') && (event.extendedMinutes ?? 0) < 180) actions.push('extend');
  if (!event.organizationKind && event.type === 'scored' && !event.rankingDisabled && !event.finalizedAt
      && ['writing', 'writing_paused', 'submission'].includes(event.status)) actions.push('unrank');
  return actions;
}

export function manualLiveChange(event, body, by, now) {
  if (!availableLiveActions(event, now).includes(body?.action)) throw liveConflict();
  const { action } = body;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if ((!event.automaticFlow && !reason) || reason.length > 500) throw liveError(400, 'En fazla 500 karakterlik bir işlem gerekçesi girin.');
  let fields;
  if (action === 'start_mode') {
    if (!['automatic', 'manual'].includes(body.startMode) || body.startMode === liveStartMode(event)) throw liveError(400, 'Farklı bir başlangıç biçimi seçin.');
    fields = { startMode: body.startMode };
  }
  if (action === 'gather') fields = { status: 'gathering', gatheringOpenedAt: now };
  if (action === 'start') fields = writingChange(event, now);
  if (action === 'reveal') fields = { exerciseRevealedAt: now };
  if (action === 'pause') fields = { status: 'writing_paused', pausedAt: now };
  if (action === 'unrank') fields = { rankingDisabled: true };
  if (action === 'resume' || action === 'extend') {
    const added = action === 'extend' ? body.minutes : 0;
    if (!Number.isInteger(added) || (action === 'extend' && (added < 1 || (event.extendedMinutes ?? 0) + added > 180))) {
      throw liveError(400, 'Toplam teknik uzatma en fazla 180 dakika olabilir.');
    }
    const paused = action === 'resume' ? Math.max(0, +now - +event.pausedAt) : 0;
    const delta = paused + added * minute;
    fields = { writingEndsAt: deadline(+event.writingEndsAt + delta), submissionEndsAt: deadline(+event.submissionEndsAt + delta),
      ...(action === 'resume' ? { status: 'writing', pausedAt: null, pausedMilliseconds: (event.pausedMilliseconds ?? 0) + paused }
        : { extendedMinutes: (event.extendedMinutes ?? 0) + added }) };
  }
  return { fields, by, action, at: now, reason, ...(action === 'extend' && { minutes: body.minutes }),
    ...(action === 'start_mode' && { startMode: body.startMode }) };
}

export async function applyChange(event, { fields, ...entry }, session) {
  const notify = event.organizationKind && event.announcedAt && ['gather','start','reveal','cancelled'].includes(entry.action);
  if (notify && !session) return mongoose.connection.transaction(transaction => applyChange(event, { fields, ...entry }, transaction));
  if (entry.action === 'cancelled' && session) await lockMeetupBetaChange(event, session);
  if (event.pilotReview && entry.action === 'start') {
    const root = event.parentEvent ?? event._id;
    await lockEvent(String(root), session);
    const at = new Date(Math.max(+entry.at, Date.now()));
    const overlap = await LiveWritingEvent.exists({ _id: { $ne: event._id }, deletedAt: null,
      $and: [{ $or: [{ _id: root }, { parentEvent: root }] }, { $or: [
        { status: { $in: ['writing','writing_paused','submission'] } },
        { status: 'reviewing', reviewLiveEndsAt: { $gt: at } },
        { status: 'review_paused', reviewLiveEndsAt: { $gte: at }, reviewEndsAt: { $gt: at } },
      ] }] }).session(session);
    if (overlap) {
      if (entry.by) throw liveError(409, 'Aynı buluşmanın önceki canlı oturumu sürüyor.');
      return event;
    }
    fields = writingChange(event, at);
    entry.at = at;
  }
  const nextAt = nextLiveAction({ ...event, ...fields });
  const updated = await LiveWritingEvent.findOneAndUpdate(eventFilter(event), {
    $set: { ...fields, ...(nextAt && { nextLiveActionAt: nextAt }) },
    ...(!nextAt && { $unset: { nextLiveActionAt: 1 } }),
    $inc: { revision: 1 },
    $push: { history: { ...entry, from: event.status, to: fields.status ?? event.status } },
  }, { new: true, runValidators: true, session }).lean();
  if (updated && notify) await writeWorkshopPhaseNotice(updated, entry.action, entry.at, session);
  return updated;
}

export async function applyManualLiveChange(id, body, by, now = new Date()) {
  // Settle deadline-sensitive commands first. Gathering is also a manual action
  // when a request reaches the server before the automatic worker claims it.
  const event = body?.action === 'gather' ? await loadLiveEvent(id) : await refreshLiveEvent(id, now);
  if (event.revision !== body?.revision) throw liveConflict();
  const updated = await applyChange(event, manualLiveChange(event, body, by, now));
  if (!updated) throw liveConflict();
}

export async function refreshLiveEvent(id, now = new Date()) {
  let event = await loadLiveEvent(id);
  if (!liveEnabled() || (event.organizationKind === 'contest' && !liveWritingContestEnabled()) || (event.contestPolicy && !contestTournamentEnabled())) return event;
  if (canAdoptLegacy(event, now)) event = await adoptLegacyWorkshop(id, now);
  if (unopenedSession(event) && now >= workshopListDeadline(event)) event = await verifyWorkshopOpened(id, now);
  for (let attempt = 0; attempt < 7; attempt++) {
    const change = automaticLiveChange(event, now);
    if (change) {
      const updated = await applyChange(event, change);
      if (updated === event) return event;
      event = updated ?? await loadLiveEvent(id);
    }
    else if (event.status === 'submission' && !event.finalizedAt && event.submissionEndsAt && now >= event.submissionEndsAt) {
      await finalizeLiveEvent(id, now);
      return loadLiveEvent(id);
    } else if (event.automaticFlow && event.status === 'reviewing' && event.nextLiveActionAt && now >= event.nextLiveActionAt) {
      await finishAutomaticReviews(id, now);
      return loadLiveEvent(id);
    } else if (!event.automaticFlow && event.pilotReview && ['reviewing','review_paused'].includes(event.status) && event.nextLiveActionAt && now >= event.nextLiveActionAt) {
      await evaluatePilotClosure(id, now);
      return loadLiveEvent(id);
    } else if (!event.pilotReview && event.status === 'reviewing' && event.reviewEndsAt && now >= event.reviewEndsAt) {
      await closeLiveReview(id, now);
      return loadLiveEvent(id);
    } else return event;
  }
  throw liveConflict();
}

export async function finalizeLiveEvent(id, now) {
  return queueLiveEventWrite(id, () => mongoose.connection.transaction(async session => {
    const event = await loadLiveEvent(id, session);
    if (event.status !== 'submission' || event.finalizedAt || !event.submissionEndsAt || now < event.submissionEndsAt) return;
    const result = await LiveWritingEvent.updateOne(eventFilter(event), { $set: { finalizedAt: now },
      $unset: { nextLiveActionAt: 1 }, $inc: { revision: 1 } }, { session });
    if (!result.matchedCount) throw liveConflict();
    await settleLiveSubmissions(event, session, now);
    await LiveWritingText.updateMany({ event: event._id, 'timely.savedAt': { $lte: event.writingEndsAt },
      withdrawnAt: null, submission: null }, [{ $set: { submission: {
      text: '$timely.text', words: '$timely.words', savedAt: '$timely.savedAt', revision: '$timely.revision',
      submittedAt: { $toDate: +event.submissionEndsAt }, kind: 'automatic',
    } } }], { session });
    const pool = await freezeReviewPool({ ...event, finalizedAt: now }, now, session);
    if (event.pilotReview || event.automaticFlow) await openPilotReview({ ...event, ...pool, finalizedAt: now }, now, session);
    else await LiveWritingEvent.updateOne({ _id: event._id }, { $set: pool }, { session });
  }));
}

export async function closeLiveReview(id, now) {
  return mongoose.connection.transaction(async session => {
    const event = await loadLiveEvent(id, session);
    if (event.status !== 'reviewing' || !event.reviewEndsAt || now < event.reviewEndsAt) return;
    const closedAt = event.reviewEndsAt;
    await LiveWritingEvent.updateOne(eventFilter(event), {
      $set: { status: 'results_review', reviewClosedAt: closedAt }, $unset: { nextLiveActionAt: 1 },
      $inc: { revision: 1 }, $push: { history: { action: 'reviews_closed', at: closedAt, from: 'reviewing', to: 'results_review' } },
    }, { session });
    if (!event.reviewPoolAt) {
      const pool = await adoptLegacyReviewPool(event, closedAt, session);
      await LiveWritingEvent.updateOne({ _id: event._id }, { $set: pool }, { session });
    }
    await Review.updateMany({ event: event._id, status: { $in: activeReviewStatuses } },
      { $set: { status: 'expired', ...(event.contestPolicy && { communityOpen:false }) } }, { session });
  });
}

// The index and revision guard work across instances. Recover due stages after restart.
export async function runLiveWritingTick(now = new Date()) {
  if (!liveEnabled()) return;
  await processPilotStartNotices(now).catch(() => console.error('Atölye başlangıç bildirimi işlenemedi.'));
  await processWorkshopAnnouncements(now).catch(() => console.error('Atölye duyuru bildirimi işlenemedi.'));
  const due = await LiveWritingEvent.find({ ...activeOrganizationScope(), deletedAt: null, $or: [
    { nextLiveActionAt: { $lte: now } },
    { automaticFlow:true, writingStartedAt:{ $type:'date' }, emptySessionCheckedAt:null, status:{ $ne:'cancelled' },
      startsAt:{ $lte:new Date(+now - 4 * 60 * minute) }, ...workshopListDeadlineReached(now) },
    ...(workshopAdoptsLegacyFlow() ? [{ organizationKind:{ $in:['meetup','contest'] }, automaticFlow:{ $ne:true },
      announcedAt:{ $type:'date' }, writingStartedAt:null, status:{ $in:awaitingWriting },
      startsAt:{ $gt:now, $lte:new Date(+now + 60 * minute) } }] : []),
    { organizationKind: { $in: ['meetup', 'contest'] }, announcedAt: { $type:'date' }, writingStartedAt: null,
      status: { $in: awaitingWriting }, ...workshopListDeadlineReached(now) },
    { status: 'gathering', organizationKind: { $in: ['meetup', 'contest'] }, exercise: null },
    { pilotReview: { $ne: true }, status: 'reviewing', nextLiveActionAt: null, reviewEndsAt: { $lte: now } },
    { status: 'approved', nextLiveActionAt: null, startsAt: { $lte: new Date(+now + 60 * minute) } },
  ] }).select('_id').sort('nextLiveActionAt').limit(100).lean();
  const results = await Promise.allSettled(due.map(event => refreshLiveEvent(String(event._id), now)));
  if (results.some(result => result.status === 'rejected' && result.reason?.status !== 409)) console.error('Canlı yazı aşaması güncellenemedi.');
}

export function startLiveWritingWorker() {
  let pending;
  const tick = () => {
    if (pending) return;
    pending = runLiveWritingTick().catch(() => console.error('Canlı yazı zaman çizelgesi okunamadı.'))
      .finally(() => { pending = undefined; });
  };
  const timer = setInterval(tick, 5_000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await pending; };
}
