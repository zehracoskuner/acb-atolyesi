import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import cookieParser from 'cookie-parser';
import User from '../models/User.js';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import Notification from '../models/Notification.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingAccess } from '../models/LiveWritingReview.js';
import { newTermsAcceptance } from '../config/terms.js';
import { createNativeSession, createWebSession } from '../services/authSession.js';
import memberRouter from '../routes/liveWritingEvents.js';
import adminRouter from '../routes/adminLiveWritingEvents.js';
import ensureAuth from '../middlewares/ensureAuth.js';
import requireRole from '../middlewares/requireRole.js';
import cookieOrigin from '../middlewares/cookieOrigin.js';
import { readCatalog } from '../services/liveWritingCatalog.js';
import { changeEventStatus, createEvent, editEvent, listParticipants, manageParticipation, prepareInvitations } from '../services/liveWritingEvents.js';
import { eraseLiveWritingParticipation, eventSelect, memberAnnouncement, participationStats, participantCommand, readParticipationSnapshot } from '../services/liveWritingParticipation.js';
import { createWorkshopSession, readWorkshopSessions, transferWorkshopSession } from '../services/liveWritingSessions.js';
import { completedMeetups, markSeriesCompleted } from '../services/liveWritingOrganization.js';
import { extendMeetupBetaTarget } from '../services/liveWritingMeetupBeta.js';
import { sendWorkshopSessionNotice } from '../services/liveWritingSessionNotices.js';
import { changeLeaderboardConsent } from '../services/liveWritingLeaderboard.js';
import { applyManualLiveChange, refreshLiveEvent } from '../services/liveWritingTimeline.js';

let replica, server, base, admin, users;
const path = '/live-writing-events';
const now = new Date('2030-12-11T14:00:00Z');
const at = value => new Date(`2030-12-11T${value}:00Z`);
const exerciseId = readCatalog().items[0].id;
const id = row => String(row._id);
const key = (scheduleVersion = 1, extra) => ({ requestId: randomUUID(), scheduleVersion, ...extra });
const config = (override = {}) => ({
  requestId: randomUUID(), name: 'Birlikte Yazıyoruz', shortDescription: 'İzole test duyurusu', type: 'scored', exerciseId,
  timeZone: 'UTC', startsAt: '2030-12-11T16:00', registrationOpensAt: '2030-12-11T14:01',
  registrationClosesAt: '2030-12-11T15:15', settings: { totalCapacity: 2 },
  confirmation: { opensAt: '2030-12-11T15:00', closesAt: '2030-12-11T15:20', offerMinutes: 10 },
  ...override,
});
const status = (event, action, extra = {}, time = now) => changeEventStatus(id(event), { revision: event.revision,
  action, reason: 'İzole test', ...extra }, id(admin), time);
const action = (event, name, extra = {}, time = now) => manageParticipation(id(event), { revision: event.revision,
  action: name, reason: 'İzole test', ...extra }, id(admin), time);
async function eventFixture(overrides) {
  const { item } = await createEvent(config(overrides), id(admin), now);
  return status(item, 'announce');
}
const command = (event, user, verb, time, body = key(event.scheduleVersion)) => participantCommand(id(event), id(user), verb, body, time);
const stats = (event, time) => readParticipationSnapshot(id(event), participationStats, { now: time, project: eventSelect });
const member = (event, user, time) => readParticipationSnapshot(id(event),
  (row, session, time) => memberAnnouncement(row, id(user), session, time), { now: time, project: eventSelect });

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', randomUUID().repeat(2));
  vi.stubEnv('CLIENT_URL', 'http://localhost:5173');
  vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14',
    downloadDir: fileURLToPath(new URL('../node_modules/.cache/mongodb-binaries', import.meta.url)) } });
  await mongoose.connect(replica.getUri(), { dbName: 'live_writing_participation_test' });
  [admin, ...users] = await User.create(Array.from({ length: 76 }, (_, index) => ({
    email: `live${index}@example.test`, kullaniciAdi: `Yazar${index}`, role: index ? 'user' : 'admin',
    profileComplete: true, birthYear: 1990, ...newTermsAcceptance(),
  })));
  const app = express();
  app.use(express.json(), cookieParser(), cookieOrigin);
  app.use(path, memberRouter);
  app.use(`/admin${path}`, ensureAuth, requireRole('admin'), adminRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, 60000);
afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await replica?.stop();
  vi.unstubAllEnvs();
});

it('numaraları, farklı oturumları, beta tamamlanmasını ve iki bağımsız onayı korur', async () => {
  const rootId = id(admin);
  const make = async extra => (await createEvent(config({ name: '', organizationKind: 'meetup', type: 'unscored', ...extra }), rootId, now)).item;
  const firstDraft = await make({ exerciseReveal: { mode:'offset', minutes:10 } });
  const contestDraft = await make({ organizationKind:'contest', type:'scored' });
  expect(firstDraft).toMatchObject({ name:'Birlikte Yazıyoruz', seriesNumber:1 });
  expect(contestDraft).toMatchObject({ name:'Kalem Ustaları', seriesNumber:1 });
  expect(firstDraft.eventNumber).not.toBe(contestDraft.eventNumber);
  const first = await status(firstDraft, 'announce');
  expect(first.beta).toBe(true);
  const joined = at('14:12');
  const version = 1;
  const applicant = users[20];
  const consent = { leaderboardConsent:true, publicationNoticeVersion:2, constructiveNoticeVersion:1, visibility:{ text:'username', feedback:'anonymous' } };
  await expect(command(first,applicant,'join',joined,key(version,{ ...consent, constructiveNoticeVersion:undefined }))).rejects.toMatchObject({ status:400 });
  await expect(command(first,applicant,'join',joined,key(version,{ ...consent, leaderboardConsent:false }))).rejects.toMatchObject({ status:400 });
  expect(await Participant.exists({ event:first._id, user:applicant._id })).toBeNull();
  await command(first, applicant, 'join', joined, key(version,consent));
  expect(await Participant.findOne({ event:first._id, user:applicant._id }).lean()).toMatchObject({
    visibility:consent.visibility, constructiveAgreement:{ noticeVersion:1, acceptedAt:joined },
    leaderboardConsent:{ allowed:true, noticeVersion:2, changedAt:joined },
  });
  await changeLeaderboardConsent(id(first),id(applicant),{ allowed:false, publicationNoticeVersion:2 });
  expect((await member(first,applicant,joined)).participation.leaderboardConsent.allowed).toBe(false);

  const { id: slotId } = await createWorkshopSession(id(first),rootId,{ requestId:randomUUID(),
    startsAt:'2030-12-11T16:30:00Z', writingMinutes:20, totalCapacity:7, exerciseId:readCatalog().items[1].id, exerciseReveal:{mode:'manual'} });
  const slot = await LiveWritingEvent.findById(slotId).lean();
  expect(slot).toMatchObject({ parentEvent:first._id, seriesNumber:1, sessionNumber:2, beta:true });
  await expect(command(slot,applicant,'join',joined,key(version,consent))).rejects.toMatchObject({ status:409 });
  await transferWorkshopSession(id(first),rootId,{ user:id(applicant), from:id(first), target:slotId, reason:'Saat isteği' });
  expect((await member(first,applicant,joined)).assignedSession).toMatchObject({ id:slotId, number:2, writingMinutes:20, exercise:null });
  expect(await Participant.countDocuments({ seriesEvent:first._id, user:applicant._id })).toBe(1);
  expect(await Notification.countDocuments({ type:'live_writing_session', liveWritingEvent:slotId, recipient:applicant._id })).toBe(1);
  const notice = { requestId:randomUUID(), audience:'assigned', sessionId:slotId };
  expect(await sendWorkshopSessionNotice(id(first),rootId,notice)).toEqual({ count:1 });
  expect(await sendWorkshopSessionNotice(id(first),rootId,notice)).toEqual({ count:1 });
  expect(await Notification.countDocuments({ type:'live_writing_session', liveWritingEvent:slotId })).toBe(2);
  expect((await readWorkshopSessions(id(first),rootId)).slots).toHaveLength(2);
  expect((await member(first,applicant,joined)).exercise).toBeNull();
  await refreshLiveEvent(id(first),at('15:51'));
  const opened = await LiveWritingEvent.findById(first._id).lean();
  expect(opened.exerciseRevealedAt).toEqual(at('15:51'));
  expect((await readParticipationSnapshot(id(first),(event,session,time)=>memberAnnouncement(event,undefined,session,time),{now:at('15:52')})).exercise).toBeNull();
  expect((await LiveWritingEvent.findById(slotId).lean()).exerciseRevealedAt).toBeUndefined();
  await expect(editEvent(id(first),config({ revision:opened.revision, name:first.name, organizationKind:'meetup', type:'unscored',
    exerciseId:readCatalog().items[2].id, reason:'Değişiklik' }),rootId,at('15:52'))).rejects.toMatchObject({status:409});
  const approvedSlot = await status(slot,'approve',{allowSmall:true},at('14:20'));
  await applyManualLiveChange(slotId,{ action:'reveal', revision:approvedSlot.revision, reason:'Planlanan açıklama' },rootId,at('15:30'));
  expect((await member(first,applicant,at('15:32'))).assignedSession.exercise).toBeNull();
  await command(slot,applicant,'confirm',at('14:21'),key(slot.scheduleVersion));
  expect((await member(first,applicant,at('15:32'))).assignedSession.exercise.title).toBe(readCatalog().items[1].title);
  const renamed = await editEvent(id(first),config({ revision:opened.revision, name:'Birlikte Yazıyoruz · Kış', organizationKind:'meetup',
    type:'unscored', reason:'Takvimde açıklık' }),rootId,at('15:53'));
  expect(renamed.seriesNumber).toBe(1);
  expect((await LiveWritingEvent.findById(slotId).lean()).name).toBe(renamed.name);

  const countSession = event => mongoose.connection.transaction(session => markSeriesCompleted(event,session,at('16:30')));
  await countSession(slot);
  await countSession(first);
  expect(await completedMeetups(null,true)).toBe(1);
  const canceled = await status(await make({}), 'announce');
  await status(canceled,'cancel');
  expect(await completedMeetups()).toBe(1);
  for (let index=0; index<9; index++) {
    const finished = await status(await make({}), 'announce');
    expect(finished.beta).toBe(true);
    await countSession(finished);
  }
  expect(await completedMeetups(null,true)).toBe(10);
  const regular = await status(await make({}), 'announce');
  expect(regular).toMatchObject({ beta:false, seriesNumber:12 });
  await extendMeetupBetaTarget(rootId, { target:11, revision:0, reason:'Bir ek beta buluşması' });
  expect((await status(await make({}), 'announce')).beta).toBe(true);
  expect((await LiveWritingEvent.findById(regular._id).lean()).beta).toBe(false);
}, 15000);

it('web başvurusunu mobilde onaylar ve aktarılmış oturumun aynı güncel kaydını iki istemcide gösterir', async () => {
  const current = new Date();
  const minute = value => new Date(+current + 60_000*value).toISOString().slice(0,16);
  const account = users[70];
  const root = (await createEvent(config({ organizationKind:'contest', name:'Kalem Ustaları',
    startsAt:minute(90), registrationOpensAt:minute(-10), registrationClosesAt:minute(25),
    confirmation:{ opensAt:minute(-5),closesAt:minute(20) } }),id(admin),new Date(+current-1200000))).item;
  const announced = await status(root,'announce',{},current);
  let cookie;
  await createWebSession({cookies:{}},{cookie:(name,value)=>{cookie=`${name}=${value}`;},set:()=>{}},account,false);
  const web = { Cookie:cookie, Origin:'http://localhost:5173' };
  const native = { Authorization:`Bearer ${await createNativeSession(account)}` };
  const call = async (event, route, auth, body) => {
    const response = await fetch(`${base}${path}/${id(event)}/${route}`,{ headers:{ ...auth,...(body && {'Content-Type':'application/json'}) },
      ...(body && {method:'POST',body:JSON.stringify(body)}) });
    expect(response.status).toBe(200);
    return response.json();
  };
  await call(root,'participation/join',web,key(1,{leaderboardConsent:true,publicationNoticeVersion:2,constructiveNoticeVersion:1}));
  await status(announced,'approve',{allowSmall:true},current);
  const initial = await call(root,'lobby',native);
  expect(initial.participation.canConfirm).toBe(true);
  await call(root,'participation/confirm',native,key(initial.scheduleVersion));
  const { id:childId } = await createWorkshopSession(id(root),id(admin),{ requestId:randomUUID(),startsAt:`${minute(150)}:00Z` });
  const child = await LiveWritingEvent.findById(childId).lean();
  await status(child,'approve',{allowSmall:true},current);
  await transferWorkshopSession(id(root),id(admin),{ user:id(account),from:id(root),target:childId,reason:'Oturum talebi' });
  const moved = await call(root,'lobby',native);
  expect(moved).toMatchObject({ schedule:{id:childId,number:2}, previousSchedule:{number:1}, participation:{status:'reserved',canConfirm:true} });
  await call(child,'participation/confirm',native,key(moved.scheduleVersion));
  expect(await call(root,'lobby',web)).toMatchObject({ schedule:{id:childId,number:2}, participation:{status:'confirmed'} });
  const priorNotice = await Notification.findOne({ liveWritingEvent:childId, recipient:account._id }).lean();
  expect(priorNotice).toBeTruthy();
  await transferWorkshopSession(id(root),id(admin),{ user:id(account),from:childId,target:id(root),reason:'Önceki oturuma dönüş' });
  expect((await fetch(`${base}${path}/${priorNotice.liveWritingEvent}/lobby?room=1`,{ headers:web })).status).toBe(404);
  expect(await call(root,'lobby',native)).toMatchObject({schedule:{id:id(root)},participation:{status:'reserved'}});
  expect(await Participant.countDocuments({seriesEvent:root._id,user:account._id})).toBe(1);
});

it('tek hesabın web ve mobil yarışını, gecikmiş tekrarları, yetkiyi ve duyuru gizliliğini korur', async () => {
  const actual = new Date();
  const future = minutes => new Date(+actual + 60000 * minutes).toISOString().slice(0, 16);
  const { item: draft } = await createEvent(config({ startsAt: future(180), registrationOpensAt: future(-2),
    registrationClosesAt: future(60), confirmation: undefined }), id(admin), new Date(+actual - 600000));
  const event = await status(draft, 'announce', {}, actual);
  const token = await createNativeSession(users[0]);
  const adminToken = await createNativeSession(admin);
  let cookie;
  await createWebSession({ cookies: {} }, { cookie: (name, value) => { cookie = `${name}=${value}`; }, set: () => {} }, users[0], false);
  async function request(url, auth = {}, body) {
    const response = await fetch(base + url, { method: body ? 'POST' : 'GET',
      headers: { ...auth, ...(body && { 'Content-Type': 'application/json' }) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  }
  const web = { Cookie: cookie, Origin: 'http://localhost:5173' };
  const mobile = { Authorization: `Bearer ${token}` };
  const endpoint = `${path}/${event._id}`;
  const join = key();
  const requests = await Promise.all([request(`${endpoint}/participation/join`, web, join), request(`${endpoint}/participation/join`, mobile, join)]);
  expect(requests.map(result => result.status)).toEqual([200, 200]);
  expect(await Participant.countDocuments({ event: event._id, user: users[0]._id })).toBe(1);
  await command(event, users[1], 'join', actual);
  const publicItem = (await request(endpoint, mobile)).data.item;
  expect(publicItem).toMatchObject({ activeApplications: 2, exercise: null, registration: { open: true },
    participation: { status: 'reserved', firstQueueOrder: 1, joinCount: 1 } });
  for (const field of ['capacity', 'committed', 'confirmed', 'waitlisted', 'totalApplications', 'registration.full']) {
    expect(publicItem).not.toHaveProperty(field);
  }
  expect(JSON.stringify(publicItem)).not.toMatch(new RegExp(`prompt|contentHash|Yazar2|${users[1]._id}|email|history`, 'i'));
  expect((await request(`/admin${endpoint}/participants`, mobile)).status).toBe(403);
  const adminItems = await request(`/admin${endpoint}/participants`, { Authorization: `Bearer ${adminToken}` });
  expect(adminItems.data.items[1]).toMatchObject({ username: 'Yazar2', userId: id(users[1]) });
  expect((await request(`${path}/${randomUUID()}`, mobile)).status).toBe(404);
  expect((await request(endpoint)).status).toBe(401);
  await request(`${endpoint}/participation/withdraw`, web, key());
  expect((await request(`${endpoint}/participation/join`, mobile, join)).data.participation.status).toBe('withdrawn');
  const rejoin = await request(`${endpoint}/participation/join`, mobile, key());
  expect(rejoin.data.participation).toMatchObject({ status: 'reserved', firstQueueOrder: 1, joinCount: 2 });
  vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'false');
  try {
    expect((await request(endpoint, mobile)).status).toBe(404);
    expect((await request(`/admin${endpoint}`, { Authorization: `Bearer ${adminToken}` })).status).toBe(200);
  } finally { vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true'); }
});

it('75 başvuruda 50 yeri aşmaz, dinamik sırayı ve sayfalı aramayı korur', async () => {
  const event = await eventFixture({ settings: { totalCapacity: 50 } });
  await Promise.all(users.map(user => command(event, user, 'join', at('14:10'))));
  expect(await stats(event, at('14:10'))).toMatchObject({ totalApplications: 75, activeApplications: 75, capacity: 50,
    reserved: 50, committed: 50, waitlisted: 25, confirmed: 0 });
  const rows = await listParticipants(id(event), { status: 'waitlisted' });
  expect(rows).toMatchObject({ total: 25, pages: 1 });
  const first = users.find(user => id(user) === rows.items[0].userId);
  expect(await member(event, first, at('14:10'))).toMatchObject({ participation: { waitlistPosition: 1 } });
  expect((await listParticipants(id(event), { page: 3 })).items).toHaveLength(25);
  expect((await listParticipants(id(event), { search: id(first) })).total).toBe(1);
  expect((await listParticipants(id(event), { search: '[.*' })).total).toBe(0);
  const plan = await Participant.find({ event: event._id, status: 'waitlisted' }).sort('queueOrder').limit(1).explain();
  expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('event_1_status_1_queueOrder_1');
  await expect(action(event, 'capacity', { capacity: 49 }, at('14:12'))).rejects.toMatchObject({ status: 409 });
  await expect(action(event, 'capacity', { capacity: 151 }, at('14:12'))).rejects.toMatchObject({ status: 400 });
  const raised = await action(event, 'capacity', { capacity: 51 }, at('14:12'));
  expect(raised.moved).toBe(1);
  expect((await member(event, first, at('14:12'))).participation.status).toBe('reserved');
  await expect(command(event, users[0], 'withdraw', at('16:00'))).rejects.toMatchObject({ status: 409 });
  const expired = await eventFixture();
  await expect(command(expired, users[0], 'join', at('15:15'))).rejects.toMatchObject({ status: 409 });
  expect((await member(expired, users[0], at('16:01'))).room.open).toBe(false);
}, 30_000);

it('süresi dolan yerleri sırayla teklif eder, onay ve yoklamayı ayrı kaydeder', async () => {
  let event = await eventFixture();
  for (const user of users.slice(0, 5)) await command(event, user, 'join', at('14:10'));
  await expect(status(event, 'approve', {}, at('14:25'))).rejects.toMatchObject({ status: 409 });
  event = await status(event, 'approve', { allowSmall: true }, at('14:25'));
  await expect(command(event, users[0], 'confirm', at('14:59'))).rejects.toMatchObject({ status: 409 });
  const a = await command(event, users[0], 'confirm', at('15:01'));
  expect(a.participation).toMatchObject({ status: 'confirmed', confirmedAt: at('15:01'), attendance: null });
  expect((await member(event, users[2], at('15:20'))).participation).toMatchObject({ status: 'offered', offer: { expiresAt: at('15:30') } });
  const offered = await member(event, users[3], at('15:30'));
  expect(offered).toMatchObject({ action: 'accept_offer', participation: { status: 'offered', offer: { expiresAt: at('15:40') } } });
  const attempts = await Promise.allSettled([
    command(event, users[2], 'confirm', at('15:30'), key(1, { offerVersion: 1 })),
    command(event, users[3], 'confirm', at('15:30'), key(1, { offerVersion: offered.participation.offer.version })),
    command(event, users[4], 'confirm', at('15:30'), key(1, { offerVersion: 1 })),
  ]);
  expect(attempts.map(result => result.status)).toEqual(['rejected', 'fulfilled', 'rejected']);
  expect(await stats(event, at('15:31'))).toMatchObject({ committed: 2, confirmed: 2, expired: 2, waitlisted: 1, attendance: 0, noShow: null });
  expect((await command(event, users[0], 'check-in', at('15:56'))).participation.attendance.kind).toBe('on_time');
  expect((await member(event, users[3], at('16:03'))).participation.attendanceStatus).toBe('no_show');
  expect((await command(event, users[0], 'check-in', at('16:01'))).participation.attendance.at).toEqual(at('15:56'));
  await expect(command(event, users[3], 'check-in', at('16:03'))).rejects.toMatchObject({ status: 409 });
  expect((await command(event, users[3], 'check-in', at('16:01'))).participation.attendance.kind).toBe('late');
  expect(await stats(event, at('16:04'))).toMatchObject({ attendance: 2, noShow: 0 });
});

it('ertelemede yeniden onay ister, takip taslağına yalnızca davet hazırlar ve iptalde geçmişi tutar', async () => {
  let event = await eventFixture({ settings: { totalCapacity: 1 } });
  await command(event, users[0], 'join', at('14:10'));
  await command(event, users[1], 'join', at('14:10'));
  await command(event, users[2], 'join', at('14:10'));
  const follow = config({ startsAt: '2030-12-11T17:00', registrationOpensAt: '2030-12-11T14:25',
    registrationClosesAt: '2030-12-11T15:55' });
  let { item: draft } = await createEvent(follow, id(admin), at('14:20'), id(event));
  const invites = await prepareInvitations(id(draft), { revision: draft.revision, reason: 'İkinci oturum' }, id(admin), at('14:21'));
  expect(invites.prepared).toBe(2);
  expect(await Participant.countDocuments({ event: draft._id })).toBe(0);
  draft = await status(invites.item, 'announce', {}, at('14:22'));
  await expect(command(draft, users[0], 'join', at('14:26'))).rejects.toMatchObject({ status: 409 });
  expect((await member(draft, users[1], at('14:26'))).priorityInvitation).toBe(true);
  expect((await command(draft, users[1], 'join', at('14:26'))).participation.status).toBe('reserved');
  event = await status(event, 'approve', { allowSmall: true }, at('14:25'));
  await command(event, users[0], 'confirm', at('15:03'));
  event = await status(event, 'postpone', { startsAt: '2030-12-11T18:00', registrationOpensAt: '2030-12-11T15:10',
    registrationClosesAt: '2030-12-11T17:00', confirmation: { opensAt: '2030-12-11T16:00', closesAt: '2030-12-11T17:10' } }, at('15:04'));
  expect(event.history.at(-1).previousSchedule.startsAt).toEqual(at('16:00'));
  expect((await member(event, users[0], at('15:05'))).participation).toMatchObject({ status: 'reserved', confirmedAt: null });
  await expect(command(event, users[0], 'confirm', at('16:05'), key(1))).rejects.toMatchObject({ status: 409 });
  event = await status(event, 'approve', { allowSmall: true }, at('15:10'));
  await command(event, users[0], 'confirm', at('16:05'));
  event = await status(event, 'cancel', {}, at('16:06'));
  await expect(command(event, users[4], 'join', at('16:07'))).rejects.toMatchObject({ status: 409 });
  expect((await member(event, users[0], at('17:56'))).room.open).toBe(false);
  expect(await stats(event, at('17:56'))).toMatchObject({ totalApplications: 3, confirmed: 1 });
  expect(event.history.at(-1)).toMatchObject({ action: 'cancel', by: admin._id });
});

it('hesap silmede katılım kişisel verisini kaldırıp sıradaki yedeğe yer açar', async () => {
  const event = await eventFixture({ settings: { totalCapacity: 1 } });
  await command(event, users[5], 'join', at('14:10'));
  await command(event, users[6], 'join', at('14:10'));
  await listParticipants(id(event), { admin: id(admin) });
  expect(await LiveWritingAccess.exists({ event: event._id, subjects: users[5]._id })).toBeTruthy();
  await mongoose.connection.transaction(session => eraseLiveWritingParticipation({ $in: [users[5]._id] }, session));
  expect(await LiveWritingAccess.exists({ event: event._id, subjects: users[5]._id })).toBeNull();
  // Mark due in fixture time, independent of the process clock used by account deletion.
  await LiveWritingEvent.updateOne({ _id: event._id }, { $set: { reconcileAt: at('14:12') } });
  expect((await member(event, users[6], at('14:12'))).participation.status).toBe('reserved');
  expect((await stats(event, at('14:12'))).totalApplications).toBe(1);
});

it('son başvurunun uzatılmasını, açık bir yerin geri çekilmesini ve kapanış yarışını işler', async () => {
  let event = await eventFixture({ settings: { totalCapacity: 1 } });
  event = (await action(event, 'registration_deadline', { registrationClosesAt: '2030-12-11T15:40' }, at('14:15'))).item;
  await command(event, users[0], 'join', at('14:20'));
  await command(event, users[1], 'join', at('15:18'));
  const withdrawn = await command(event, users[0], 'withdraw', at('15:19'));
  expect(withdrawn.participation.status).toBe('withdrawn');
  expect((await member(event, users[1], at('15:19'))).participation.status).toBe('reserved');
  const results = await Promise.allSettled([
    action(event, 'close_registration', {}, at('15:20')),
    command(event, users[2], 'join', at('15:20')),
  ]);
  expect(results[0].status).toBe('fulfilled');
  const current = await member(event, users[2], at('15:21'));
  expect(current.registration.open).toBe(false);
  expect(current.participation?.status ?? null).toBe(results[1].status === 'fulfilled' ? 'waitlisted' : null);
  expect(await stats(event, at('15:21'))).toMatchObject({ capacity: 1, committed: 1, withdrawn: 1 });
  await expect(command(event, users[3], 'join', at('15:22'))).rejects.toMatchObject({ status: 409 });
});

it('serializes the last seat, capacity changes and cancellation against concurrent joins', async () => {
  const event = await eventFixture({ settings: { totalCapacity: 1 } });
  await Promise.all([command(event, users[0], 'join', at('14:10')), command(event, users[1], 'join', at('14:10'))]);
  expect(await stats(event, at('14:10'))).toMatchObject({ committed: 1, waitlisted: 1, totalApplications: 2 });
  const [raised] = await Promise.all([
    action(event, 'capacity', { capacity: 2 }, at('14:11')),
    command(event, users[2], 'join', at('14:11')),
  ]);
  expect(await stats(event, at('14:11'))).toMatchObject({ capacity: 2, committed: 2, waitlisted: 1, totalApplications: 3 });
  const [cancelled, joining] = await Promise.allSettled([
    status(raised.item, 'cancel', {}, at('14:12')),
    command(event, users[3], 'join', at('14:12')),
  ]);
  expect(cancelled).toMatchObject({ status: 'fulfilled', value: { status: 'cancelled' } });
  if (joining.status === 'rejected') expect(joining.reason).toMatchObject({ status: 409 });
  const acceptedBeforeCancel = joining.status === 'fulfilled' ? 1 : 0;
  expect(await stats(event, at('14:12'))).toMatchObject({ capacity: 2, committed: 2, totalApplications: 3 + acceptedBeforeCancel });
  expect(await Participant.countDocuments({ event: event._id })).toBe(3 + acceptedBeforeCancel);
  await expect(command(event, users[4], 'join', at('14:13'))).rejects.toMatchObject({ status: 409 });
});
