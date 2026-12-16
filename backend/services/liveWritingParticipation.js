import mongoose from 'mongoose';
import { LiveWritingArchiveAccess, LiveWritingModerator, LiveWritingModerationCase } from '../models/LiveWritingAdministration.js';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import {
  LiveWritingCommand as Command, LiveWritingInvitation as Invitation, LiveWritingParticipant as Participant,
} from '../models/LiveWritingParticipation.js';
import { lockActiveAccount } from './accountWrites.js';
import { balancedLiveWritingGroups, eventBuckets, isWorkshopFeedAnnouncement, workshopHasClosed } from '../../shared/liveWritingEvents.js';
import { constructiveReviewNotice, contestCommunityNotice } from '../../shared/liveWritingOrganization.js';
import { gatheringClosesAt, gatheringOpensAt, workshopListDeadline } from './liveWritingSchedule.js';
import { parseVisibility, readVisibility, sameVisibilityInput } from './liveWritingVisibility.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingSubmissionGate, LiveWritingSubmissionReceipt } from '../models/LiveWritingSubmissionReceipt.js';
import { LiveWritingAccess, LiveWritingResult, LiveWritingReview, LiveWritingResultVersion, LiveWritingReviewSignal } from '../models/LiveWritingReview.js';
import Notification from '../models/Notification.js';
import Achievement from '../models/LiveWritingAchievement.js';
import { LiveWritingSequence, prepareEventNumbers } from './liveWritingNumbers.js';
import { prepareHistoricalAchievements } from './liveWritingAchievementRecords.js';
import { leaderboardConsent, publicationNoticeVersion, readLeaderboardConsent } from './liveWritingVisibility.js';
import { publicExercise } from './liveWritingCatalog.js';
import { refreshLiveEvent, workshopAdoptsLegacyFlow } from './liveWritingTimeline.js';
import { writeWorkshopNotice } from './liveWritingSessionNotices.js';
import { activeOrganizationScope, isolatedLiveWritingTest, liveWritingEventsEnabled, liveWritingResultExtrasEnabled } from '../config/liveWritingEvents.js';
import { matchesReleaseIndex } from './databaseRelease.js';
import { prepareMeetupBetaPolicy } from './liveWritingMeetupBeta.js';

const minute = 60_000;
const seats = ['reserved', 'offered', 'confirmed'];
const registrationStates = ['announced', 'registration_open', 'approved'];
const roomStates = ['approved', 'gathering'];
const approvedStages = ['approved', ...eventBuckets.active.statuses, 'completed'];
const checkInStates = [...roomStates, 'writing', 'writing_paused'];
const roomOpensAt = event => event.gatheringOpenedAt ?? gatheringOpensAt(event);
export const canCheckIn = (event, row, at) => row?.status === 'confirmed' && !!event.approvedAt &&
  checkInStates.includes(event.status) && at >= roomOpensAt(event) && at <= gatheringClosesAt(event);
const pendingAssignedChange = (event, row, at) => !!row?.previousSession && event.status === 'draft' && event.startsAt > at;
export const canDeclineSession = (event, row, at) => !!row &&
  !event.automaticFlow &&
  (placementActive(event, at) || pendingAssignedChange(event,row,at) || (event.status === 'postponed' && event.startsAt > at)) &&
  (row.status === 'offered' || (row.status === 'reserved' && (!!row.previousSession || !!event.postponedFromStartsAt)));
export const fail = (status, message) => Object.assign(new Error(message), { status });
export const missing = () => fail(404, 'Etkinlik bulunamadı.');
export const publicEvents = { announcedAt: { $type: 'date' } };
export const eventSelect = '-exercise -scoring -history';
const transactionOptions = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' };
const queue = { queueOrder: 1 };
const pendingEventWrites = new Map();
export const scheduleVersion = event => event.scheduleVersion ?? 1;
export const validId = id => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);
export const validRequestId = id => typeof id === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id);

const indexPreparation = new WeakMap();
async function verifyManagedWorkshopIndexes(connection) {
  const sharedKeys = /^(workshopEvent$|liveWritingNoticeKey$|liveWritingSource\.)/;
  const models = Object.values(mongoose.models).filter(model =>
    model.modelName.startsWith('LiveWriting') || ['Feedback', 'Note', 'Notification'].includes(model.modelName));
  await Promise.all(models.map(async model => {
    const indexes = await connection.collection(model.collection.name).listIndexes({ maxTimeMS: 5000 }).toArray();
    const required = model.schema.indexes().filter(([key]) =>
      model.modelName.startsWith('LiveWriting') || Object.keys(key).some(field => sharedKeys.test(field)));
    if (required.some(index => !indexes.some(installed => matchesReleaseIndex(installed, index))) ||
        (model === LiveWritingResult && indexes.some(index => index.unique && Object.keys(index.key).join() === 'event,submission'))) {
      throw new Error('Atölye indeksleri hazır değil.');
    }
  }));
}

export function prepareLiveWritingIndexes() {
  const connection = mongoose.connection.db;
  if (!indexPreparation.has(connection)) {
    const prepare = async () => {
      if (!isolatedLiveWritingTest()) return verifyManagedWorkshopIndexes(connection);
      await Promise.all([
        LiveWritingEvent, Participant, Command, Invitation, LiveWritingText, LiveWritingAccess,
        LiveWritingResult, LiveWritingReview, LiveWritingResultVersion, LiveWritingReviewSignal, LiveWritingSequence, Achievement, Notification,
        LiveWritingArchiveAccess, LiveWritingModerator, LiveWritingModerationCase,
        LiveWritingSubmissionGate, LiveWritingSubmissionReceipt,
      ].map(model => model.init()));
      const indexes = await LiveWritingResult.collection.indexes();
      const versioned = indexes.some(index => index.unique && Object.keys(index.key).join() === 'event,submission,version');
      if (!versioned) await LiveWritingResult.collection.createIndex({ event: 1, submission: 1, version: 1 }, { unique: true });
      const legacy = indexes.find(index => index.unique && Object.keys(index.key).join() === 'event,submission');
      if (legacy) await LiveWritingResult.collection.dropIndex(legacy.name).catch(error => {
        if (error.code !== 27) throw error;
      });
      await prepareEventNumbers();
      await prepareMeetupBetaPolicy();
      if (liveWritingResultExtrasEnabled()) await prepareHistoricalAchievements();
    };
    indexPreparation.set(connection, prepare().catch(error => { indexPreparation.delete(connection); throw error; }));
  }
  return indexPreparation.get(connection);
}

export async function requireManagedWorkshopStorage(_req, res, next) {
  if (!isolatedLiveWritingTest()) {
    try { await prepareLiveWritingIndexes(); }
    catch { return res.status(503).json({ message: 'Canlı Yazı Atölyesi şu anda hazır değil.' }); }
  }
  return next();
}

export function eventFilter(id, scope = {}) {
  if (!validId(id)) throw missing();
  return { _id: id, deletedAt: null, ...scope };
}

// Take the event write lock before reading participant rows. Concurrent writers
// retry their full transaction against a fresh snapshot after a write conflict.
export async function lockEvent(id, session, scope, projection) {
  const event = await LiveWritingEvent.findOneAndUpdate(eventFilter(id, scope), { $inc: { participationVersion: 1 } },
    { session, new: true, timestamps: false }).select(projection || '').lean();
  if (!event) throw missing();
  return event;
}

export async function queueLiveEventWrite(id, task) {
  if (!validId(id)) throw missing();
  // Queue same-event writes before opening transactions on this instance. The
  // MongoDB write lock still orders commits across server instances and workers.
  const key = id.toLowerCase();
  const previous = pendingEventWrites.get(key) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(task);
  pendingEventWrites.set(key, pending);
  try { return await pending; }
  finally { if (pendingEventWrites.get(key) === pending) pendingEventWrites.delete(key); }
}

export function mutateEvent(id, task, { now, scope, user, project = user ? eventSelect : undefined } = {}) {
  return queueLiveEventWrite(id, async () => {
    await prepareLiveWritingIndexes();
    return mongoose.connection.transaction(async session => {
      if (user) await lockActiveAccount(user, session);
      const event = await lockEvent(id, session, scope, project);
      return task(event, session, now ?? new Date());
    }, transactionOptions);
  });
}

function registrationOpen(event, now) {
  return Boolean(event.announcedAt && (registrationStates.includes(event.status) || (event.automaticFlow && event.status === 'gathering')) && !event.registrationClosedAt &&
    now >= event.registrationOpensAt && now < event.registrationClosesAt && now < event.startsAt);
}

function placementActive(event, now) {
  return ['announced', 'registration_open', 'approval_pending', ...roomStates].includes(event.status) && now < event.startsAt;
}

const canWithdrawFrom = (event, row, at) => placementActive(event, at) ||
  (event.status === 'postponed' && at < event.startsAt) || pendingAssignedChange(event, row, at);

function confirmedEvent(event) {
  return Boolean(event.approvedAt && roomStates.includes(event.status));
}

const canReconcile = (event, now) => event.announcedAt &&
  (placementActive(event, now) || (event.approvedAt && approvedStages.includes(event.status)));

function canConfirm(event, now) {
  return !event.automaticFlow && confirmedEvent(event) && !!event.confirmation && now >= event.confirmation.opensAt && now < event.confirmation.closesAt;
}

const eventRows = event => ({ event: event._id });
const occupied = event => ({ ...eventRows(event), status: { $in: seats } });
export const committedSeats = (event, session) => Participant.countDocuments(occupied(event)).session(session);

export async function reconcileSeats(event, session, now) {
  if (!canReconcile(event, now)) return 0;
  const filter = eventRows(event);
  if (event.automaticFlow) {
    if (!placementActive(event, now)) return 0;
    const available = Math.max(0, event.settings.totalCapacity - await committedSeats(event, session));
    const waitlisted = available ? await Participant.find({ ...filter, status: 'waitlisted' }).sort(queue)
      .limit(available).select('_id user joinCount').session(session).lean() : [];
    if (!waitlisted.length) return 0;
    const promoted = await Participant.updateMany({ _id: { $in: waitlisted.map(row => row._id) } }, {
      $set: { status: 'confirmed', statusChangedAt: now, confirmedAt: now },
    }, { session });
    for (const row of waitlisted) await writeWorkshopNotice(event, [row.user], 'confirmed',
      `${event._id}:confirmed:${scheduleVersion(event)}:${row._id}:${row.joinCount}`, now, session);
    return promoted.modifiedCount;
  }
  const approval = event.approvedAt && event.confirmation;
  let nextDeadline = approval && now < approval.closesAt ? approval.closesAt : null;
  if (approval && now >= approval.closesAt) {
    await Participant.updateMany({ ...filter, status: 'reserved' },
      { $set: { status: 'expired', statusChangedAt: approval.closesAt } }, { session });
  }
  await Participant.updateMany({ ...filter, status: 'offered', offerExpiresAt: { $lte: now } },
    [{ $set: { status: 'expired', statusChangedAt: '$offerExpiresAt' } }], { session });

  const available = event.settings.totalCapacity - await committedSeats(event, session);
  let moved = 0;
  if (available > 0 && placementActive(event, now)) {
    const next = await Participant.find({ ...filter, status: 'waitlisted' }).sort(queue)
      .limit(available).select('_id user offerVersion').session(session).lean();
    if (next.length) {
      const offer = approval && now >= approval.opensAt;
      const offerExpiresAt = new Date(Math.min(+event.startsAt, +now + (approval?.offerMinutes ?? 30) * minute));
      const transition = offer
        ? { $set: { status: 'offered', statusChangedAt: now, offerExpiresAt }, $inc: { offerVersion: 1 } }
        : { $set: { status: 'reserved', statusChangedAt: now } };
      const result = await Participant.updateMany({ _id: { $in: next.map(row => row._id) } }, transition, { session });
      moved = result.modifiedCount;
      if (offer && event.organizationKind && event.announcedAt) for (const row of next) {
        await writeWorkshopNotice(event, [row.user], 'offer', `${event._id}:offer:${row._id}:${(row.offerVersion ?? 0) + 1}`, now, session);
      }
    }
  }
  const earliest = await Participant.findOne({ ...filter, status: 'offered' }).sort('offerExpiresAt')
    .select('offerExpiresAt').session(session).lean();
  if (earliest && (!nextDeadline || earliest.offerExpiresAt < nextDeadline)) nextDeadline = earliest.offerExpiresAt;
  // A read only needs to take the lock when a deadline or account erasure made
  // the materialized statuses stale.
  if (+event.reconcileAt !== +nextDeadline) {
    await LiveWritingEvent.updateOne({ _id: event._id }, { $set: { reconcileAt: nextDeadline } }, { session, timestamps: false });
    event.reconcileAt = nextDeadline;
  }
  return moved;
}

export async function readParticipationSnapshot(id, reader, { scope, project, now } = {}) {
  await prepareLiveWritingIndexes();
  return mongoose.connection.transaction(async session => {
    let event = await LiveWritingEvent.findOne(eventFilter(id, scope)).select(project || '').session(session).lean();
    if (!event) throw missing();
    const at = now ?? new Date();
    if (event.reconcileAt && event.reconcileAt <= at && canReconcile(event, at)) {
      event = await lockEvent(id, session, scope, project);
      await reconcileSeats(event, session, at);
    }
    return reader(event, session, at);
  }, transactionOptions);
}

export function startLiveWritingParticipationWorker() {
  let running;
  const interval = setInterval(() => {
    if (running || !liveWritingEventsEnabled()) return;
    running = (async () => {
      const now = new Date();
      const due = await LiveWritingEvent.find({
        ...publicEvents, ...activeOrganizationScope(), deletedAt: null, reconcileAt: { $type: 'date', $lte: now },
        $or: [{ status: { $in: approvedStages } }, { status: { $in: [...registrationStates, 'approval_pending'] }, startsAt: { $gt: now } }],
      }).sort({ reconcileAt: 1, _id: 1 }).limit(50).select('_id').lean();
      for (const { _id } of due) {
        try {
          await readParticipationSnapshot(String(_id), () => undefined, { scope: publicEvents, project: eventSelect });
        } catch (error) {
          if (error.status !== 404) console.error('Canlı yazı katılım süresi güncellenemedi.', error.name);
        }
      }
    })().catch(error => console.error('Canlı yazı katılım süreleri okunamadı.', error.name))
      .finally(() => { running = undefined; });
  }, 15_000);
  interval.unref();
  return async () => { clearInterval(interval); await running; };
}

export async function participationStats(event, session, now) {
  const groups = await Participant.aggregate([
    { $match: eventRows(event) },
    { $group: { _id: '$status', count: { $sum: 1 }, attendance: { $sum: { $cond: ['$attendance.at', 1, 0] } } } },
  ]).session(session);
  const counts = Object.fromEntries(groups.map(group => [group._id, group.count]));
  const totalApplications = groups.reduce((sum, group) => sum + group.count, 0);
  const withdrawn = counts.withdrawn ?? 0;
  const confirmed = counts.confirmed ?? 0;
  const attendance = groups.reduce((sum, group) => sum + group.attendance, 0);
  const committed = seats.reduce((sum, status) => sum + (counts[status] ?? 0), 0);
  const estimatedGroups = balancedLiveWritingGroups(committed, event.settings.groupCapacity ?? 15);
  const eligibleAttendance = !!event.approvedAt && event.status !== 'cancelled' && now >= roomOpensAt(event);
  return {
    totalApplications, activeApplications: totalApplications - withdrawn, committed,
    capacity: event.settings.totalCapacity, reserved: counts.reserved ?? 0, offered: counts.offered ?? 0,
    confirmed, withdrawn, waitlisted: counts.waitlisted ?? 0, expired: counts.expired ?? 0,
    attendance, notCheckedIn: eligibleAttendance ? confirmed - attendance : null,
    noShow: eligibleAttendance && now > gatheringClosesAt(event) ? confirmed - attendance : null,
    estimatedGroups, recommendedMinimum: event.settings.recommendedMinimumParticipants ?? 6,
    belowRecommendedMinimum: committed < (event.settings.recommendedMinimumParticipants ?? 6),
  };
}

export function attendanceStatus(event, row, now) {
  if (row.attendance) return row.attendance.kind;
  if (row.status !== 'confirmed' || !event.approvedAt || event.status === 'cancelled') return 'ineligible';
  return now > gatheringClosesAt(event) ? 'no_show' : 'pending';
}

export async function ownParticipation(event, row, session, now, includeQueue = true) {
  if (!row) return null;
  const { status, firstRequestedAt, firstQueueOrder, requestedAt, statusChangedAt, withdrawnAt,
    confirmedAt, attendance, offerExpiresAt, offerVersion, joinCount } = row;
  const waitlistPosition = includeQueue && status === 'waitlisted' ? 1 + await Participant.countDocuments({
    ...eventRows(event), status: 'waitlisted', queueOrder: { $lt: row.queueOrder },
  }).session(session) : null;
  return {
    status, firstRequestedAt, firstQueueOrder, requestedAt, statusChangedAt, withdrawnAt: withdrawnAt ?? null,
    visibility: readVisibility(row), leaderboardConsent: readLeaderboardConsent(row, event),
    requestedSession: row.requestedSession ? String(row.requestedSession) : null,
    confirmedAt: confirmedAt ?? null, attendance: attendance ?? null, attendanceStatus: attendanceStatus(event, row, now),
    ...(includeQueue && { waitlistPosition }), joinCount,
    canDecline: canDeclineSession(event, row, now),
    offer: status === 'offered' ? { expiresAt: offerExpiresAt, version: offerVersion } : null,
    canWithdraw: status !== 'withdrawn' && canWithdrawFrom(event, row, now),
    canConfirm: !event.automaticFlow && ((status === 'reserved' && canConfirm(event, now)) ||
      (status === 'offered' && confirmedEvent(event) && now < offerExpiresAt && now < event.startsAt)),
    confirmationDeadline: !event.automaticFlow && status === 'reserved' && confirmedEvent(event) ? event.confirmation?.closesAt ?? null : null,
  };
}

export function announcement(event, stats, now, admin = false) {
  const { _id, name, shortDescription, description, startsAt, timeZone, status, type, publicCategory, publicLevel } = event;
  const { writingMinutes, gatheringMinutes, submissionGraceMinutes, reviewMinutes } = event.settings;
  return {
    id: String(_id), eventNumber: event.eventNumber, name, shortDescription, description, startsAt, timeZone, status, type,
    organizationKind: event.organizationKind, seriesNumber: event.seriesNumber, sessionNumber: event.sessionNumber,
    ...(event.automaticFlow && { automaticFlow: true }),
    parentEvent: event.parentEvent ? String(event.parentEvent) : null, beta: event.beta === true, exercise: publicExercise(event),
    rankingEnabled: event.organizationKind === 'meetup' ? false : event.rankingEnabled,
    trophyEnabled: event.organizationKind === 'contest' && event.trophyEnabled === true,
    criterionAwardsEnabled: event.organizationKind === 'contest' && event.criterionAwardsEnabled === true,
    requiresPublicationConsent: !!event.organizationKind && !event.automaticFlow, publicationNoticeVersion: publicationNoticeVersion(event),
    ...(event.contestPolicy && { contestCommunityNoticeVersion:contestCommunityNotice.version }),
    ...(event.organizationKind && { constructiveNoticeVersion: constructiveReviewNotice.version }),
    category: publicCategory || null, level: publicLevel || null, pinned: true, scheduleVersion: scheduleVersion(event),
    writingMinutes, reviewMinutes, estimatedMinutes: gatheringMinutes + writingMinutes + submissionGraceMinutes + reviewMinutes,
    activeApplications: stats.activeApplications,
    ...(admin && { totalApplications: stats.totalApplications, capacity: stats.capacity,
      committed: stats.committed, confirmed: stats.confirmed, waitlisted: stats.waitlisted }),
    approved: Boolean(event.approvedAt && !['postponed', 'cancelled'].includes(status)),
    registration: {
      open: registrationOpen(event, now), opensAt: event.registrationOpensAt, closesAt: event.registrationClosesAt,
      closedAt: event.registrationClosedAt ?? null, priorityUntil: event.priorityUntil ?? null,
      ...(admin && { full: stats.committed >= stats.capacity }), placement: 'first_come',
    },
    confirmation: {
      opensAt: event.confirmation?.opensAt ?? null, closesAt: event.confirmation?.closesAt ?? null,
      open: canConfirm(event, now), offerMinutes: event.confirmation?.offerMinutes ?? null, offersEndBy: startsAt,
    },
    room: {
      opensAt: roomOpensAt(event), closesAt: gatheringClosesAt(event),
      open: Boolean(event.approvedAt && checkInStates.includes(status) && now >= roomOpensAt(event) && now <= gatheringClosesAt(event)),
    },
  };
}

export async function memberAnnouncement(event, user, session, now) {
  const series = event.parentEvent ?? event._id;
  const filter = { ...eventRows(event), user };
  const row = user ? await Participant.findOne(event.organizationKind && !event.parentEvent ? { seriesEvent: series, user } : filter).session(session).lean() : null;
  if (workshopHasClosed(event.status) && (!row || row.status === 'withdrawn')) throw missing();
  const assigned = row && String(row.event) !== String(event._id)
    ? await LiveWritingEvent.findById(row.event).select('-scoring -history').session(session).lean() : event;
  const participation = await ownParticipation(assigned ?? event, row, session, now);
  const activeApplications = await Participant.countDocuments({
    ...(event.organizationKind ? { seriesEvent: series } : eventRows(event)), status: { $ne: 'withdrawn' },
  }).session(session);
  const priority = event.priorityUntil > now;
  const invited = !!user && !!event.followUpFrom && !!await Invitation.exists(filter).session(session);
  const item = announcement(event, { activeApplications }, now);
  if (workshopHasClosed(event.status) || ((event.parentEvent || event.sessionSequence > 1) && !(row?.status === 'confirmed' && String(row.event) === String(event._id)))) {
    item.exercise = null;
  }
  const canJoin = !event.parentEvent && item.registration.open && (!priority || invited) && (!participation || participation.status === 'withdrawn');
  const action = participation?.canConfirm ? (participation.offer ? 'accept_offer' : 'confirm')
    : canJoin ? 'join'
      : null;
  const sessions = event.organizationKind && !event.parentEvent ? await LiveWritingEvent.find({
    parentEvent: event._id, deletedAt: null, announcedAt: { $type: 'date' }, status: { $in: roomStates },
  }).select('sessionNumber startsAt timeZone status settings.writingMinutes settings.reviewMinutes').sort('startsAt').limit(20).session(session).lean() : [];
  const slot = value => ({ id: String(value._id), number: value.sessionNumber ?? 1, startsAt: value.startsAt,
    timeZone: value.timeZone, status: value.status, writingMinutes: value.settings.writingMinutes, reviewMinutes: value.settings.reviewMinutes });
  return { ...item, ...(row && assigned && { assignedSession: { ...slot(assigned), scheduleVersion: scheduleVersion(assigned),
    exercise: !workshopHasClosed(assigned.status) && (row.status === 'confirmed' || (!assigned.parentEvent && !(assigned.sessionSequence > 1)))
      ? publicExercise(assigned) : null } }),
    sessions: [slot(event), ...sessions.map(slot)], participation, action, priorityInvitation: invited };
}

export async function listAnnouncements(user, now = new Date(), page = 1) {
  const limit = 25;
  const activeStages = ['announced', 'registration_open', 'approval_pending', ...roomStates, 'postponed','writing','writing_paused','submission','reviewing','review_paused'];
  const rows = await LiveWritingEvent.aggregate([
    { $match: { ...publicEvents, ...activeOrganizationScope(), deletedAt: null, status: { $in: activeStages }, $or: [
      { startsAt: { $gte: new Date(+now - 30 * minute) } }, { status: { $in: ['writing','writing_paused','submission','reviewing','review_paused'] } },
    ] } },
    { $group: { _id: { $ifNull: ['$parentEvent','$_id'] }, startsAt: { $min: '$startsAt' } } },
    { $sort: { startsAt: 1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit + 1 },
  ]);
  const items = [];
  for (const row of rows.slice(0, limit)) {
    try {
      await refreshLiveEvent(String(row._id), now);
      const item = await readParticipationSnapshot(String(row._id), (event, session, at) =>
        workshopHasClosed(event.status) || (event.organizationKind && at >= workshopListDeadline(event))
          ? null : memberAnnouncement(event, user, session, at),
      { scope: publicEvents, project: '-scoring -history', now });
      if (item && isWorkshopFeedAnnouncement(item)) items.push(item);
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  return { items, nextPage: rows.length > limit ? page + 1 : null };
}

async function join(event, filter, row, session, now, visibility, consent, communityVersion) {
  if (row && row.status !== 'withdrawn') return false;
  if (event.parentEvent) throw fail(409, 'Başvuruyu ana etkinlik duyurusundan yapın.');
  if (!registrationOpen(event, now)) throw fail(409, 'Katılım isteği toplama süresi kapalı.');
  if (event.organizationKind && !event.automaticFlow && consent !== true) throw fail(400, 'Başvuru için etkinlik yayım iznini işaretleyin.');
  if (event.priorityUntil > now && !await Invitation.exists(filter).session(session)) {
    throw fail(409, 'Öncelikli başvuru süresi devam ediyor.');
  }
  const sequence = await LiveWritingEvent.findByIdAndUpdate(event._id, { $inc: { queueSequence: 1 }, $set: { hasActivity: true } },
    { new: true, session, timestamps: false }).select('queueSequence').lean();
  const currentConsent = readLeaderboardConsent(row, event);
  const fields = { status: 'waitlisted', requestedAt: now, statusChangedAt: now, queueOrder: sequence.queueSequence,
    visibility: { ...readVisibility(row), ...visibility },
    ...(event.organizationKind && { seriesEvent: event._id,
      constructiveAgreement: { noticeVersion: constructiveReviewNotice.version, acceptedAt: now } }),
    ...(consent !== undefined && (!currentConsent.changedAt || consent !== currentConsent.allowed || currentConsent.noticeVersion !== publicationNoticeVersion(event)) &&
      { leaderboardConsent: leaderboardConsent(consent, now, publicationNoticeVersion(event)) }) };
  await Participant.updateOne(filter, {
    $set: { ...fields, ...(event.contestPolicy && communityVersion && { contestCommunityConsent:now }) }, $inc: { joinCount: 1 },
    $unset: { confirmedAt: 1, offerExpiresAt: 1, withdrawnAt: 1, declinedSessionAt: 1, previousSession: 1,
      ...(event.contestPolicy && !communityVersion && { contestCommunityConsent:1 }) },
    $setOnInsert: { firstRequestedAt: now, firstQueueOrder: fields.queueOrder },
  }, { session, upsert: true, runValidators: true });
  return true;
}

async function applyCommand(event, action, body, filter, row, session, now, visibility, consent) {
  const assignedDraftChange = ['withdraw','decline-session'].includes(action) && pendingAssignedChange(event,row,now);
  if (workshopHasClosed(event.status) || (event.status === 'draft' && !assignedDraftChange)) throw fail(409, 'Etkinlik katılıma kapalı.');
  if (action === 'join') return join(event, filter, row, session, now, visibility, consent, body.contestCommunityVersion);
  if (action === 'decline-session') {
    if (row?.declinedSessionAt && row.status === 'expired') return false;
    if (!canDeclineSession(event, row, now)) throw fail(409, 'Reddedilebilecek güncel bir oturum bulunamadı.');
    await Participant.updateOne(filter, { $set: { status:'expired', statusChangedAt:now, declinedSessionAt:now },
      $unset: { offerExpiresAt:1, requestedSession:1 } }, { session });
    return true;
  }
  if (action === 'withdraw') {
    if (!row || row.status === 'withdrawn') return false;
    if (!canWithdrawFrom(event, row, now)) {
      throw fail(409, 'Etkinlik başladıktan sonra katılım isteği geri çekilemez.');
    }
    await Participant.updateOne(filter, { $set: { status: 'withdrawn', statusChangedAt: now, withdrawnAt: now },
      $unset: { offerExpiresAt: 1, confirmedAt: 1, attendance: 1, lastSeenAt: 1, roomEnteredAt: 1 } }, { session });
    return true;
  }
  if (action === 'confirm') {
    if (row?.status === 'confirmed') return false;
    const reserved = row?.status === 'reserved' && canConfirm(event, now) && body.offerVersion == null;
    const offered = row?.status === 'offered' && confirmedEvent(event) && body.offerVersion === row.offerVersion && now < row.offerExpiresAt;
    if (!(reserved || offered) || now >= event.startsAt) throw fail(409, 'Geçerli bir kesin katılım onayı veya yer teklifi bulunamadı.');
    await Participant.updateOne(filter, { $set: { status: 'confirmed', statusChangedAt: now, confirmedAt: now },
      $unset: { offerExpiresAt: 1 } }, { session });
    await writeWorkshopNotice(event, [row.user], 'confirmed',
      `${event._id}:confirmed:${scheduleVersion(event)}:${row.joinCount}:${row.offerVersion ?? 0}`, now, session);
    if (event.pilotReview && +event.startsAt - +now <= 10 * minute) {
      await writeWorkshopNotice(event, [row.user], 'start_soon', `${event._id}:start_soon:${scheduleVersion(event)}`, now, session);
    }
    return true;
  }
  if (row?.attendance) return false;
  if (action !== 'check-in' || !canCheckIn(event, row, now)) throw fail(409, 'Yoklama bu oturum için şu anda açık değil.');
  await Participant.updateOne(filter, { $set: { attendance: { at: now, kind: now > event.startsAt ? 'late' : 'on_time' } } }, { session });
  return true;
}

export async function participantCommand(id, user, action, body, now) {
  if (!validRequestId(body?.requestId) || !Number.isSafeInteger(body.scheduleVersion) || body.scheduleVersion < 1 ||
      (body.offerVersion != null && (!Number.isSafeInteger(body.offerVersion) || body.offerVersion < 1 || action !== 'confirm'))) {
    throw fail(400, 'Geçerli bir istek kimliği ve etkinlik takvimi sürümü gerekli.');
  }
  const visibility = body.visibility === undefined ? undefined : parseVisibility(body.visibility);
  if (body.visibility !== undefined && (action !== 'join' || !visibility)) throw fail(400, 'Görünürlük tercihleri geçersiz.');
  const consent = body.leaderboardConsent;
  if (consent !== undefined && (action !== 'join' || typeof consent !== 'boolean')) throw fail(400, 'Lider tablosu paylaşım izni geçersiz.');
  if (body.constructiveNoticeVersion !== undefined &&
      (action !== 'join' || body.constructiveNoticeVersion !== constructiveReviewNotice.version)) {
    throw fail(400, 'Yapıcı değerlendirme onayı geçersiz.');
  }
  const requestId = body.requestId.toLowerCase();
  if (workshopAdoptsLegacyFlow()) await refreshLiveEvent(id, now);
  return mutateEvent(id, async (event, session, at) => {
    if (body.contestCommunityVersion !== undefined && (action !== 'join' || !event.contestPolicy || body.contestCommunityVersion !== contestCommunityNotice.version)) {
      throw fail(400, 'Topluluk değerlendirmesi izni geçersiz.');
    }
    const filter = { ...eventRows(event), user };
    const previous = await Command.findOne({ ...filter, requestId }).session(session).lean();
    if (previous && (previous.action !== action || previous.scheduleVersion !== body.scheduleVersion ||
        !sameVisibilityInput(previous.visibility, visibility) ||
        previous.leaderboardConsent !== consent ||
        previous.publicationNoticeVersion !== body.publicationNoticeVersion ||
        previous.constructiveNoticeVersion !== body.constructiveNoticeVersion ||
        previous.contestCommunityVersion !== body.contestCommunityVersion ||
        (previous.offerVersion ?? null) !== (body.offerVersion ?? null))) throw fail(409, 'İstek kimliği daha önce kullanıldı.');
    if (action === 'join' && event.organizationKind) {
      if (event.parentEvent) throw fail(409, 'Başvuruyu ana etkinlik duyurusundan yapın.');
      const other = await Participant.findOne({ seriesEvent: event._id, user, event: { $ne: event._id } }).session(session).lean();
      if (other) {
        if (!previous) throw fail(409, 'Bu etkinlik için mevcut oturumunuzu kullanın.');
        const assigned = await LiveWritingEvent.findById(other.event).select(eventSelect).session(session).lean();
        if (!assigned) throw missing();
        return { participation: await ownParticipation(assigned, other, session, at), scheduleVersion: scheduleVersion(assigned) };
      }
    }
    if (!previous && scheduleVersion(event) !== body.scheduleVersion) throw fail(409, 'Etkinlik takvimi değişti. Güncel bilgileri açın.');
    if (!previous && action === 'join' && event.organizationKind && (!event.automaticFlow || consent === true) &&
        body.publicationNoticeVersion !== publicationNoticeVersion(event)) {
      throw fail(400, 'Güncel etkinlik yayım iznini onaylayın.');
    }
    if (!previous && action === 'join' && event.organizationKind && body.constructiveNoticeVersion !== constructiveReviewNotice.version) {
      throw fail(400, 'Güncel yapıcı değerlendirme ilkelerini onaylayın.');
    }
    await reconcileSeats(event, session, at);
    let row = await Participant.findOne(filter).session(session).lean();
    if (!previous) {
      const from = row?.status;
      const effect = await applyCommand(event, action, body, filter, row, session, at, visibility, consent);
      if (effect) {
        await reconcileSeats(event, session, at);
        row = await Participant.findOne(filter).session(session).lean();
      }
      await Command.create([{ ...filter, requestId, action, scheduleVersion: body.scheduleVersion,
        offerVersion: body.offerVersion, visibility, leaderboardConsent: consent, publicationNoticeVersion: body.publicationNoticeVersion,
        constructiveNoticeVersion: body.constructiveNoticeVersion, contestCommunityVersion:body.contestCommunityVersion,
        at, from, to: row?.status, attendanceKind: row?.attendance?.kind, effect }], { session });
    }
    return { participation: await ownParticipation(event, row, session, at), scheduleVersion: scheduleVersion(event) };
  }, { now, scope: { ...publicEvents, ...activeOrganizationScope() }, user });
}

export async function resetParticipants(event, session, now) {
  const filter = { ...eventRows(event), status: { $ne: 'withdrawn' } };
  await Participant.updateMany(filter, { $set: { status: 'waitlisted', statusChangedAt: now },
    $unset: { confirmedAt: 1, offerExpiresAt: 1, attendance: 1, lastSeenAt: 1, enteredWritingAt: 1, roomEnteredAt: 1,
      previousSession: 1, declinedSessionAt: 1 } }, { session });
  const first = await Participant.find(filter).sort(queue).limit(event.settings.totalCapacity).select('_id').session(session).lean();
  await Participant.updateMany({ _id: { $in: first.map(row => row._id) } }, { $set: { status: 'reserved', statusChangedAt: now } }, { session });
}

export async function eraseLiveWritingParticipation(people, session) {
  const events = await Participant.distinct('event', { user: people }).session(session);
  await LiveWritingEvent.updateMany({ _id: { $in: events } }, { $set: { reconcileAt: new Date() }, $inc: { participationVersion: 1 } },
    { session, timestamps: false });
  await Participant.deleteMany({ user: people }, { session });
  await LiveWritingSubmissionReceipt.deleteMany({ user: people }, { session });
  await Invitation.deleteMany({ user: people }, { session });
  await Command.deleteMany({ user: people }, { session });
  await LiveWritingAccess.updateMany({ subjects: people }, { $pull: { subjects: people } }, { session });
  const submissions = await LiveWritingText.distinct('_id', { user: people }).session(session);
  const reviews = await LiveWritingReview.distinct('_id', { $or: [{ reviewer: people }, { submission: { $in: submissions } }] }).session(session);
  await LiveWritingArchiveAccess.updateMany({ admin: people }, { $unset: { admin: 1 } }, { session });
  await LiveWritingModerator.deleteMany({ user: people }, { session });
  await LiveWritingModerationCase.deleteMany({ review: { $in: reviews } }, { session });
  await LiveWritingModerationCase.updateMany({ assignedTo: people, status: 'reviewing' }, { $set: { status: 'open' } }, { session });
  await LiveWritingModerationCase.updateMany({ assignedTo: people }, { $unset: { assignedTo: 1 } }, { session });
  await LiveWritingModerationCase.updateMany({ 'history.by': people }, { $unset: { 'history.$[entry].by': 1 } },
    { session, arrayFilters: [{ 'entry.by': people }] });
  await LiveWritingEvent.updateMany({ 'history.subject': people }, { $unset: { 'history.$[entry].subject': 1 } },
    { session, arrayFilters: [{ 'entry.subject': people }], timestamps: false });
  await LiveWritingReview.deleteMany({ $or: [{ reviewer: people }, { submission: { $in: submissions } }] }, { session });
  await LiveWritingReviewSignal.deleteMany({ actor: people }, { session });
  await LiveWritingResult.deleteMany({ submission: { $in: submissions } }, { session });
  await Achievement.deleteMany({ user: people }, { session });
  await Notification.deleteMany({ liveWritingSubmission: { $in: submissions } }, { session });
  await LiveWritingText.deleteMany({ user: people }, { session });
}
