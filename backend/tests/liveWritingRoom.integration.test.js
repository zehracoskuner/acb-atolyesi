import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import cookieParser from 'cookie-parser';
import User from '../models/User.js';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { prepareLiveWritingIndexes, queueLiveEventWrite } from '../services/liveWritingParticipation.js';
import { applyManualLiveChange, refreshLiveEvent } from '../services/liveWritingTimeline.js';
import { adminLiveRoom, readLiveRoom, readOwnLiveText, updateOwnLiveText } from '../services/liveWritingRoom.js';
import { changeEventStatus } from '../services/liveWritingEvents.js';
import { newTermsAcceptance } from '../config/terms.js';
import { createNativeSession, createWebSession } from '../services/authSession.js';
import ensureAuth from '../middlewares/ensureAuth.js';
import cookieOrigin from '../middlewares/cookieOrigin.js';
import roomRouter from '../routes/liveWritingEvents.js';
import adminRouter from '../routes/adminLiveWritingEvents.js';
import Notification from '../models/Notification.js';
import { readWorkshopLobby } from '../services/liveWritingLobby.js';
import { participantCommand } from '../services/liveWritingParticipation.js';

let replica, server, base, users, native, guest, browser;
const exercise = { id: 'fixed', title: 'Sabit egzersiz', prompt: 'Yalnızca yetkili katılımcı için', hint: 'Gizli ipucu', examples: ['Gizli örnek'] };
const objectId = value => String(value._id);
const plus = (time, milliseconds) => new Date(+time + milliseconds);

beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', randomUUID().repeat(2));
  vi.stubEnv('CLIENT_URL', 'http://localhost:5173');
  vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri());
  await Promise.all([prepareLiveWritingIndexes(), LiveWritingText.init()]);
  users = await User.create(['admin', 'web', 'mobile', 'waitlist', 'recovery'].map((name, index) => ({
    kullaniciAdi: `live-${name}`, email: `${name}@example.test`, role: index === 0 ? 'admin' : 'user',
    profileComplete: true, birthYear: 1990, ...newTermsAcceptance(),
  })));
  native = async index => ({ Authorization: `Bearer ${await createNativeSession(users[index])}` });
  guest = await native(3);
  await createWebSession({ cookies: {} }, { cookie: (name, value) => { browser = { Cookie: `${name}=${value}`, Origin: 'http://localhost:5173' }; }, set: () => {} }, users[1], false);
  const app = express();
  app.use(express.json(), cookieParser(), cookieOrigin);
  app.use('/events', roomRouter);
  app.use('/admin/events', ensureAuth, adminRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
}, 60_000);

afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await replica?.stop();
  vi.unstubAllEnvs();
});

async function fixture(start, fields = {}) {
  const event = await LiveWritingEvent.create({ name: 'İzole canlı yazı testi', status: 'approved', type: 'scored',
    startsAt: start, approvedAt: plus(start, -360_000), timeZone: 'UTC', exercise,
    settings: { gatheringMinutes: 5, writingMinutes: 1, submissionGraceMinutes: 2, maxWords: 5 },
    requestId: randomUUID(), requestHash: 'fixture', confirmation: { closesAt: plus(start, -300_001) }, ...fields });
  await Participant.create(users.slice(1).map((user, index) => ({ event: event._id, user: user._id,
    status: index === 2 ? 'waitlisted' : 'confirmed', firstRequestedAt: plus(start, -360_000),
    ...(index !== 2 && { attendance: { at: plus(start, -120_000), kind: 'on_time' } }),
  })));
  return objectId(event);
}

const user = index => objectId(users[index]);
const write = (id, index, action, body, at) => updateOwnLiveText(id, user(index), action, body, at);
const command = async (id, action, at, extra) => {
  const { revision } = await LiveWritingEvent.findById(id);
  return applyManualLiveChange(id, { action, revision, reason: 'İzole test gerekçesi', ...extra }, user(0), at);
};
const claim = async (id, index, at, revision = 0) => {
  const writerId = randomUUID();
  const result = await write(id, index, 'claim', { writerId, revision }, at);
  return { writerId, revision: result.text.revision };
};

it.each([15, 50])('%i katılımcı ile aynı oturumda yoklama, açıklama ve ortak yazmaya geçiş', async count => {
  const startsAt = plus(new Date(),-3000);
  const announcedAt = plus(startsAt,-360_000);
  const event = await LiveWritingEvent.create({ name:'Birlikte Yazıyoruz', organizationKind:'meetup', type:'unscored',
    status:'gathering', announcedAt, startsAt, timeZone:'Europe/Istanbul', approvedAt:announcedAt,
    gatheringOpenedAt:plus(startsAt,-60_000), startMode:'manual', exerciseReveal:{mode:'manual'}, exercise,
    settings:{gatheringMinutes:5, lateJoinMinutes:2, writingMinutes:10, reviewMinutes:10, totalCapacity:count},
    beta:true, requestId:randomUUID(), requestHash:'lobby-fixture' });
  const id = objectId(event);
  const people = [users[1], ...await User.create(Array.from({ length:count-1 }, (_, index) => ({
    kullaniciAdi:`Pilot ${count}-${index}`, email:`pilot-${count}-${index}@example.test`, role:'user',
    profileComplete:true, birthYear:1990, ...newTermsAcceptance(),
  })))];
  await Participant.insertMany(people.map(person => ({ event:event._id, seriesEvent:event._id, user:person._id,
    firstRequestedAt:announcedAt, status:'confirmed', confirmedAt:announcedAt })));
  const headers = await Promise.all(people.map(async person => ({ Authorization:`Bearer ${await createNativeSession(person)}` })));
  const request = (suffix, auth, body) => fetch(`${base}/events/${id}/${suffix}`, {
    ...(body && { method:'POST', body:JSON.stringify(body) }), headers:{ ...auth, ...(body && { 'Content-Type':'application/json' }) },
  });
  expect((await request('lobby',{})).status).toBe(401);
  expect((await request('lobby',guest)).status).toBe(404);
  const waiting = await (await request('lobby?room=1',browser)).json();
  expect(waiting).toMatchObject({ beta:true, exercise:null, room:{ checkInOpen:true, admitted:false, writingReady:false } });
  expect(await Participant.countDocuments({event:event._id,'attendance.at':{$exists:true}})).toBe(0);
  const measured = async (label, jobs) => {
    const elapsed = await Promise.all(jobs.map(job => (async () => {
      const at = performance.now();
      const response = await job();
      expect(response.status).toBe(200);
      return { ms:performance.now()-at, sample:await response.json() };
    })()));
    const cases = elapsed.map(row => row.ms).sort((a,b) => a-b);
    console.info(`lobby-local ${count} ${label} n=${cases.length} p95=${Math.round(cases[Math.ceil(cases.length*.95)-1])}ms`);
    return elapsed.map(row => row.sample);
  };
  const arrival = auth => () => request('participation/check-in',auth,{ requestId:randomUUID(), scheduleVersion:1 });
  await measured('check-in',[...headers.map(arrival),arrival(browser)]);
  expect(await Participant.countDocuments({event:event._id,'attendance.kind':'late'})).toBe(count);
  const sampleRoom = auth => () => request('lobby?room=1',auth);
  const entered = await measured('room',headers.map(sampleRoom));
  expect(entered.every(row => row.room.admitted && !row.room.writingReady && !row.exercise)).toBe(true);
  expect(await Participant.countDocuments({event:event._id,roomEnteredAt:{$type:'date'}})).toBe(count);
  for (const key of ['waitlistPosition','checkedIn','capacity','participants']) expect(entered[0]).not.toHaveProperty(key);
  const oldRoom = await (await request('lobby?room=1',browser)).json();
  expect(oldRoom.room.admitted).toBe(true);
  const admin = await native(0);
  const tracker = await (await fetch(`${base}/admin/events/${id}/live`,{headers:admin})).json();
  expect(tracker.stats).toMatchObject({applications:count, assigned:count, attendance:count, roomEntered:count, writingEligible:count});
  expect(tracker.exerciseRevealed).toBe(false);
  await command(id,'reveal',new Date());
  expect((await measured('reveal',headers.map(sampleRoom))).every(row => row.exercise.title === exercise.title)).toBe(true);
  await command(id,'start',new Date());
  const writing = await measured('writing',headers.map(sampleRoom));
  expect(writing.every(row => row.room.writingReady && row.room.writingEndsAt === writing[0].room.writingEndsAt)).toBe(true);
  const reopened = await (await request('lobby?room=1',browser)).json();
  expect(reopened.room.writingEndsAt).toBe(writing[0].room.writingEndsAt);
  const notices = await Notification.find({ recipient:users[1]._id, liveWritingEvent:event._id, type:'live_writing_session' }).lean();
  expect(notices).toHaveLength(2);
  expect(notices.every(row => !row.text.includes(exercise.prompt))).toBe(true);
}, 45000);

it('blocks stale session links and shows only public postponement details, then preserves declined membership', async () => {
  const now = new Date('2030-02-14T14:00:00Z');
  const announcedAt = plus(now,-360000);
  const start = new Date('2030-02-14T16:00:00Z');
  const source = await LiveWritingEvent.create({ name:'Kalem Ustaları', organizationKind:'contest', type:'scored',
    status:'approved', announcedAt, approvedAt:announcedAt, startsAt:start, timeZone:'Europe/Istanbul', exercise,
    settings:{ totalCapacity:15, gatheringMinutes:5, lateJoinMinutes:2 }, requestId:randomUUID(), requestHash:'fixture' });
  const sibling = await LiveWritingEvent.create({ name:source.name, organizationKind:'contest', parentEvent:source._id,
    status:'approved', announcedAt, approvedAt:announcedAt, startsAt:plus(start,3600000), timeZone:source.timeZone,
    requestId:randomUUID(), requestHash:'fixture', exercise, exerciseRevealedAt:announcedAt,
    settings:{ totalCapacity:15, gatheringMinutes:5, lateJoinMinutes:2 } });
  const id = objectId(source);
  const other = objectId(sibling);
  const owner = user(1);
  await Participant.create({ event:source._id, seriesEvent:source._id, user:owner, status:'confirmed', firstRequestedAt:announcedAt });
  await Participant.create({ event:sibling._id, seriesEvent:source._id, user:user(2), status:'waitlisted', firstRequestedAt:announcedAt });
  await expect(readWorkshopLobby(other,owner,true,now)).rejects.toMatchObject({status:404});
  expect(await readWorkshopLobby(id,user(2),true,now)).toMatchObject({ exercise:null, room:{ checkInOpen:false, admitted:false } });
  await expect(participantCommand(id,owner,'check-in',{ requestId:randomUUID(),scheduleVersion:1 },now)).rejects.toMatchObject({status:409});
  const postponed = await changeEventStatus(id,{ action:'postpone', revision:source.revision, reason:'Özel denetim notu',
    publicReason:'Program değişti.', startsAt:'2030-02-14T20:00', timeZone:source.timeZone,
    registrationOpensAt:'2030-02-14T18:00',registrationClosesAt:'2030-02-14T19:00' },user(0),now);
  const after = await readWorkshopLobby(id,owner,true,now);
  expect(after).toMatchObject({ status:'postponed', scheduleVersion:2, previousSchedule:{startsAt:start}, scheduleNote:'Program değişti.',
    participation:{status:'reserved'}, room:{admitted:false,writingReady:false} });
  expect(JSON.stringify(after)).not.toContain('Özel denetim notu');
  await participantCommand(id,owner,'decline-session',{requestId:randomUUID(),scheduleVersion:2},now);
  expect(await readWorkshopLobby(id,owner,false,now)).toMatchObject({ participation:{status:'expired',declined:true} });
  await changeEventStatus(id,{ action:'cancel', revision:postponed.revision, reason:'İzole iptal' },user(0),now);
  expect(await readWorkshopLobby(id,owner,true,now)).toMatchObject({ status:'cancelled', exercise:null, room:{admitted:false,writingReady:false} });
});

it('web ve mobil kimlik doğrulaması, önceden açıklamama, yetki ve kapalı bayrak', async () => {
  const id = await fixture(plus(new Date(), 120_000));
  const mobile = await native(2);
  const get = (url, headers) => fetch(base + url, { headers });
  const webRoom = await get(`/events/${id}/room`, browser);
  const mobileRoom = await get(`/events/${id}/room`, mobile);
  expect(webRoom.headers.get('cache-control')).toMatch(/no-store/);
  expect((await webRoom.json()).exercise).toBeNull();
  expect(await mobileRoom.json()).toMatchObject({ exercise: null, checkedIn: 3, status: 'gathering' });
  expect((await get(`/events/${id}/room`, guest)).status).toBe(404);
  expect((await get(`/events/${id}/room`)).status).toBe(401);
  expect((await get(`/admin/events/${id}/live`, mobile)).status).toBe(403);
  vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'false');
  try { expect((await get(`/events/${id}/room`, mobile)).status).toBe(404); }
  finally { vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true'); }

  const live = await fixture(plus(new Date(), -2_000));
  const sameAccount = await native(1);
  const writerId = randomUUID();
  const put = (route, body) => fetch(`${base}/events/${live}/${route}`, { method: 'PUT',
    headers: { ...sameAccount, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const claim = await put('writer', { writerId, revision: 0 });
  expect(claim.status).toBe(200);
  const { text: { revision } } = await claim.json();
  expect((await put('draft', { writerId, revision, text: 'İstanbul’da\r\n üç yazar.' })).status).toBe(200);
  const [webDraft, mobileDraft] = await Promise.all([get(`/events/${live}/text`, browser), get(`/events/${live}/text`, sameAccount)]);
  expect([webDraft.status, mobileDraft.status]).toEqual([200, 200]);
  const saved = await webDraft.json();
  expect(saved.draft).toMatchObject({ text: 'İstanbul’da\n üç yazar.', words: 3 });
  expect(await mobileDraft.json()).toEqual(saved);
});

it('manuel ve otomatik başlangıçlar, çift istek, yeniden okuma, duraklatma ve uzatma', async () => {
  const start = plus(new Date(), 600_000);
  const id = await fixture(start);
  await command(id, 'start_mode', plus(start, -360_000), { startMode: 'manual' });
  expect((await readLiveRoom(id, user(1), start)).exercise).toBeNull();
  const { revision } = await LiveWritingEvent.findById(id);
  const startBody = { action: 'start', reason: 'Test', revision };
  const outcomes = await Promise.allSettled(Array.from({ length: 2 }, () => applyManualLiveChange(id, startBody, user(0), start)));
  expect(outcomes.map(value => value.status).sort()).toEqual(['fulfilled', 'rejected']);
  const room = await readLiveRoom(id, user(1), start);
  expect(room.exercise).toEqual({ title: exercise.title, prompt: exercise.prompt });
  expect(room.writingEndsAt).toEqual(plus(start, 60_000));
  const writer = await claim(id, 1, start);
  await command(id, 'pause', plus(start, 5_000));
  await expect(write(id, 1, 'save', { ...writer, text: 'Duraklatılan istek' }, plus(start, 15_000))).rejects.toMatchObject({ status: 409 });
  await command(id, 'extend', plus(start, 20_000), { minutes: 2 });
  await command(id, 'resume', plus(start, 30_000));
  const after = await adminLiveRoom(id, plus(start, 30_000));
  expect(after.writingEndsAt).toEqual(plus(start, 205_000));
  expect(after.pausedMilliseconds).toBe(25_000);
  const beforeCancel = await LiveWritingEvent.findById(id);
  await changeEventStatus(id, { action: 'cancel', reason: 'İzole iptal', revision: beforeCancel.revision }, user(0), plus(start, 31_000));
  expect((await write(id, 1, 'recover', { text: 'İptal sonrası kişisel' }, plus(start, 32_000))).outcome).toBe('recovery');
  const auto = await fixture(start);
  const recovered = await refreshLiveEvent(auto, plus(start, 90_000));
  expect(recovered).toMatchObject({ status: 'submission', writingStartedAt: start, writingEndsAt: plus(start, 60_000) });
  const unapproved = await fixture(start, { status: 'draft', approvedAt: null });
  expect((await refreshLiveEvent(unapproved, plus(start, 999_000))).status).toBe('draft');
});

it('saklanan sürüm, yanıt kaybı, diğer cihaz, erken ve otomatik teslim, tolerans ve kurtarma', async () => {
  const start = plus(new Date(), 600_000);
  const id = await fixture(start);
  const now = seconds => plus(start, seconds * 1_000);
  const web = await claim(id, 1, now(1));
  const original = { ...web, text: 'Türkçe\r\n\r\nİstanbul’da.' };
  const first = await write(id, 1, 'save', original, now(2));
  expect((await write(id, 1, 'save', original, now(3))).text.revision).toBe(first.text.revision);
  expect(first.text.draft).toMatchObject({ words: 2, text: 'Türkçe\n\nİstanbul’da.' });
  const replacement = await claim(id, 1, now(4), first.text.revision);
  await expect(write(id, 1, 'save', { ...web, text: 'Eski cihaz' }, now(5))).rejects.toMatchObject({ status: 409 });
  await write(id, 1, 'recover', { text: 'Eski cihaz' }, now(6));
  const invalid = await write(id, 1, 'save', { ...replacement, text: 'bir iki üç dört beş altı' }, now(7));
  expect(invalid.text.draft.words).toBe(6);
  const mobile = await claim(id, 2, now(8));
  const earlyInput = { ...mobile, text: 'Erken teslim', confirmed: true };
  const duplicates = await Promise.all([write(id, 2, 'submit', earlyInput, now(9)), write(id, 2, 'submit', earlyInput, now(9))]);
  expect(duplicates[0].text.submission.anonymousCode).toBe(duplicates[1].text.submission.anonymousCode);
  await expect(write(id, 2, 'submit', { ...earlyInput, text: 'Başka metin' }, now(10))).rejects.toMatchObject({ status: 409 });
  const recoveryWriter = await claim(id, 4, now(11));
  await write(id, 4, 'submit', { ...recoveryWriter, text: '   ', confirmed: true }, now(12));
  await write(id, 4, 'withdraw', {}, now(13));
  const lateInput = { ...replacement, revision: invalid.text.revision, text: 'Doğrulanmamış yeni içerik', confirmed: true };
  expect((await write(id, 1, 'submit', lateInput, now(61))).outcome).toBe('late_recovery');
  await Promise.all([refreshLiveEvent(id, now(181)), refreshLiveEvent(id, now(181))]);
  const result = await readOwnLiveText(id, user(1));
  expect(result.submission).toMatchObject({ text: first.text.draft.text, kind: 'automatic', eligible: true });
  expect(result.recovery.map(({ text }) => text)).toEqual(['Eski cihaz', lateInput.text]);
  expect((await write(id, 1, 'recover', { text: 'Çok geç kurtarma' }, now(182))).outcome).toBe('recovery');
  expect((await LiveWritingText.findOne({ event: id, user: user(4) })).submission).toBeUndefined();
  const stats = await adminLiveRoom(id, now(183));
  expect(stats.stats).toMatchObject({ early: 1, eligible: 2, invalid: 2, recovery: 1 });
  expect(JSON.stringify(stats)).not.toMatch(/Eski cihaz|Erken teslim|Yalnızca yetkili/);
  expect((await readOwnLiveText(id, user(2))).submission.text).toBe('Erken teslim');
  await expect(readOwnLiveText(id, user(3))).rejects.toMatchObject({ status: 404 });
});

it('toleransta yalnızca sunucuda doğrulanmış aynı metni kabul eder ve düz metni değiştirmez', async () => {
  const start = plus(new Date(), 600_000);
  const id = await fixture(start);
  const writer = await claim(id, 1, start);
  const text = '<b>Yazı</b>\n\nÇınar.';
  const { text: { revision } } = await write(id, 1, 'save', { ...writer, text }, plus(start, 1_000));
  const result = await write(id, 1, 'submit', { ...writer, revision, text, confirmed: true }, plus(start, 61_000));
  expect(result.text.submission).toMatchObject({ kind: 'technical', text, eligible: true });
  expect((await adminLiveRoom(id, plus(start, 62_000))).stats.late).toBe(1);
});

it('uses HTTP receipt time when a valid submission waits through the shared writing deadline', async () => {
  const start = plus(new Date(), -2_000);
  const id = await fixture(start);
  const writer = await claim(id, 1, new Date());
  const otherWriter = await claim(id, 2, new Date());
  const limit = plus(new Date(), 1_500);
  await LiveWritingEvent.updateOne({ _id: id }, { $set: { writingEndsAt: limit, submissionEndsAt: plus(limit, 60_000) } });
  let release;
  const waiting = queueLiveEventWrite(id, () => new Promise(resolve => { release = resolve; }));
  const put = (headers, body) => fetch(`${base}/events/${id}/submission`, { method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const body = { ...writer, text: 'Kuyrukta bekleyen metin', confirmed: true };
  const earlyRequest = put(browser, body);
  try {
    await new Promise(resolve => setTimeout(resolve, +limit - Date.now() + 20));
    expect((await refreshLiveEvent(id)).status).toBe('submission');
  } finally { release(); await waiting; }
  const accepted = await (await earlyRequest).json();
  expect(accepted.outcome).toBe('early');
  expect(+new Date(accepted.text.submission.submittedAt)).toBeLessThan(+limit);
  expect(await (await put(browser, body)).json()).toEqual(accepted);
  const maliciousClock = { ...otherWriter, text: 'Sonradan gelen metin', confirmed: true, submittedAt: start.toISOString() };
  expect(await (await put(await native(2), maliciousClock)).json()).toMatchObject({ outcome: 'late_recovery', text: { submission: null } });
});

it('separates arrivals before and during pause and applies an atomic extension', async () => {
  const start = plus(new Date(), 600_000);
  const id = await fixture(start);
  const one = await claim(id, 1, start);
  const two = await claim(id, 2, start);
  const three = await claim(id, 4, start);
  await command(id, 'pause', plus(start, 4_000));
  expect(await write(id, 1, 'submit', { ...one, text: 'Duraklamadan önce', confirmed: true }, plus(start, 3_999)))
    .toMatchObject({ outcome: 'early' });
  await command(id, 'resume', plus(start, 10_000));
  await expect(write(id, 2, 'submit', { ...two, text: 'Duraklama aralığında', confirmed: true }, plus(start, 5_000)))
    .rejects.toMatchObject({ status: 409 });
  const payload = { ...three, text: 'Uzatmayla yarıştı', confirmed: true };
  const [, race] = await Promise.all([
    command(id, 'extend', plus(start, 64_000), { minutes: 1 }),
    write(id, 4, 'submit', payload, plus(start, 67_000)),
  ]);
  expect(['early', 'late_recovery']).toContain(race.outcome);
  expect(await write(id, 4, 'submit', payload, plus(start, 68_000))).toMatchObject({ outcome: 'early' });
  expect((await LiveWritingText.findOne({ event: id, user: user(4) })).submission.kind).toBe('early');
  expect((await LiveWritingEvent.findById(id)).writingEndsAt).toEqual(plus(start, 126_000));
});

it('anonim kodun aynı etkinlikte çakışmasını engeller', async () => {
  const start = plus(new Date(), 600_000);
  const event = await fixture(start);
  const otherEvent = await fixture(start);
  const anonymousCode = 'Metin 1234567890ABCDEF';
  await LiveWritingText.create({ event, user: user(1), anonymousCode });
  await expect(LiveWritingText.create({ event, user: user(2), anonymousCode })).rejects.toMatchObject({
    code: 11000, keyPattern: { event: 1, anonymousCode: 1 },
  });
  await expect(LiveWritingText.create({ event: otherEvent, user: user(2), anonymousCode })).resolves.toMatchObject({ anonymousCode });
});
