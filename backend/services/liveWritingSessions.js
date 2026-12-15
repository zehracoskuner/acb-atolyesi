import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { contestCapacity, numberSettings } from '../config/liveWritingEvents.js';
import { allocateEventNumber } from './liveWritingNumbers.js';
import { contentHash, eventExercise, exerciseRevealConfig, randomWorkshopExercise } from './liveWritingCatalog.js';
import { eventSelect, fail, lockEvent, mutateEvent, readParticipationSnapshot, reconcileSeats, validId, validRequestId }
  from './liveWritingParticipation.js';
import { confirmationSchedule, gatheringOpensAt, parseWorkshopLocalTime } from './liveWritingSchedule.js';
import { nextLiveAction } from './liveWritingTimeline.js';
import { removePilotStartReminder, writeWorkshopNotice } from './liveWritingSessionNotices.js';
import { requireArchiveScope, requireLiveWritingRole } from './liveWritingStaffAccess.js';
import { auditLiveWritingAccess } from './liveWritingAdminAccess.js';

const minute = 60000;
const maxSessions = 20;
const organizer = root => {
  if (!root.organizationKind || root.parentEvent) throw fail(409, 'Ana buluşmayı veya yarışmayı açın.');
};
const pending = (event, at) => event.startsAt > at && !event.writingStartedAt &&
  ['draft','announced','registration_open','approved','gathering','postponed'].includes(event.status);
const canMoveFrom = (event, at) => pending(event, at) || (event.status === 'cancelled' && !event.writingStartedAt);
const familyQuery = root => ({ deletedAt: null, $or: [{ _id: root._id }, { parentEvent: root._id }] });
const occupied = ['reserved','offered','confirmed'];
const key = value => String(value);
const scheduleStatus = (row, at) => ({
  id: key(row._id), number: row.sessionNumber ?? 1, status: row.status, timeZone: row.timeZone,
  startsAt: row.startsAt, endsAt: new Date(+row.startsAt +
    (row.settings.writingMinutes + row.settings.submissionGraceMinutes + row.settings.reviewMinutes) * minute),
  gathersAt: gatheringOpensAt(row), capacity: row.settings.totalCapacity, writingMinutes: row.settings.writingMinutes,
  reviewMinutes: row.settings.reviewMinutes, exerciseTitle: row.exercise?.title ?? null,
  assignable: pending(row, at) && row.confirmation?.closesAt > at,
});

export async function requireSeparatePilotSlot(event, session) {
  if (!event.pilotReview) return;
  const root = { _id: event.parentEvent ?? event._id };
  const siblings = await Event.find({ ...familyQuery(root), ...(event._id && { _id: { $ne: event._id } }),
    status: { $nin: ['cancelled','completed','results_published'] } }).select('startsAt settings status').session(session).lean();
  const slot = scheduleStatus(event, new Date());
  if (siblings.some(row => {
    const other = scheduleStatus(row, new Date());
    return slot.gathersAt < other.endsAt && slot.endsAt > other.gathersAt;
  })) throw fail(409, 'Aynı buluşmanın canlı oturumları çakışamaz. Toplanma ve değerlendirme süresi için ayrı saat seçin.');
}

export function readWorkshopSessions(id, admin, page = 1) {
  return readParticipationSnapshot(id, async (root, session, at) => {
    organizer(root);
    await requireLiveWritingRole(admin, 'admin', session);
    const events = await Event.find(familyQuery(root)).select('-history -scoring').sort('sessionNumber').session(session).lean();
    const grouping = await Participant.aggregate([{ $match: { seriesEvent: root._id, status: { $ne: 'withdrawn' } } },
      { $group: { _id: { event:'$event', status:'$status' }, count: { $sum: 1 }, attendance: { $sum: { $cond: ['$attendance.at',1,0] } } } }]).session(session);
    const slots = events.map(event => {
      const slot = scheduleStatus(event, at);
      const rows = grouping.filter(row => key(row._id.event) === slot.id);
      const counts = Object.fromEntries(rows.map(row => [row._id.status,row.count]));
      const used = occupied.reduce((sum,status) => sum + (counts[status] ?? 0),0);
      return { ...slot, confirmed: counts.confirmed ?? 0, waitlisted: counts.waitlisted ?? 0, free: Math.max(0, slot.capacity - used),
        pendingConfirmation: (counts.reserved ?? 0) + (counts.offered ?? 0), attendance: rows.reduce((sum,row) => sum + row.attendance,0) };
    });
    const active = slots.filter(slot => slot.status !== 'cancelled');
    const overlaps = active.flatMap((left,index) => active.slice(index+1).map(right => ({
      left:left.number, right:right.number, minutes: Math.max(0, (Math.min(+left.endsAt,+right.endsAt) - Math.max(+left.gathersAt,+right.gathersAt))/minute),
    })).filter(row => row.minutes > 0));
    const estimatedPeak = Math.max(0,...active.map(slot => active.reduce((sum,item) =>
      sum + (item.gathersAt <= slot.gathersAt && item.endsAt > slot.gathersAt ? item.capacity : 0),0)));
    const limit = 20;
    const visibleSlots = [];
    for (const room of events) {
      try { await requireArchiveScope(room, admin, session); visibleSlots.push(room._id); }
      catch (error) { if (error.status !== 403) throw error; }
    }
    const rows = await Participant.find({ seriesEvent: root._id, event: { $in: visibleSlots }, status: { $ne: 'withdrawn' } })
      .select('event user firstQueueOrder status attendance requestedSession').sort('firstQueueOrder _id')
      .skip((page-1)*limit).limit(limit+1).session(session).populate({ path:'user', select:'kullaniciAdi', options:{ session } }).lean();
    const candidates = slots.filter(slot => slot.assignable && slot.free > 0 && slot.id !== id).sort((a,b) => +a.startsAt - +b.startsAt);
    const offers = new Map(candidates.map(slot => [slot.id,slot.free]));
    const shown = rows.slice(0,limit);
    if (shown.length) await auditLiveWritingAccess(root._id, admin, 'participants', page, shown.map(row => row.user?._id).filter(Boolean), session);
    const people = shown.filter(row => row.user?._id).map(row => {
      const choice = !row.attendance?.at && ['waitlisted','expired'].includes(row.status) && candidates.find(slot =>
        slot.id !== key(row.event) && offers.get(slot.id) > 0 && (!row.requestedSession || key(row.requestedSession) === slot.id));
      if (choice) offers.set(choice.id,offers.get(choice.id)-1);
      return { user:key(row.user?._id), username:row.user?.kullaniciAdi, order:row.firstQueueOrder, status:row.status,
        session:key(row.event), requestedSession:row.requestedSession ? key(row.requestedSession) : null, suggestion:choice ? choice.id : null,
        movable:!row.attendance?.at && events.some(event => key(event._id) === key(row.event) && canMoveFrom(event,at)) };
    });
    return { slots, people, nextPage: rows.length > limit ? page+1 : null, overlaps, estimatedPeak,
      activeApplications: grouping.reduce((sum,row)=>sum+row.count,0), unassigned: grouping.filter(row =>
        key(row._id.event) === id && ['waitlisted','expired'].includes(row._id.status)).reduce((sum,row)=>sum+row.count,0) };
  });
}

export function createWorkshopSession(id, by, body) {
  if (!validRequestId(body?.requestId) || typeof body.startsAt !== 'string') {
    throw fail(400, 'Oturum tarihi ve istek kimliği gerekli.');
  }
  const requestHash = contentHash({ id, ...body });
  return mutateEvent(id, async (root, session, at) => {
    organizer(root);
    await requireLiveWritingRole(by, 'admin', session);
    const existing = await Event.findOne({ requestId: body.requestId }).select('+requestHash').session(session).lean();
    if (existing) {
      if (existing.requestHash !== requestHash || key(existing.createdBy) !== by || existing.deletedAt) throw fail(409, 'Oturum isteği daha önce kullanıldı.');
      return { id:key(existing._id),created:false };
    }
    const startsAt = /Z$|[+-]\d\d:\d\d$/.test(body.startsAt)
      ? new Date(body.startsAt) : parseWorkshopLocalTime(body.startsAt, root.timeZone);
    if (!Number.isFinite(+startsAt)) throw fail(400, 'Oturum saati geçersiz.');
    if (['cancelled','completed'].includes(root.status) || startsAt <= at ||
        await Event.exists({ ...familyQuery(root), startsAt, status: { $ne: 'cancelled' } }).session(session)) {
      throw fail(409, 'Farklı ve gelecekte bir oturum saati seçin.');
    }
    const number = (root.sessionSequence ?? 1) + 1;
    if (number > maxSessions) throw fail(409, 'Oturum sayısı sınırına ulaşıldı.');
    const settings = { ...root.settings };
    for (const field of ['writingMinutes','reviewMinutes','totalCapacity']) {
      const value = body[field] ?? settings[field];
      const { min } = numberSettings[field];
      const max = root.contestPolicy && field === 'totalCapacity' ? contestCapacity : numberSettings[field].max;
      if (!Number.isInteger(value) || value < min || value > max) throw fail(400, 'Oturum süresi veya kontenjanı geçersiz.');
      settings[field] = value;
    }
    const priorExercises = root.automaticFlow ? await Event.distinct('exercise.id', { ...familyQuery(root), deletedAt: null }).session(session) : [];
    const exercise = body.exerciseId || body.customExercise ? eventExercise({ ...body, organizationKind:root.organizationKind },at,root.exercise) :
      root.automaticFlow ? randomWorkshopExercise(at, priorExercises) : root.exercise;
    const status = root.automaticFlow && root.announcedAt ? 'approved' : 'draft';
    const event = { name:root.name, shortDescription:root.shortDescription, description:root.description, organizationKind:root.organizationKind,
      parentEvent:root._id, sessionNumber:number, seriesNumber:root.seriesNumber, type:root.type, scoring:root.scoring,
      beta:root.beta, betaExtended:root.betaExtended, pilotReview:root.pilotReview, welcomeMessage:root.welcomeMessage,
      contestPolicy:root.contestPolicy, contestSettings:root.contestSettings,
      rankingEnabled:root.rankingEnabled, trophyEnabled:root.trophyEnabled,
      criterionAwardsEnabled:root.criterionAwardsEnabled, timeZone:root.timeZone, startsAt, settings, exercise,
      registrationOpensAt:root.registrationOpensAt,
      registrationClosesAt:root.automaticFlow ? new Date(+startsAt - minute) : root.registrationClosesAt, announcedAt:root.announcedAt,
      ...(root.automaticFlow && { automaticFlow: true, resultThemeId: root.resultThemeId, ...(status === 'approved' && { approvedAt: at }) }),
      exerciseReveal:root.automaticFlow ? { mode: 'start' } : body.exerciseReveal ? exerciseRevealConfig(body.exerciseReveal,startsAt) :
        root.exerciseReveal?.mode === 'scheduled' ? { mode:'start' } : root.exerciseReveal,
      createdBy:by, requestId:body.requestId, requestHash, status,
      history:[{ action:'session_created',by,at,to:status }] };
    await requireSeparatePilotSlot(event, session);
    if (!root.automaticFlow) event.confirmation = confirmationSchedule(event,undefined,at);
    event.nextLiveActionAt = nextLiveAction(event);
    const [created] = await Event.create([{ ...event, eventNumber:await allocateEventNumber(session) }], { session });
    await Event.updateOne({ _id:root._id }, { $set:{ sessionSequence:number, hasActivity:true }, $push:{ history:{
      action:'session_created', by, at, reason:`Oturum ${number}`,
    } } },{session});
    return { id:key(created._id),created:true };
  });
}

export function transferWorkshopSession(id, by, body) {
  if (!validId(body?.user) || !validId(body?.from) || !validId(body?.target) || body.from === body.target ||
      (body.reason != null && (typeof body.reason !== 'string' || body.reason.length > 500))) throw fail(400, 'Oturumu ve katılımcıyı seçin.');
  return mutateEvent(id, async (root, session, at) => {
    organizer(root);
    await requireLiveWritingRole(by, 'admin', session);
    const rooms = new Map([[id,root]]);
    for (const slot of [body.from,body.target].filter(slot => slot !== id).sort()) rooms.set(slot, await lockEvent(slot,session,{parentEvent:root._id}));
    const source = rooms.get(body.from), target = rooms.get(body.target);
    if (!target.automaticFlow && !body.reason?.trim()) throw fail(400, 'Aktarım gerekçesi gerekli.');
    await requireArchiveScope(source, by, session);
    await requireArchiveScope(target, by, session);
    const row = await Participant.findOne({ seriesEvent:root._id,user:body.user }).session(session).lean();
    if (row && key(row.event) === body.target) return { changed:false };
    if (!row || key(row.event) !== body.from || row.status === 'withdrawn' || row.attendance?.at || !canMoveFrom(source,at) ||
        !pending(target,at) || target.confirmation?.closesAt <= at || await Text.exists({ event:source._id,user:body.user }).session(session)) {
      throw fail(409, 'Bu başvuru artık başka bir oturuma aktarılamaz.');
    }
    await reconcileSeats(target,session,at);
    const count = await Participant.countDocuments({ event:target._id,status:{ $in:occupied } }).session(session);
    if (count >= target.settings.totalCapacity) throw fail(409, 'Hedef oturumda boş yer yok.');
    await Participant.updateOne({ _id:row._id }, { $set:{ event:target._id,status:target.automaticFlow ? 'confirmed' : 'reserved',statusChangedAt:at,queueOrder:row.firstQueueOrder,
      ...(target.automaticFlow && { confirmedAt: at }),
      previousSession:{ startsAt:source.startsAt,timeZone:source.timeZone,number:source.sessionNumber ?? 1 } },
      $unset:{ ...(!target.automaticFlow && { confirmedAt: 1 }),offerExpiresAt:1,requestedSession:1,declinedSessionAt:1,roomEnteredAt:1,lastSeenAt:1 },$inc:{offerVersion:1} },{session});
    await Event.updateOne({ _id:target._id },{ $set:{ hasActivity:true }, $max:{ queueSequence:row.firstQueueOrder } },{session});
    await Event.updateOne({ _id:root._id },{ $push:{ history:{ action:'session_transfer',by,at,subject:body.user,
      from:String(source.sessionNumber ?? 1),to:String(target.sessionNumber),reason:body.reason?.trim() } } },{session});
    await reconcileSeats(source,session,at);
    await removePilotStartReminder(source, session, row.user);
    if (target.announcedAt) await writeWorkshopNotice(target,[row.user],target.automaticFlow ? 'rescheduled' : 'recheck',
      `${root._id}:transfer:${row._id}:${(row.offerVersion ?? 0) + 1}`,at,session);
    return { changed:true };
  });
}

export function requestWorkshopSession(id,user,body) {
  if (!validId(body?.target)) throw fail(400, 'Geçerli bir oturum seçin.');
  return mutateEvent(id,async (root,session,at)=>{
    organizer(root);
    const target = body.target === id ? root : await Event.findOne({parentEvent:root._id,_id:body.target,deletedAt:null}).select(eventSelect).session(session).lean();
    const row = await Participant.findOne({seriesEvent:root._id,user}).session(session).lean();
    const current = row && await Event.findById(row.event).select('startsAt status writingStartedAt').session(session).lean();
    if (!root.announcedAt || !target?.announcedAt || !['approved','gathering'].includes(target.status) ||
        !row || !current || !canMoveFrom(current,at) || !pending(target,at) ||
        row.attendance?.at || row.status === 'withdrawn' || key(row.event) === body.target) throw fail(409,'Oturum değişikliği şu anda istenemez.');
    await Participant.updateOne({_id:row._id},{$set:{requestedSession:target._id}},{session});
    return { requestedSession:body.target };
  },{user,project:''});
}
