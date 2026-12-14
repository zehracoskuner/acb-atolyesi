import { randomUUID, createHash } from 'node:crypto';
import { createLiveWritingSession } from '../../shared/liveWritingClient.ts';
import { liveWritingApi } from '../../shared/liveWriting.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import JSZip from 'jszip';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review, LiveWritingResult as Result, LiveWritingResultVersion as Version } from '../models/LiveWritingReview.js';
import { LiveWritingSubmissionReceipt as Receipt } from '../models/LiveWritingSubmissionReceipt.js';
import Award from '../models/LiveWritingAchievement.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import Note from '../models/Note.js';
import { scoringV1 } from '../config/liveWritingEvents.js';
import { adminPath, eventPath, moderatorPath, isolatedWorkshop, key, minute, uid, workshopRequest as request } from './fixtures/liveWritingAcceptanceHarness.mjs';

let cluster, primary, second, staff, moderator, outsider, people;
const baseline = Math.ceil(Date.now() / minute) * minute;
const formatted = time => new Date(time).toISOString().slice(0, 16);
const reason = 'Sentetik kabul çalışması.';
const scores = value => Object.fromEntries(scoringV1.criteria.map(row => [row.id, value]));
const clock = async (at, nodes = [primary, second]) => Promise.all(nodes.map(node => node.send('clock', { at })));
async function ok(...args) {
  const response = await request(...args);
  expect(response.status, `${args[3] ?? 'GET'} ${args[1]} ${response.data?.message ?? ''}`).toBeLessThan(300);
  return response.data;
}
const member = (id, route, who, method, body, server = primary) => ok(server, `${eventPath}/${id}/${route}`, who, method, body);
const readEvent = id => ok(primary, `${adminPath}/${id}`, staff).then(row => row.item);
const action = async (id, route, action, more = {}, server = primary) => ok(server, `${adminPath}/${id}/${route}`, staff,
  route === 'reviews' ? 'POST' : 'PATCH', { action, reason, revision: (await readEvent(id)).revision, ...more });

beforeAll(async () => {
  cluster = await isolatedWorkshop();
  await mongoose.connection.db.admin().command({ setParameter: 1, transactionLifetimeLimitSeconds: 4 });
  [primary, second] = await Promise.all([cluster.spawn(), cluster.spawn()]);
  [staff, moderator, outsider, ...people] = await cluster.accounts(78, ['admin','moderator']);
}, 40000);
afterAll(async () => { await cluster?.close(); }, 30000);

async function create(at, capacity, settings = {}, type = 'scored', organizationKind) {
  await clock(at);
  const start = at + 32 * minute;
  const catalog = await ok(primary, `${adminPath}/catalog`, staff);
  expect(catalog.items).toHaveLength(100);
  const body = { name: organizationKind === 'contest' ? 'Kalem Ustaları' : 'Birlikte Yazıyoruz',
    shortDescription: 'İzole kabul etkinliği.', requestId: randomUUID(), type, timeZone: 'UTC',
    ...(organizationKind && { organizationKind }),
    exerciseId: catalog.items[0].id, startsAt: formatted(start), registrationOpensAt: formatted(at + minute),
    registrationClosesAt: formatted(at + 10 * minute),
    confirmation: { opensAt: formatted(at + 11 * minute), closesAt: formatted(at + 26 * minute), offerMinutes: 2, priorityMinutes: 2 },
    settings: { totalCapacity: capacity, writingMinutes: 1, reviewMinutes: 1, submissionGraceMinutes: 0,
      groupCapacity: 15, targetReviews: 5, maxWords: 20, ...settings } };
  const { item } = await ok(primary, adminPath, staff, 'POST', body);
  const duplicate = await ok(second, adminPath, staff, 'POST', body);
  expect(duplicate.item._id).toBe(item._id);
  expect(item.eventNumber).toBeGreaterThan(0);
  await action(item._id, 'status', 'announce');
  return { id: item._id, start, body };
}
async function enroll(workshop, users, confirm = true) {
  const { id, start } = workshop;
  await clock(start - 30 * minute);
  const rows = await Promise.all(users.map((person, index) => member(id, 'participation/join', person, 'POST', key({
    visibility: { text: index % 2 ? 'username' : 'anonymous', feedback: index % 4 >= 2 ? 'username' : 'anonymous' },
    ...(workshop.body.organizationKind
      ? { leaderboardConsent: true, publicationNoticeVersion: 2, constructiveNoticeVersion: 1 }
      : index % 3 !== 1 && { leaderboardConsent: index % 3 === 0 }),
  }), primary)));
  await clock(start - 20 * minute);
  await action(id, 'status', 'approve', { allowSmall: true });
  if (confirm) await Promise.all(users.map((person, index) => rows[index].participation.status === 'reserved'
    ? member(id, 'participation/confirm', person, 'POST', key()) : null));
  return rows;
}
async function enter({ id, start, scheduleVersion = 1 }, writers) {
  await clock(start - minute);
  await Promise.all(writers.map(who => member(id, 'participation/check-in', who, 'POST', key({ scheduleVersion }))));
  expect((await member(id, 'room', writers[0])).exercise).toBeNull();
  await clock(start);
  const rooms = await Promise.all([member(id, 'room', writers[0]), member(id, 'room', writers[1], undefined, undefined, second)]);
  expect(rooms.map(room => room.exercise.prompt)).toEqual([rooms[0].exercise.prompt, rooms[0].exercise.prompt]);
  expect((await readEvent(id)).history.filter(row => row.action === 'start')).toHaveLength(1);
}
const claim = async (id, who, revision = 0, server = primary) => {
  const writerId = randomUUID();
  return { writerId, revision: (await member(id, 'writer', who, 'PUT', { writerId, revision }, server)).text.revision };
};
async function frozen(id, at) {
  await clock(at);
  return ok(second, `${adminPath}/${id}/live`, staff);
}
const reviewOp = (id, who, assignment, body) => member(id, `reviews/${assignment}`, who, 'PUT',
  { revision: 0, requestId: randomUUID(), ...body });

it('keeps appearance private, account scoped, and limited to supported result theme settings', async () => {
  const path = `${eventPath}/result-appearance`;
  expect((await request(primary, path)).status).toBe(401);
  expect(await ok(primary, path, people[0])).toEqual({ themeId: null, motion: true });
  expect(await ok(primary, path, people[0], 'PATCH', { themeId: 'plain' })).toEqual({ themeId: 'plain', motion: true });
  expect(await ok(second, path, people[0], 'PATCH', { motion: false })).toEqual({ themeId: 'plain', motion: false });
  expect(await ok(primary, path, people[0])).toEqual({ themeId: 'plain', motion: false });
  const independent = await request(primary, path, people[1]);
  expect(independent.data).toEqual({ themeId: null, motion: true });
  expect(independent.headers.get('cache-control')).toBe('private, no-store');
  for (const body of [{ themeId: 'https://example.invalid/theme' }, { themeId: 'nonexistent' }, { motion: 'false' }, { anonymous: false }]) {
    expect((await request(primary, path, people[0], 'PATCH', body)).status).toBe(400);
  }
  const inventory = `${adminPath}/result-themes`;
  expect((await request(primary, inventory, moderator)).status).toBe(403);
  expect((await ok(primary, inventory, staff)).themes.map(row => row.id))
    .toEqual(expect.arrayContaining(['yagmur-sokagi', 'yildizli-gece', 'calisma-odasi', 'kar-gecesi']));
  expect(await ok(primary, path, people[0], 'PATCH', { themeId: null, motion: true })).toEqual({ themeId: null, motion: true });
});

it('runs fifteen shared writing clients across two sessions and backend processes', async () => {
  const startedAt = performance.now();
  const first = await create(baseline + 75 * minute, 15, { submissionGraceMinutes:1 });
  const next = await create(baseline + 75 * minute, 15, { submissionGraceMinutes:1 }, 'unscored');
  const peopleBySession = [people.slice(0,8), people.slice(8,15)];
  await enroll(first, peopleBySession[0]);
  await enroll(next, peopleBySession[1]);
  await enter(first, peopleBySession[0]);
  await enter(next, peopleBySession[1]);
  const counts = {};
  const sessions = [];
  let loseReceipt = false;
  function client(event, who, node) {
    let disk = null;
    const endpoint = liveWritingApi(async (path, method, body) => {
      const route = path.split('/').at(-1);
      counts[route] = (counts[route] ?? 0) + 1;
      const result = await request(node, `/api${path}`, who, method, body);
      if (result.status >= 300) throw Object.assign(new Error('fixture HTTP failure'), { status:result.status });
      if (route === 'submission' && loseReceipt) { loseReceipt = false; throw new Error('receipt lost after commit'); }
      return result.data;
    })(event.id);
    const session = createLiveWritingSession({ account:who.id, eventId:event.id, writerId:randomUUID(), endpoint,
      activeAccount:() => who.id, storage:{ read:async () => disk, write:value => { disk = value; } } });
    sessions.push(session);
    return session;
  }
  const clients = people.slice(0,15).map((who, index) => client(index < 8 ? first : next, who, index % 2 ? second : primary));
  const refresh = selected => Promise.all(selected.map(session => session.refresh()));
  const edited = clients.map((_, index) => `İğde ağacının gölgesi uzadı.\n\nKişisel metin ${index + 1}.`);
  try {
    await Promise.all(clients.map(session => session.start()));
    await refresh(clients);
    expect(clients.every(session => session.snapshot().editable)).toBe(true);
    const ids = clients.map(session => session.snapshot().room.id);
    expect(ids).toEqual([...Array(8).fill(first.id), ...Array(7).fill(next.id)]);
    expect((await request(second, `${eventPath}/${next.id}/room`, people[0])).status).toBe(404);
    clients.forEach((session,index) => expect(session.edit(edited[index])).toBe(true));
    await vi.waitFor(() => expect(clients.every(session => !!session.snapshot().serverSavedAt)).toBe(true), { timeout:15000, interval:100 });
    expect(counts.draft).toBe(15);
    await refresh(clients);
    expect(counts.text).toBe(15);
    expect(counts.draft).toBe(15);

    clients[0].setConnected(false);
    expect(clients[0].edit('Çevrimdışı kişisel kopya')).toBe(true);
    await clients[0].flushLocal();
    expect(clients[0].snapshot()).toMatchObject({ localCurrent:true, dirty:true, connection:'offline' });
    const secondDevice = client(first, people[0], second);
    await secondDevice.start();
    await secondDevice.refresh();
    expect(secondDevice.snapshot().writerRequired).toBe(true);
    await secondDevice.takeWriter({ keepLocal:false });
    await action(first.id,'live','pause');
    await refresh([secondDevice, clients[1]]);
    expect(clients[1].snapshot().editable).toBe(false);
    expect(clients[1].snapshot().room.status).toBe('writing_paused');
    await action(first.id,'live','resume');
    await action(first.id,'live','extend',{ minutes:1 });
    clients[0].setConnected(true);
    await refresh([clients[0],clients[1]]);
    expect(clients[0].snapshot()).toMatchObject({ conflict:true, editable:false, text:'Çevrimdışı kişisel kopya' });
    expect(clients[1].snapshot().room.extendedMinutes).toBe(1);
    await clients[0].takeWriter({ keepLocal:true });
    await clients[0].sync();
    expect(clients[0].snapshot().remote.recovery).toEqual(expect.arrayContaining([expect.objectContaining({ text:edited[0] })]));
    await secondDevice.refresh();
    expect(secondDevice.snapshot().editable).toBe(false);

    loseReceipt = true;
    const early = clients[1].submit(true);
    expect(clients[1].submit(true)).toBe(early);
    await expect(early).rejects.toThrow('receipt lost');
    await clients[1].refresh();
    expect(clients[1].snapshot().remote.submission.kind).toBe('early');
    await clock(next.start + minute - 1_000);
    await clients[8].refresh();
    expect((await clients[8].submit(true)).outcome).toBe('early');
    await clock(next.start + minute + 1_000);
    await clients[9].refresh();
    expect(clients[9].snapshot()).toMatchObject({ editable:false, canSubmit:true });
    expect((await clients[9].submit(true)).outcome).toBe('technical');
    clients[10].setConnected(false);
    expect(clients[10].edit('Yerel son kopya yarışma dışı')).toBe(true);
    await clock(first.start + 4 * minute);
    clients[10].setConnected(true);
    await refresh(clients);
    await clients[10].sync();
    expect(clients[10].snapshot()).toMatchObject({ text:'Yerel son kopya yarışma dışı', recoverySaved:true,
      remote:{ submission:{ text:edited[10], kind:'automatic' } } });
    const monitor = await ok(primary, `${adminPath}/${first.id}/live`, staff);
    expect(monitor).toMatchObject({ lastDraftAt:expect.any(String), stats:{ drafts:8, eligible:8 } });
    expect(JSON.stringify(monitor)).not.toMatch(/İğde|Çevrimdışı kişisel|Metin [A-F\d]{16}/);
    expect(await Text.countDocuments({ event:{ $in:[first.id,next.id] }, 'submission.kind':'automatic' })).toBe(12);
    process.stdout.write(`UI3 shared client requests ${JSON.stringify({ ...counts, writers:15, sessions:2, wallMilliseconds:Math.round(performance.now()-startedAt) })}\n`);
  } finally { await Promise.all(sessions.map(session => session.close())); }
}, 60000);

it('backend süreci yenilendiğinde aynı yoklamayı ve ortak yazma bitişini kullanır', async () => {
  const workshop = await create(baseline + 600 * minute,15);
  const { id,start } = workshop;
  const writer = people[0];
  await enroll(workshop,[writer]);
  await clock(start-minute);
  await member(id,'participation/check-in',writer,'POST',key());
  const before = await cluster.spawn();
  await clock(start-minute,[before]);
  const room = await member(id,'lobby?room=1',writer,undefined,undefined,before);
  expect(room).toMatchObject({status:'gathering',serverTime:new Date(start-minute).toISOString(),room:{admitted:true,writingReady:false}});
  await before.kill();
  const after = await cluster.spawn();
  expect(after.pid).not.toBe(before.pid);
  try {
    await clock(start+15_000,[after]);
    const resumed = await member(id,'lobby?room=1',writer,undefined,undefined,after);
    expect(resumed).toMatchObject({status:'writing',serverTime:new Date(start+15_000).toISOString(),
      participation:{ attendance:room.participation.attendance },room:{admitted:true,writingReady:true,
        writingEndsAt:new Date(start+minute).toISOString()}});
    expect(await Participant.countDocuments({event:id,user:writer.id,roomEnteredAt:{$type:'date'}})).toBe(1);
  } finally { await after.kill(); }
}, 30000);

it('completes a 15-writer event through HTTP with moderation, corrections, privacy, and export', async () => {
  const writers = people.slice(0, 15);
  const event = await create(baseline, 15);
  const { id, start } = event;
  const owners = new Map(writers.map((row, index) => [row.id, index]));
  await enroll(event, writers);
  expect((await request(primary, `${eventPath}/${id}/room`, outsider)).status).toBe(404);
  expect((await request(primary, `${eventPath}/${id}/room`)).status).toBe(401);
  expect(JSON.stringify(await ok(primary, `${eventPath}/${id}`, writers[0]))).not.toMatch(/prompt|contentHash/);
  await enter(event, writers);
  const drafts = await Promise.all(writers.map(who => claim(id, who)));
  const originals = writers.map((_, index) => `Yağmur dindi ve pencere açıldı. ${'Bir rüzgâr esti. '.repeat(index % 4)}\n\nSentetik metin ${index + 1}.`.trim());
  for (const [index, who] of writers.entries()) {
    const state = await member(id, 'draft', who, 'PUT', { ...drafts[index], text: originals[index] });
    drafts[index].revision = state.text.revision;
  }
  const resumed = await member(id, 'text', writers[0], undefined, undefined, second);
  expect(resumed.draft.text).toBe(originals[0]);
  const previous = drafts[0];
  drafts[0] = await claim(id, writers[0], previous.revision, second);
  expect((await request(primary, `${eventPath}/${id}/draft`, writers[0], 'PUT', { ...previous, text: 'Eski cihaz içeriği.' })).status).toBe(409);
  const invalid = await member(id, 'submission', writers[14], 'PUT', { ...drafts[14], text: 'kelime '.repeat(25), confirmed: true });
  expect(invalid.outcome).toBe('invalid');
  const early = await Promise.all(writers.slice(0, 8).map((who, index) => member(id, 'submission', who, 'PUT',
    { ...drafts[index], text: originals[index], confirmed: true }, index % 2 ? second : primary)));
  expect(early.every(row => row.outcome === 'early')).toBe(true);
  await frozen(id, start + minute + 1);
  const stored = await Text.find({ event: id }).lean();
  expect(stored).toHaveLength(15);
  expect(stored.filter(row => row.submission.kind === 'automatic')).toHaveLength(7);
  const auto = stored.find(row => row.submission.kind === 'automatic');
  expect(auto?.submission, JSON.stringify(await Text.collection.findOne({ _id: auto._id }))).toMatchObject({
    savedAt: expect.any(Date), submittedAt: expect.any(Date), revision: expect.any(Number),
  });
  expect(await Participant.countDocuments({ event: id, enteredWritingAt: { $type: 'date' } })).toBe(15);
  expect(stored.map(row => ({ group: row.reviewGroup ?? null, kind: row.submission.kind }))).not.toContainEqual({ group: null, kind: 'automatic' });
  const late = await member(id, 'submission', writers[14], 'PUT', {
    ...drafts[14], confirmed: true, submittedAt: new Date(start).toISOString(), text: 'GEÇ ÖZEL KURTARMA',
  });
  expect(late.text.submission.text).toBe(originals[14]);
  expect(late.text.recovery.some(row => row.text === 'GEÇ ÖZEL KURTARMA')).toBe(true);
  const opening = (await readEvent(id)).revision;
  const opens = await Promise.all([primary, second].map(node => request(node, `${adminPath}/${id}/reviews`, staff, 'POST',
    { action: 'open', revision: opening })));
  expect(opens.map(row => row.status)).toEqual([200, 200]);
  const reviews = await Review.find({ event: id }).lean();
  expect(reviews).toHaveLength(75);
  const textById = new Map(stored.map(row => [uid(row), row]));
  expect(reviews.every(row => String(row.reviewer) !== String(textById.get(String(row.submission)).user))).toBe(true);
  const sampleReview = reviews[0];
  const itsOwner = writers[owners.get(String(textById.get(String(sampleReview.submission)).user))];
  expect((await request(primary, `${eventPath}/${id}/reviews/${sampleReview.assignment}`, itsOwner)).status).toBe(404);
  const reviewer = writers[owners.get(String(sampleReview.reviewer))];
  const anonymous = await member(id, `reviews/${sampleReview.assignment}`, reviewer);
  expect(JSON.stringify(anonymous)).not.toMatch(/reviewerId|authorId|kullaniciAdi|Sentetik-|@example/);
  const incompleteWriter = writers[14];
  const skipped = reviews.filter(row => String(row.reviewer) === incompleteWriter.id);
  const completed = reviews.filter(row => String(row.reviewer) !== incompleteWriter.id);
  for (const row of completed) {
    const who = writers[owners.get(String(row.reviewer))];
    const author = owners.get(String(textById.get(String(row.submission)).user));
    const value = author <= 1 ? 5 : author === 2 ? 4 : author === 3 ? 3 : 2;
    await reviewOp(id, who, row.assignment, { action: 'complete', scores: scores(value),
      ...(author % 2 === 0 && { feedback: 'Sentetik özel geri bildirim.' }) });
  }
  let extra;
  for (const who of writers.slice(0, 14)) {
    extra = await member(id, 'reviews/extra', who, 'POST', { requestId: randomUUID() });
    if (extra.assignment) {
      const assigned = await Review.findOne({ event: id, assignment: extra.assignment }).lean();
      const author = owners.get(String(textById.get(String(assigned.submission)).user));
      await reviewOp(id, who, extra.assignment, { action: 'complete', scores: scores(author <= 1 ? 5 : author === 2 ? 4 : author === 3 ? 3 : 2) });
      break;
    }
  }
  expect(extra.assignment).toBeTruthy();
  await member(id, 'reviews/technical', writers[3], 'POST', {});
  await clock(start + 2 * minute + 5);
  await member(id, 'reviews', writers[0]);
  await reviewOp(id, incompleteWriter, skipped[0].assignment, { action: 'late', feedback: 'Sentetik geç yorum.' });
  const preview = await ok(primary, `${adminPath}/${id}/reviews?view=preview`, staff);
  expect(preview.items.length).toBe(15);
  const beforePublication = await ok(primary, `${adminPath}/${id}/archive/download?type=filtered&categories=results`, staff);
  const info = async bytes => JSON.parse(await (await JSZip.loadAsync(bytes)).file('00_Arsiv_Bilgileri.json').async('string'));
  expect((await info(beforePublication)).preliminary).toBe(true);
  await action(id, 'reviews', 'finalize');
  await action(id, 'reviews', 'publish');
  expect((await request(primary, `${eventPath}/${id}/leaderboard`)).status).toBe(404);
  expect((await request(primary, `${eventPath}/${id}/archive`, outsider)).status).toBe(404);
  const results = await Promise.all(writers.map(who => member(id, 'results', who)));
  expect(results[0].items[0]).toMatchObject({ rank: 1, averageScore: 20 });
  expect(results[1].items[0].rank).toBe(1);
  expect(results[2].items[0].rank).toBe(3);
  expect(results[0].items).toHaveLength(1);
  expect(await Notification.countDocuments({ liveWritingEvent: id })).toBe(15);
  const inbox = await ok(primary, '/api/notifications', writers[0]);
  expect(inbox.items).toMatchObject([{ liveWritingEventId: id, sender: null, text: expect.stringContaining('başarısı') }]);
  expect(JSON.stringify(inbox)).not.toMatch(/Sentetik özel|reviewer|averageScore/);
  expect((await ok(primary, '/api/notifications', outsider)).items).toEqual([]);
  expect(await Award.countDocuments({ event: id, kind: 'rank_1', valid: true })).toBe(2);

  const reported = completed.find(row => owners.get(String(textById.get(String(row.submission)).user)) === 0);
  const moderation = `${moderatorPath}/${id}/cases/${reported.assignment}`;
  await member(id, `reviews/${reported.assignment}/report`, writers[0], 'POST', { reason: 'irrelevant' });
  expect((await request(primary, `${moderatorPath}/${id}`, moderator)).status).toBe(404);
  await ok(primary, `${adminPath}/${id}/moderators/${moderator.id}`, staff, 'PATCH', { action: 'assign', reason });
  await ok(primary, moderation, moderator, 'POST', { action: 'claim', reason });
  await ok(primary, moderation, moderator, 'POST', { action: 'hide', reason });
  expect((await member(id, 'archive', writers[0])).feedback.find(row => row.id === reported.assignment)?.text).toBeNull();
  expect((await member(id, 'results', writers[0])).items[0].averageScore).toBe(20);
  await ok(primary, moderation, moderator, 'POST', { action: 'propose', reason });
  expect((await ok(second, `${adminPath}/${id}/moderation-cases/${reported.assignment}`, staff, 'POST', { action: 'accept', reason })).version).toBe(2);
  await action(id, 'reviews', 'publish');
  expect(await Version.countDocuments({ event: id })).toBe(2);
  expect(await Notification.countDocuments({ liveWritingEvent: id })).toBe(15);
  expect((await request(primary, `${adminPath}/${id}/archive/download?type=full`, moderator)).status).toBe(403);
  await ok(primary, `${adminPath}/${id}/leaderboard`, staff, 'POST', { revision: (await readEvent(id)).revision });
  const official = await ok(primary, `${eventPath}/${id}/leaderboard`);
  expect(official.items.find(row => row.rank === 1 && row.text)).toMatchObject({ text: originals[0], author: null });
  expect(official.items.find(row => row.rank === 1 && row.message)).not.toHaveProperty('averageScore');
  expect(JSON.stringify(official)).not.toContain('Sentetik özel geri bildirim.');
  await member(id, 'leaderboard-consent', writers[0], 'PATCH', { allowed: false });
  expect(JSON.stringify(await ok(primary, `${eventPath}/${id}/leaderboard`))).not.toContain(originals[0]);
  const achievement = (await member(id, 'achievements', writers[0])).items.find(row => row.kind === 'rank_1');
  expect((await member(id, `achievements/${achievement.id}`, writers[0], 'PATCH',
    { showAward: true, pinned: true, acknowledgeIdentityLink: true })).item.preferences).toMatchObject({ showAward: true, shareText: false, pinned: true });
  const note = await member(id, 'archive/note', writers[0], 'POST', {});
  await ok(primary, `/api/notes/${note.noteId}`, writers[0], 'PATCH', { content: 'Düzenlenmiş kişisel çalışma.' });
  expect((await member(id, 'archive/note', writers[0], 'POST', {})).noteId).toBe(note.noteId);
  expect((await member(id, 'archive', writers[0])).submission.text).toBe(originals[0]);
  expect(await Note.countDocuments({ 'liveWritingSource.event': id })).toBe(1);
  const full = await ok(primary, `${adminPath}/${id}/archive/download?type=full`, staff);
  const verified = await JSZip.loadAsync(full, { checkCRC32: true });
  const metadata = await info(full);
  expect(metadata).toMatchObject({ resultVersion: 2, preliminary: false, counts: { texts: 15 } });
  for (const file of metadata.files.filter(row => row.sha256)) {
    expect(createHash('sha256').update(await verified.file(file.name).async('nodebuffer')).digest('hex')).toBe(file.sha256);
  }
  expect(await verified.file('03_Metinler.json').async('string')).not.toContain('GEÇ ÖZEL KURTARMA');
  const completion = (await readEvent(id)).revision;
  await Promise.all([primary, second].map(node => ok(node, `${adminPath}/${id}/reviews`, staff, 'POST',
    { action: 'complete', revision: completion, reason })));
  expect((await readEvent(id)).status).toBe('completed');
  expect((await readEvent(id)).history.filter(row => row.action === 'reviews_complete')).toHaveLength(1);
  expect((await request(primary, `${adminPath}/${id}/reviews`, staff, 'POST', { action: 'open', revision: completion + 1 })).status).toBe(409);
  expect((await member(id, 'archive', writers[0])).submission.text).toBe(originals[0]);
  await User.updateOne({ _id: staff.id }, { $set: { role: 'user' } });
  try { expect((await request(primary, `${adminPath}/${id}/archive/download?type=full`, staff)).status).toBe(403); }
  finally { await User.updateOne({ _id: staff.id }, { $set: { role: 'admin' } }); }
  if (process.env.LIVE_WRITING_ACCEPTANCE_ARTIFACTS === 'true') {
    const directory = fileURLToPath(new URL('../../artifacts/canli-yazi-nihai-kabul/', import.meta.url));
    await mkdir(directory, { recursive: true });
    await writeFile(`${directory}/Birlikte_Yaziyoruz_Kabul_v2.zip`, full);
    const counts = { participants: await Participant.countDocuments({ event: id }), submissions: stored.length,
      reviews: await Review.countDocuments({ event: id }), validAwards: await Award.countDocuments({ event: id, valid: true }),
      versions: await Version.countDocuments({ event: id }), results: await Result.countDocuments({ event: id, version: 2 }),
      notices: await Notification.countDocuments({ liveWritingEvent: id }), receipts: await Receipt.countDocuments({ event: id }) };
    const finalResults = await Promise.all(writers.map(who => member(id, 'results', who)));
    await writeFile(`${directory}/sonuc-ozeti.json`, JSON.stringify({ eventNumber: (await readEvent(id)).eventNumber,
      counts, results: finalResults.map(row => row.items[0]), archiveVersion: metadata.resultVersion }, null, 2));
  }
}, 120000);

it('freezes a committed intake from the other HTTP process, including a crashed receiver', async () => {
  const event = await create(baseline + 50 * minute, 4);
  const writers = people.slice(0, 4);
  await enroll(event, writers);
  await enter(event, writers);
  const { id, start } = event;
  const drafts = await Promise.all(writers.map(who => claim(id, who)));
  const endpoint = `${eventPath}/${id}/submission`;
  const bodies = drafts.map((draft, index) => ({ ...draft, text: `Dayanıklı kabul metni ${index}.`, confirmed: true }));
  await clock(start + minute - 1);
  await primary.send('hold', { event: id });
  const paused = [
    request(primary, endpoint, writers[0], 'PUT', bodies[0]).catch(error => error),
    request(primary, endpoint, writers[1], 'PUT', bodies[1]).catch(error => error),
  ];
  await vi.waitFor(async () => expect(await Receipt.countDocuments({ event: id })).toBe(2), 8000);
  expect(await Text.countDocuments({ event: id, 'submission.kind': 'early' })).toBe(0);
  expect((await request(second, `${eventPath}/${id}/writer`, writers[0], 'PUT',
    { writerId: randomUUID(), revision: drafts[0].revision })).status).toBe(409);
  // The request on A was admitted while the FIFO was blocked. B closes the
  // event with zero tolerance and drains both accepted inputs.
  await clock(start + minute + 1, [second]);
  await primary.kill();
  expect((await Promise.all(paused)).every(row => row instanceof Error)).toBe(true);
  const freeze = await frozenWith(second, id);
  expect(freeze.finalizedAt).toBeTruthy();
  expect(await Receipt.countDocuments({ event: id })).toBe(0);
  for (const [index, who] of writers.slice(0, 2).entries()) {
    const replay = await ok(second, endpoint, who, 'PUT', bodies[index]);
    expect(replay).toMatchObject({ outcome: 'early', text: { submission: {
      text: bodies[index].text, submittedAt: new Date(start + minute - 1).toISOString() } } });
  }
  primary = await cluster.spawn();
  await clock(start + minute + 2);
  const late = await ok(primary, endpoint, writers[2], 'PUT', { ...bodies[2], submittedAt: new Date(start).toISOString() });
  expect(late.text.submission).toBeNull();
  expect(late.text.recovery[0].text).toBe(bodies[2].text);
  expect(await Text.countDocuments({ event: id, 'submission.kind': 'early' })).toBe(2);
}, 60000);

const frozenWith = (node, id) => ok(node, `${adminPath}/${id}/live`, staff);

it('rolls back a kill before receipt commit and retries a killed pool close on another process', async () => {
  const event = await create(baseline + 100 * minute, 3);
  const writers = people.slice(0, 3);
  await enroll(event, writers);
  await enter(event, writers);
  const { id, start } = event;
  const drafts = await Promise.all(writers.map(who => claim(id, who)));
  const endpoint = `${eventPath}/${id}/submission`;
  const submission = { ...drafts[0], text: 'İlk denemede yanıt kesildi.', confirmed: true };
  const firstFault = await primary.fault('acceptance');
  const failedReceipt = request(primary, endpoint, writers[0], 'PUT', submission).catch(error => error);
  await firstFault.reached;
  await primary.kill();
  expect(await failedReceipt).toBeInstanceOf(Error);
  expect(await Receipt.countDocuments({ event: id })).toBe(0);
  expect((await ok(second, endpoint, writers[0], 'PUT', submission)).outcome).toBe('early');
  primary = await cluster.spawn();
  await clock(start + minute - 1);
  await primary.send('hold', { event: id });
  const last = request(primary, endpoint, writers[1], 'PUT',
    { ...drafts[1], text: 'Kesinleştirme kurtarma metni.', confirmed: true });
  await vi.waitFor(async () => expect(await Receipt.countDocuments({ event: id })).toBe(1), 8000);
  await clock(start + minute + 1, [second]);
  const closeFault = await second.fault('freeze');
  const failedFreeze = frozenWith(second, id).catch(error => error);
  await closeFault.reached;
  await second.kill();
  expect(await failedFreeze).toBeInstanceOf(Error);
  expect((await Event.findById(id)).finalizedAt).toBeUndefined();
  expect(await Receipt.countDocuments({ event: id })).toBe(1);
  second = await cluster.spawn();
  await clock(start + minute + 2, [second]);
  expect((await frozenWith(second, id)).finalizedAt).toBeTruthy();
  await primary.send('release');
  expect(await last).toMatchObject({ status: 200, data: { outcome: 'early' } });
  expect(await Receipt.countDocuments({ event: id })).toBe(0);
  expect(await Text.countDocuments({ event: id, 'submission.kind': 'early' })).toBe(2);
}, 75000);

it('orders pause and extension against receipts on independent processes', async () => {
  const event = await create(baseline + 150 * minute, 3);
  const writers = people.slice(0, 3);
  await enroll(event, writers);
  await enter(event, writers);
  const { id, start } = event;
  const [one, two, three] = await Promise.all(writers.map(who => claim(id, who)));
  const endpoint = `${eventPath}/${id}/submission`;
  await clock(start + 900);
  await primary.send('hold', { event: id });
  const original = request(primary, endpoint, writers[0], 'PUT', { ...one, text: 'Moladan önce ulaştı.', confirmed: true });
  await vi.waitFor(async () => expect(await Receipt.countDocuments({ event: id })).toBe(1), 8000);
  await clock(start + 1000, [second]);
  await action(id, 'live', 'pause', {}, second);
  expect((await request(second, endpoint, writers[1], 'PUT', { ...two, text: 'Molada geldi.', confirmed: true })).status).toBe(409);
  await clock(start + 2000, [second]);
  await action(id, 'live', 'resume', {}, second);
  await clock(start + 50000, [second]);
  await action(id, 'live', 'extend', { minutes: 1 }, second);
  await clock(start + 62000, [second]);
  expect((await ok(second, endpoint, writers[2], 'PUT', { ...three, text: 'Uzatmada gönderildi.', confirmed: true })).outcome).toBe('early');
  await primary.send('release');
  expect(await original).toMatchObject({ status: 200, data: { outcome: 'early' } });
}, 50000);

it('keeps 50 active positions after 75 HTTP applications, offer expiration, and postponement', async () => {
  const event = await create(baseline + 200 * minute, 50);
  const { id, start } = event;
  const applications = await enroll(event, people);
  expect(applications.filter(row => row.participation.status === 'reserved')).toHaveLength(50);
  expect(applications.filter(row => row.participation.status === 'waitlisted')).toHaveLength(25);
  expect(await Participant.countDocuments({ event: id, status: 'confirmed' })).toBe(50);
  const first = people[applications.findIndex(row => row.participation.status === 'reserved')];
  await member(id, 'participation/withdraw', first, 'POST', key());
  const candidate = await Participant.findOne({ event: id, status: 'offered' }).lean();
  expect(candidate).toBeTruthy();
  await clock(+candidate.offerExpiresAt + 1);
  const offered = await Participant.findOne({ event: id, status: 'waitlisted' }).sort('queueOrder').lean();
  const next = people.find(who => who.id === String(offered.user));
  const offer = await ok(primary, `${eventPath}/${id}`, next);
  expect(offer.item.participation.status).toBe('offered');
  await member(id, 'participation/confirm', next, 'POST', key({ offerVersion: offer.item.participation.offer.version }));
  expect(await Participant.countDocuments({ event: id })).toBe(75);
  expect(await Participant.countDocuments({ event: id, status: 'confirmed' })).toBe(50);
  expect(await Participant.countDocuments({ event: id, status: 'expired' })).toBe(1);
  const follow = { ...event.body, requestId: randomUUID(), startsAt: formatted(start + 45 * minute),
    registrationOpensAt: formatted(start + 5 * minute), registrationClosesAt: formatted(start + 15 * minute),
    confirmation: { opensAt: formatted(start + 16 * minute), closesAt: formatted(start + 38 * minute) } };
  const followUp = await ok(primary, `${adminPath}/${id}/follow-ups`, staff, 'POST', follow);
  const invitations = await ok(primary, `${adminPath}/${followUp.item._id}/invitations`, staff, 'POST',
    { revision: followUp.item.revision, reason });
  expect(invitations.prepared).toBeGreaterThan(0);
  expect(await Participant.countDocuments({ event: followUp.item._id })).toBe(0);
  await action(id, 'status', 'postpone', { startsAt: formatted(start + 45 * minute),
    registrationOpensAt: formatted(start + 5 * minute), registrationClosesAt: formatted(start + 15 * minute),
    confirmation: { opensAt: formatted(start + 16 * minute), closesAt: formatted(start + 38 * minute) } });
  expect(await Participant.countDocuments({ event: id, status: 'confirmed' })).toBe(0);
  expect((await request(primary, `${eventPath}/${id}/participation/confirm`, next, 'POST', key())).status).toBe(409);
  await clock(start + 18 * minute);
  await action(id, 'status', 'approve', { allowSmall: true });
  const reserved = await Participant.find({ event: id, status: 'reserved' }).lean();
  expect(reserved).toHaveLength(50);
  const eligible = new Set(reserved.map(row => String(row.user)));
  const confirmed = people.filter(who => eligible.has(who.id));
  await Promise.all(confirmed.map(who => member(id, 'participation/confirm', who, 'POST', key({ scheduleVersion: 2 }))));
  const rescheduled = { id, start: start + 45 * minute, scheduleVersion: 2 };
  await enter(rescheduled, confirmed);
  const drafts = await Promise.all(confirmed.map(who => claim(id, who)));
  await Promise.all(confirmed.map((who,index) => member(id, 'submission', who, 'PUT',
    { ...drafts[index], text: `Ertelenen oturumun metni ${index+1}.`, confirmed: true })));
  await frozen(id, rescheduled.start + minute + 1);
  await action(id, 'reviews', 'open');
  const assignments = await Review.find({ event: id }).lean();
  expect(assignments).toHaveLength(250);
  const byAccount = new Map(confirmed.map(who => [who.id, who]));
  await Promise.all(assignments.map(row => reviewOp(id, byAccount.get(String(row.reviewer)), row.assignment,
    { action: 'complete', scores: scores(4) })));
  await clock(rescheduled.start + 2 * minute + 5);
  await frozenWith(second, id);
  await action(id, 'reviews', 'finalize');
  await action(id, 'reviews', 'publish');
  await action(id, 'reviews', 'complete');
  expect(await Result.countDocuments({ event: id, version: 1 })).toBe(50);
  expect(await Notification.countDocuments({ liveWritingEvent: id })).toBe(50);
  expect((await readEvent(id)).status).toBe('completed');
}, 120000);

it.each([
  { count: 3, type: 'unscored', expectedGroups: 1, ranking: false },
  { count: 3, type: 'scored', expectedGroups: 1, ranking: false },
  { count: 16, type: 'scored', expectedGroups: 2, ranking: true },
])('validates $count writers and $type with real assignments and result calculation', async ({ count, type, expectedGroups, ranking }) => {
  const event = await create(baseline + 250 * minute, count, {}, type);
  const writers = people.slice(0, count);
  const { id, start } = event;
  await enroll(event, writers);
  await enter(event, writers);
  const drafts = await Promise.all(writers.map(who => claim(id, who)));
  await Promise.all(writers.map((who,index) => member(id, 'submission', who, 'PUT',
    { ...drafts[index], text: `Grup denemesi ${index}.`, confirmed: true })));
  await frozen(id, start + minute + 1);
  await action(id, 'reviews', 'open');
  const rows = await Review.find({ event: id }).lean();
  expect(new Set(rows.map(row => row.group)).size).toBe(expectedGroups);
  const byWriter = new Map(writers.map(who => [who.id,who]));
  await Promise.all(rows.map(row => reviewOp(id, byWriter.get(String(row.reviewer)), row.assignment,
    { action: 'complete', ...(type === 'scored' ? { scores: scores(4) } : {}), feedback: 'Grup deneme yorumu.' })));
  await clock(start + 2 * minute + 3);
  await member(id, 'reviews', writers[0]);
  await action(id, 'reviews', 'finalize');
  await action(id, 'reviews', 'publish');
  expect(await Result.countDocuments({ event: id, rank: 1 })).toBe(ranking ? count : 0);
  expect(await Award.countDocuments({ event: id, kind: 'rank_1' })).toBe(ranking ? count : 0);
  const result = (await member(id, 'results', writers[0])).items[0];
  expect(result.averageScore).toBe(type === 'scored' ? 16 : null);
  if (ranking) {
    expect((await member(id, 'achievements', writers[0])).items.some(row => /Grup [12] Birincisi/.test(row.title))).toBe(true);
    // All eligible writers turn off sharing before the official board is published.
    await Promise.all(writers.map(who => member(id, 'leaderboard-consent', who, 'PATCH', { allowed: false })));
    await ok(primary, `${adminPath}/${id}/leaderboard`, staff, 'POST', { revision: (await readEvent(id)).revision });
    expect((await ok(primary, `${eventPath}/${id}/leaderboard`)).items.every(row => !row.text && row.message)).toBe(true);
  }
}, 75000);

it('publishes scored beta and unscored meetup results for real groups of synthetic participants', async () => {
  const screenshots = {};
  const writers = people.slice(0, 17);
  const owners = new Map(writers.map((writer, index) => [writer.id, index]));
  const story = 'Sokağın sonunda bir lamba yanıyordu. Rüzgâr, duvarın dibindeki kâğıdı usulca kıpırdattı.\n\nKapıyı çalmadan önce durdu. Evin içindeki ses yıllardır kapalı olan bir çekmeceyi hatırlattı.\n\nSokağın geri kalanı sessizdi.';
  const liked = 'Pencerenin arkasındaki sessizlik açılışa güçlü bir atmosfer veriyor.';
  const improve = 'Kapı açılmadan hemen önce küçük bir ses ayrıntısı eklemeyi deneyebilirsin.';
  const long = 'İlk paragraftaki ayrıntılar mekânı kuruyor. Kâğıdın rüzgârda kıpırdaması sokağın sessizliğini somutlaştırıyor. Kapıdan gelen ses, karakterin geçmişine ince bir iz bırakıyor. Yürüyüş, duraksama ve son cümle arasındaki ritim de merakı taşıyor. Çekmece ile kapı arasında kurulan bağ, okuma bittikten sonra akılda kalıyor.';
  for (const [round, type] of ['scored', 'unscored'].entries()) {
    const event = await create(baseline + (380 + round * 70) * minute, 17, { maxWords: 160 }, type, 'meetup');
    const { id, start } = event;
    expect((await readEvent(id)).beta).toBe(!round);
    const { id: sibling } = await ok(primary, `${adminPath}/${id}/sessions`, staff, 'POST',
      { requestId: randomUUID(), startsAt: new Date(start + 15 * minute).toISOString(), totalCapacity: 15 });
    const result = (index = 0) => member(id, 'personal-result', writers[index]);
    await enroll(event, writers);
    expect(await Participant.countDocuments({ event: id, status: 'confirmed' })).toBe(17);
    expect((await request(primary, `${eventPath}/${sibling}/personal-result`, writers[0])).status).toBe(404);
    expect((await request(primary, `${eventPath}/${id}/personal-result`, outsider)).status).toBe(404);
    expect((await request(primary, `${eventPath}/${id}/personal-result`)).status).toBe(401);
    await enter(event, writers);
    const drafts = await Promise.all(writers.map(who => claim(id, who)));
    const originals = writers.map((_, index) => `${story}\n\nYazarın notu ${index + 1}.`);
    const submitted = writers.slice(0, 15);
    await Promise.all(submitted.map((who, index) => member(id, 'submission', who, 'PUT',
      { ...drafts[index], text: originals[index], confirmed: true })));
    await frozen(id, start + minute + 1);
    await member(id, 'recovery', writers[16], 'PUT', { ...drafts[16], text: 'Kişisel ve özel kurtarma metni.' });
    expect(await result(16)).toMatchObject({ state: 'no_submission', hasRecovery: true });
    expect(JSON.stringify(await result(16))).not.toContain('Kişisel ve özel kurtarma metni.');
    await action(id, 'reviews', 'open');
    expect(await result()).toMatchObject({ state: 'reviewing' });
    const assignment = await member(id, 'reviews', writers[0]);
    expect(assignment.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(assignment)).not.toContain(writers[1].name);
    const rows = await Review.find({ event: id }).sort('position _id').lean();
    const submissions = await Text.find({ event: id, reviewGroup: 1 }).select('user').lean();
    expect(submissions).toHaveLength(15);
    const targetIndex = new Map(submissions.map(row => [uid(row), owners.get(String(row.user))]));
    const groups = Map.groupBy(rows, row => targetIndex.get(String(row.submission)));
    const amounts = { 3: 1, 4: 2, 5: 0, 12: 2 };
    for (const [index, assigned] of groups) {
      const limit = round ? assigned.length : amounts[index] ?? assigned.length;
      for (const [position, row] of assigned.slice(0, limit).entries()) {
        const who = writers[owners.get(String(row.reviewer))];
        const points = index === 1 ? scores(1) : index === 2 ? scores(3) :
          { ...scores(4), originality: index === 13 && position === 0 ? 1 : 5 };
        const parts = index === 7 ? { liked } : index === 8 ? { improve } : index === 9 ? {} :
          { liked: position === 0 && index === 0 ? long : liked, improve };
        await reviewOp(id, who, row.assignment, { action: 'complete', ...(!round && { scores: points }),
          ...(index === 11 ? { feedback: 'Eski biçimde saklanan gerçek yorum.' } : { feedbackParts: parts }) });
      }
    }
    await clock(start + 2 * minute + 3);
    await member(id, 'reviews', writers[0]);
    if (!round) {
      screenshots.hazirlaniyor = await result();
      expect(screenshots.hazirlaniyor).toMatchObject({ state: 'preparing' });
      const late = groups.get(12)[2];
      await reviewOp(id, writers[owners.get(String(late.reviewer))], late.assignment,
        { action: 'late', feedbackParts: { improve: 'Kapanıştaki hareketi biraz daha açabilirsin.' } });
    }
    await action(id, 'reviews', 'finalize');
    expect(await result()).toMatchObject({ state: 'awaiting_approval' });
    expect(await result()).not.toHaveProperty('feedback');
    expect((await request(primary, `${eventPath}/${id}/archive/share-preview`, writers[0], 'POST', {})).status).toBe(404);
    expect((await request(primary, `${eventPath}/${id}/archive/note`, writers[0], 'POST', {})).status).toBe(404);
    await action(id, 'reviews', 'publish');
    const ready = await Promise.all(writers.map((_, index) => result(index)));
    expect(ready[0]).toMatchObject({ state: 'ready', version: 1, text: originals[0], event: { organizationKind: 'meetup', beta: !round } });
    expect((await ok(primary, `${eventPath}/archive?organization=meetup`, writers[0])).items)
      .toContainEqual(expect.objectContaining({ id, organizationKind: 'meetup', beta: !round }));
    expect((await ok(primary, `${eventPath}/archive?organization=meetup`, outsider)).items).toEqual([]);
    expect(ready[15]).toMatchObject({ state: 'no_submission', hasRecovery: false });
    expect(ready[16]).toMatchObject({ state: 'no_submission', hasRecovery: true });
    expect((await request(primary, `${eventPath}/${id}/personal-result`, writers[0])).headers.get('cache-control')).toBe('private, no-store');
    expect(JSON.stringify(ready[1])).not.toContain(originals[0]);
    expect(ready[0].feedback.every(row => !Object.hasOwn(row, 'scores') && !Object.hasOwn(row, 'reviewerId'))).toBe(true);
    for (const row of groups.get(0)) {
      const index = owners.get(String(row.reviewer));
      const visible = ready[0].feedback.find(item => item.id === row.assignment);
      expect(visible.reviewer).toEqual(index % 4 >= 2 ? { username: writers[index].name } : null);
    }
    expect(await Award.countDocuments({ event: id })).toBe(0);
    expect(await Result.countDocuments({ event: id, rank: { $ne: null } })).toBe(0);
    expect((await ok(primary, '/api/notifications', writers[0])).items).toContainEqual(expect.objectContaining({
      type: 'live_writing_feedback', liveWritingEventId: id, liveWritingOrganizationKind: 'meetup', sender: null,
    }));
    expect(await member(id, 'submission', writers[0], 'PUT',
      { ...drafts[0], text: 'Orijinali değiştirme denemesi.', confirmed: true })).toMatchObject({
      outcome: 'recovery', text: { submission: { text: originals[0] } },
    });
    const note = await member(id, 'archive/note', writers[0], 'POST', {});
    await ok(primary, `/api/notes/${note.noteId}`, writers[0], 'PATCH', { content: 'Düzenlenmiş kişisel çalışma.' });
    expect(await member(id, 'archive/note', writers[0], 'POST', {})).toMatchObject({ noteId: note.noteId, created: false });
    expect((await result()).text).toBe(originals[0]);
    const preview = (body = {}) => member(id, 'archive/share-preview', writers[0], 'POST', body);
    const previewDefault = await preview();
    expect(previewDefault.version).toBe(ready[0].version);
    expect(Object.keys(previewDefault.fields).sort()).toEqual(['date', 'event', 'feedbackCount', 'readers', 'timeZone', 'words']);
    expect((await preview({ selection: { beta: false } })).fields.event).not.toHaveProperty('beta');
    const betaOnly = (await preview({ selection: { event: false, beta: true } })).fields;
    expect(betaOnly.beta).toBe(round ? undefined : true);
    expect(betaOnly).not.toHaveProperty('event');
    const selected = await preview({ selection: { username: true, excerpt: true, score: true, radar: true, rank: true, award: true },
      excerpt: 'Sokağın sonunda bir lamba yanıyordu.' });
    expect(selected.fields).toMatchObject({ username: writers[0].name, excerpt: 'Sokağın sonunda bir lamba yanıyordu.' });
    expect(selected.fields).not.toHaveProperty('rank');
    expect(selected.fields.awards).toEqual([]);
    expect(JSON.stringify(selected)).not.toMatch(/reviewer|feedbackParts|Pencerenin arkasındaki/);
    expect((await request(primary, `${eventPath}/${id}/archive/share-preview`, outsider, 'POST', {})).status).toBe(404);
    expect((await request(primary, `${eventPath}/${id}/archive/share-preview`, writers[0], 'POST',
      { selection: { excerpt: true }, excerpt: 'Yazarın notu 2.' })).status).toBe(400);
    if (round) {
      expect(ready[9]).toMatchObject({ development: { scored: false, readers: 5, feedbackCount: 0, radar: { axes: [] } },
        evaluation: { averageScore: null } });
      expect(selected.fields).not.toHaveProperty('score');
      expect(selected.fields).not.toHaveProperty('radar');
      await ok(primary, `${adminPath}/${id}/leaderboard`, staff, 'POST', { revision: (await readEvent(id)).revision });
      expect(JSON.stringify(await ok(primary, `${eventPath}/${id}/leaderboard`))).toContain('Yazarın notu 1.');
      await member(id, 'leaderboard-consent', writers[0], 'PATCH', { allowed: false });
      expect(JSON.stringify(await ok(primary, `${eventPath}/${id}/leaderboard`))).not.toContain('Yazarın notu 1.');
      expect((await result()).text).toBe(originals[0]);
      screenshots.puansiz = ready[9]; screenshots.normal = ready[0];
    } else {
      expect(ready[0].development.relativeStrengths).toEqual(['originality']);
      expect(ready[1].evaluation.averageScore).toBe(4);
      expect(ready[2].development.relativeStrengths).toEqual([]);
      expect(ready.slice(3, 6).map(row => [row.evaluation.reviewCount, row.development.insufficient])).toEqual([[1, true], [2, true], [0, true]]);
      expect(ready[5].development.radar.axes).toEqual([]);
      expect(ready[7].feedback.every(row => row.feedbackParts.liked && !row.feedbackParts.improve)).toBe(true);
      expect(ready[8].feedback.every(row => !row.feedbackParts.liked && row.feedbackParts.improve)).toBe(true);
      expect(ready[11].feedback.every(row => row.text === 'Eski biçimde saklanan gerçek yorum.' && !row.feedbackParts)).toBe(true);
      expect(ready[12]).toMatchObject({ activity: { lateReceived: 1 }, development: { readers: 2, feedbackCount: 3 }, evaluation: { reviewCount: 2 } });
      expect(selected.fields).toMatchObject({ score: ready[0].evaluation.averageScore, radar: ready[0].development.radar });
      expect((await request(primary, `${adminPath}/${id}/leaderboard`, staff, 'POST', { revision: (await readEvent(id)).revision })).status).toBe(409);
      const hidden = groups.get(10)[0], revised = groups.get(13)[0];
      const moderate = (row, action) => ok(primary, `${adminPath}/${id}/reviews/${row.assignment}/moderation`, staff, 'PATCH', { action, reason });
      expect((await request(primary, `${eventPath}/${id}/reviews/${hidden.assignment}/report`, writers[0], 'POST', { reason: 'irrelevant' })).status).toBe(404);
      await member(id, `reviews/${hidden.assignment}/report`, writers[10], 'POST', { reason: 'irrelevant' });
      await moderate(hidden, 'hide');
      const moderated = await result(10);
      expect(moderated.feedback.some(row => row.id === hidden.assignment)).toBe(false);
      expect(moderated.evaluation).toEqual(ready[10].evaluation);
      await moderate(revised, 'invalidate');
      expect(await result(13)).toMatchObject({ state: 'awaiting_approval' });
      expect((await request(primary, `${eventPath}/${id}/archive/share-preview`, writers[13], 'POST', {})).status).toBe(404);
      await action(id, 'reviews', 'publish');
      const updated = await result(13);
      expect(updated).toMatchObject({ state: 'ready', version: 2, updated: true });
      expect(updated.feedback.some(row => row.id === revised.assignment)).toBe(false);
      expect(updated.evaluation.averageScore).toBeGreaterThan(ready[13].evaluation.averageScore);
      expect((await request(primary, `${eventPath}/${id}/archive/share-preview`, writers[13], 'POST', { version: 1 })).status).toBe(409);
      expect((await result(10)).feedback.some(row => row.id === hidden.assignment)).toBe(false);
      expect((await ok(primary, '/api/notifications', writers[13])).items).toContainEqual(expect.objectContaining({
        liveWritingEventId: id, type: 'live_writing_feedback', text: expect.stringContaining('güncellendi'),
      }));
      Object.assign(screenshots, { beta: ready[0], dusuk: ready[1], esit: ready[2], bir: ready[3], iki: ready[4], sifir: ready[5],
        olumlu: ready[7], oneri: ready[8], yorumsuz: ready[9], moderasyon: moderated, eski: ready[11], gec: ready[12],
        guncel: updated, 'teslim-yok': ready[15], kurtarma: ready[16] });
      await action(id, 'reviews', 'complete');
      // Seed earlier completed beta roots; the normal meetup still goes through classification on announcement.
      await Event.insertMany(Array.from({ length: 9 }, (_, index) => ({ name: 'Sentetik beta geçmişi', type: 'unscored',
        organizationKind: 'meetup', status: 'completed', beta: true, seriesNumber: 8000 + index,
        announcedAt: new Date(baseline - minute), seriesCompletedAt: new Date(baseline), requestId: randomUUID(), requestHash: randomUUID() })));
    }
  }
  if (process.env.LIVE_WRITING_RESULT_FIXTURES) {
    await writeFile(process.env.LIVE_WRITING_RESULT_FIXTURES, JSON.stringify(screenshots, null, 2));
  }
}, 120000);

it('publishes a modern Kalem Ustaları competition, its awards and a corrected result without sharing private records', async () => {
  const workshop = await create(baseline + 480 * minute, 37, { maxWords: 160 }, 'scored', 'contest');
  const { id, start } = workshop;
  const { id: sibling } = await ok(primary, `${adminPath}/${id}/sessions`, staff, 'POST',
    { requestId: randomUUID(), startsAt: new Date(start + 15 * minute).toISOString(), totalCapacity: 8 });
  const writers = people.slice(0, 37), active = writers.slice(0, 33), otherSession = writers.slice(33, 36);
  const withdrawing = writers[36];
  await enroll(workshop, writers);
  await member(id, 'participation/withdraw', withdrawing, 'POST', key());
  expect(await member(id, 'personal-result', withdrawing)).toMatchObject({ state: 'withdrawn', hasSubmission: false });
  for (const who of otherSession) await ok(primary, `${adminPath}/${id}/sessions/transfer`, staff, 'POST',
    { user: who.id, from: id, target: sibling, reason });
  await action(sibling, 'status', 'approve', { allowSmall: true });
  const secondSchedule = await readEvent(sibling);
  await clock(Date.parse(secondSchedule.confirmation.opensAt) + 1);
  for (const who of otherSession) await member(sibling, 'participation/confirm', who, 'POST', key());
  expect(await Participant.countDocuments({ event: sibling, status: 'confirmed' })).toBe(3);
  await enter(workshop, active);
  const story = 'Gecenin sonunda saatçi, çekmecedeki isimsiz mektubu buldu. Mürekkep çoktan kurumuş, kâğıdın köşesi yıpranmıştı.\n\nAvludan geçen rüzgâr tezgâhın üzerindeki ince talaşı kaldırdı. Saatçi mektubu okurken, çocukluğunda beklediği trenin sesini yeniden duydu.';
  const drafts = await Promise.all(active.map(who => claim(id, who)));
  const original = index => `${story}\n\nYazarın kaydı ${index + 1}.`;
  await Promise.all(active.slice(0, 30).map((who, index) => member(id, 'submission', who, 'PUT',
    { ...drafts[index], text: original(index), confirmed: true })));
  expect(await member(id, 'submission', active[32], 'PUT', { ...drafts[32], text: '…', confirmed: true }))
    .toMatchObject({ outcome: 'invalid' });
  await frozen(id, start + minute + 1);
  await member(id, 'recovery', active[31], 'PUT', { ...drafts[31], text: 'Kişisel kurtarma metni.' });
  expect(await member(id, 'personal-result', active[31])).toMatchObject({ state: 'no_submission', hasRecovery: true, submissionIssue: 'unverified' });
  expect(await member(id, 'personal-result', active[32])).toMatchObject({ state: 'no_submission', submissionIssue: 'invalid' });
  await action(id, 'reviews', 'open');
  expect(await member(id, 'personal-result', active[0])).toMatchObject({ state: 'reviewing' });
  const texts = await Text.find({ event: id, reviewGroup: { $gte: 1 } }).sort('reviewGroup _id').lean();
  const groups = Map.groupBy(texts, row => row.reviewGroup);
  expect([...groups.values()].map(group => group.length)).toEqual([15, 15]);
  const rows = await Review.find({ event: id }).sort('position _id').lean();
  const byTarget = Map.groupBy(rows, row => String(row.submission));
  const byWriter = new Map(writers.map(who => [who.id, who]));
  const [first, secondGroup] = [...groups.values()];
  const [gold, silver, bronze, high, low, last, one, two, none] = first.map(row => byWriter.get(String(row.user)));
  await member(id, 'visibility', gold, 'PATCH', { text: 'anonymous' });
  const revisionTarget = byTarget.get(uid(first[0]))[0];
  const assignments = await member(id, 'reviews', gold);
  expect(JSON.stringify(assignments)).not.toMatch(/Sentetik-|reviewerId|submissionId/);
  expect((await request(primary, `${eventPath}/${id}/reviews/${byTarget.get(uid(secondGroup[0]))[0].assignment}`, gold)).status).toBe(404);
  for (const [group, groupTexts] of groups) {
    for (const [index, text] of groupTexts.entries()) {
      const count = group === 1 ? ({ 6: 1, 7: 2, 8: 0 }[index] ?? 5) : 5;
      const targets = byTarget.get(uid(text));
      for (const [position, row] of targets.slice(0, count).entries()) {
        let points = [3,3,3,3];
        if (group === 1) points = [
          position ? [5,4,5,4] : [5,5,5,5], position ? [4,5,4,5] : [5,5,5,4], [4,4,4,5], [4,4,4,4], [2,2,2,2], [1,1,1,1],
        ][index] ?? points;
        else if (index < 4) points = [[5,5,5,4], [5,4,5,4], [4,5,4,5], [4,4,4,5]][index];
        await reviewOp(id, byWriter.get(String(row.reviewer)), row.assignment, { action: 'complete',
          scores: Object.fromEntries(scoringV1.criteria.map(({ id: criterion }, column) => [criterion, points[column]])),
          feedbackParts: { liked: 'Saatçinin duraksaması sahnenin ritmini kuruyor.', improve: 'Mektubu açmadan önceki sesi biraz belirginleştirebilirsin.' } });
      }
    }
  }
  await clock(start + 2 * minute + 3);
  await member(id, 'reviews', gold);
  const result = who => member(id, 'personal-result', who);
  expect(await result(gold)).toMatchObject({ state: 'preparing' });
  await action(id, 'reviews', 'finalize');
  expect(await result(gold)).toMatchObject({ state: 'awaiting_approval' });
  expect(await result(gold)).not.toHaveProperty('competition');
  expect((await request(primary, `${eventPath}/${id}/achievements`, gold)).status).toBe(404);
  expect((await request(primary, `${eventPath}/${id}/leaderboard`)).status).toBe(404);
  await action(id, 'reviews', 'publish');
  const pending = await result(gold);
  expect(pending.competition).toMatchObject({ awardState: 'pending', awards: [], publicPublished: false, placement: { group: 1, place: 1, sessionNumber: 1 } });
  expect(pending.feedback.every(row => !('scores' in row) && !('reviewerId' in row))).toBe(true);
  expect((await request(primary, `${eventPath}/${id}/personal-result`, outsider)).status).toBe(404);
  expect((await request(primary, `${eventPath}/${id}/personal-result`, otherSession[0])).status).toBe(404);
  expect((await request(primary, `${eventPath}/${sibling}/personal-result`, gold)).status).toBe(404);
  const adminPending = await readEvent(id);
  const adminPreview = await ok(primary, `${adminPath}/${id}/reviews?view=preview&group=1`, staff);
  expect(adminPreview.items[0].awardCandidates).toEqual(expect.arrayContaining([expect.stringContaining('Birincisi')]));
  const approve = who => ok(primary, `${adminPath}/${id}/achievements`, who, 'POST', { revision: adminPending.revision, reason });
  expect((await request(primary, `${adminPath}/${id}/achievements`, moderator, 'POST', { revision: adminPending.revision, reason })).status).toBe(403);
  expect((await request(primary, `${adminPath}/${id}/leaderboard`, moderator, 'POST', { revision: adminPending.revision })).status).toBe(403);
  expect((await request(primary, `${adminPath}/${id}/achievements`, gold, 'POST', { revision: adminPending.revision, reason })).status).toBe(403);
  await approve(staff);
  const awardCount = await Award.countDocuments({ event: id });
  await approve(staff);
  expect(await Award.countDocuments({ event: id })).toBe(awardCount);
  const states = await Promise.all([gold, silver, bronze, high, low, last, one, two, none, ...secondGroup.slice(0, 4).map(row => byWriter.get(String(row.user)))].map(result));
  const [golden, silvery, bronzed, highResult, lowResult, lastResult, oneResult, twoResult, noneResult, ...tieResults] = states;
  expect([golden, silvery, bronzed].map(row => row.competition.awards.find(award => award.trophy).trophy)).toEqual(['gold', 'silver', 'bronze']);
  const appearancePath = `${adminPath}/${id}/result-theme`;
  // A previous release may have configured a theme whose artwork was later removed.
  await Event.updateOne({ _id: id }, { $set: { resultThemeId: 'yagmur-sokagi' } });
  const themeBefore = await result(gold);
  const eventBefore = await readEvent(id);
  const appearanceBody = { themeId: 'plain', revision: eventBefore.revision };
  expect(themeBefore.event.resultThemeId).toBe('yagmur-sokagi');
  expect((await request(primary, appearancePath, gold, 'PATCH', appearanceBody)).status).toBe(403);
  expect((await request(primary, appearancePath, staff, 'PATCH', { ...appearanceBody, revision: eventBefore.revision - 1 })).status).toBe(409);
  expect(await ok(primary, appearancePath, staff, 'PATCH', appearanceBody)).toEqual({ themeId: 'plain' });
  expect(await result(gold)).toEqual({ ...themeBefore, event: { ...themeBefore.event, resultThemeId: 'plain' } });
  const eventAfter = await readEvent(id);
  expect(eventAfter.reviewResultVersion).toBe(eventBefore.reviewResultVersion);
  expect(eventAfter.resultsPublication).toEqual(eventBefore.resultsPublication);
  expect(await Award.countDocuments({ event: id })).toBe(awardCount);
  await Event.updateOne({ _id: id }, { $unset: { resultThemeId: 1 } });
  expect(golden.competition.awards.some(award => award.criterion)).toBe(true);
  expect(golden.competition.anonymous).toBe(true);
  expect(highResult.competition.placement.place).toBe(4);
  expect(highResult.competition.awards.some(award => award.trophy)).toBe(false);
  expect(lowResult.evaluation.averageScore).toBe(8);
  expect(lastResult.evaluation.averageScore).toBe(4);
  expect([oneResult, twoResult, noneResult].map(row => [row.evaluation.reviewCount, row.competition.placement, row.competition.awards]))
    .toEqual([[1, null, []], [2, null, []], [0, null, []]]);
  expect(noneResult.development.radar.axes).toEqual([]);
  expect(tieResults.map(row => row.competition.placement.place)).toEqual([1, 2, 2, 4]);
  expect(tieResults[1].competition.awards.find(award => award.trophy).trophy).toBe('silver');
  expect(tieResults[2].competition.awards.find(award => award.trophy).trophy).toBe('silver');
  expect((await ok(primary, '/api/notifications', gold)).items).toContainEqual(expect.objectContaining({
    type: 'live_writing_feedback', liveWritingOrganizationKind: 'contest', liveWritingEventId: id, sender: null,
  }));
  const trophy = golden.competition.awards.find(award => award.trophy);
  const criterion = golden.competition.awards.find(award => award.criterion);
  const awardPath = id => `achievements/${id}`;
  const preferences = (award, changes) => member(id, awardPath(award.id), gold, 'PATCH', changes);
  const preferenceError = (who, award, changes) => request(primary, `${eventPath}/${id}/${awardPath(award.id)}`, who, 'PATCH', changes);
  expect(trophy.preferences).toEqual({ showAward: false, shareText: false, pinned: false });
  expect((await preferenceError(gold, trophy, { pinned: true })).status).toBe(409);
  expect((await preferenceError(gold, trophy, { showAward: true })).status).toBe(400);
  expect((await preferenceError(silver, trophy, { showAward: true, acknowledgeIdentityLink: true })).status).toBe(404);
  expect((await preferenceError(gold, trophy, { rank: 1, averageScore: 20 })).status).toBe(400);
  const publicProfile = `/api/public/profile/${gold.id}/workshop-achievements`;
  const profilePath = `${publicProfile}?organization=contest`;
  const listProfile = async view => (await ok(primary, `${profilePath}&view=${view}&format=summary`)).items;
  const publicTextPath = `${publicProfile}/text/${id}`;
  expect(await listProfile('awards')).toEqual([]);
  expect(await listProfile('texts')).toEqual([]);
  expect((await request(primary, publicTextPath)).status).toBe(404);
  await preferences(trophy, { shareText: true, acknowledgeIdentityLink: true, version: 1 });
  expect(await listProfile('awards')).toEqual([]);
  const [textCard] = await listProfile('texts');
  expect(textCard).toMatchObject({ excerpt: golden.text.slice(0, 180), hasMore: true, event: { id } });
  expect(JSON.stringify(textCard)).not.toMatch(/"trophy"|"rank"|"exerciseTitle"|"text"|"group"|"earnedAt"/);
  expect(await ok(primary, publicTextPath)).toMatchObject({ text: golden.text });
  await preferences(trophy, { shareText: false });
  expect((await request(primary, publicTextPath)).status).toBe(404);
  const share = (who, selection, version = 1) => member(id, 'archive/share-preview', who, 'POST', { selection, version });
  expect((await share(gold, { award: true, criterionAwards: true })).fields).toMatchObject({ awards: [], criterionAwards: [] });
  const png = (who, selection, version) => member(id, 'archive/share-preview', who, 'POST', { selection, version, purpose: 'png' });
  const pngSelection = { award: true, criterionAwards: true };
  expect((await png(gold, pngSelection, 1)).fields).toMatchObject({ awards: [{ trophy: 'gold' }],
    criterionAwards: expect.arrayContaining([expect.objectContaining({ criterion: criterion.criterion })]) });
  expect((await result(gold)).competition.awards.find(row => row.id === trophy.id).preferences.showAward).toBe(false);
  expect((await share(high, { rank: true })).fields.rank).toMatchObject({ group: 1, place: 4 });
  await preferences(trophy, { showAward: true, pinned: true, acknowledgeIdentityLink: true, version: 1 });
  await preferences(criterion, { showAward: true, acknowledgeIdentityLink: true, version: 1 });
  const shared = await share(gold, { award: true, criterionAwards: true, rank: true, score: true, radar: true });
  expect(shared.fields).toMatchObject({ awards: [{ trophy: 'gold' }], criterionAwards: [{ criterion: criterion.criterion }],
    score: golden.evaluation.averageScore, radar: golden.development.radar });
  expect(shared.fields).not.toHaveProperty('username');
  expect(JSON.stringify(shared.fields)).not.toMatch(/feedbackParts|Saatçinin duraksaması|reviewerId/);
  expect((await share(gold, { award: true })).fields.awardContext).toMatchObject({ group: 1, showGroup: true, sessionNumber: 1 });
  expect(tieResults[1].competition.placement).toMatchObject({ group: 2, place: 2, tied: true });
  expect((await ok(primary, `${profilePath}&view=awards`)).items).toContainEqual(expect.objectContaining({ trophy: 'gold', pinned: true }));
  expect((await ok(primary, `${profilePath}&view=texts`)).items).toEqual([]);
  await preferences(trophy, { shareText: true, acknowledgeIdentityLink: true, version: 1 });
  await preferences(criterion, { shareText: true, acknowledgeIdentityLink: true, version: 1 });
  expect(await listProfile('texts')).toHaveLength(1);
  expect((await ok(primary, `${profilePath}&view=texts`)).items[0].text).toBe(golden.text);
  const [awardCard] = await listProfile('awards');
  expect(JSON.stringify(awardCard)).not.toMatch(/"excerpt"|"text"|"exerciseTitle"/);
  await preferences(trophy, { shareText: false, showAward: false, version: 1 });
  const hidden = await result(gold);
  expect(hidden.competition.awards.find(award => award.id === trophy.id).preferences).toMatchObject({ showAward: false, pinned: false, shareText: false });
  expect(hidden.competition.awards.find(award => award.id === criterion.id).preferences.shareText).toBe(false);
  expect((await request(primary, publicTextPath)).status).toBe(404);
  expect((await share(gold, { award: true })).fields.awards).toEqual([]);
  await preferences(trophy, { showAward: true, acknowledgeIdentityLink: true });
  const sessionAwards = await readEvent(id);
  const boardPath = `${eventPath}/${id}/leaderboard`;
  expect((await request(primary, `${boardPath}?format=summary`)).status).toBe(404);
  await ok(primary, `${adminPath}/${id}/leaderboard`, staff, 'POST', { revision: sessionAwards.revision });
  expect((await ok(primary, boardPath)).items).toContainEqual(expect.objectContaining({ text: golden.text, rank: 1, group: 1 }));
  const board = await ok(primary, `${boardPath}?format=summary`);
  expect(board.groups.map(group => group.number)).toEqual([1, 2]);
  expect(board.sessions.map(session => session.id)).toEqual([id]);
  expect(board.groups[1].items.filter(row => row.rank === 2).map(row => row.tied)).toEqual([true, true]);
  expect(board.groups.flatMap(group => group.items).every(row => row.rank <= 3)).toBe(true);
  expect(JSON.stringify(board)).not.toMatch(/averageScore|reviewCount|feedback|submission/);
  expect(JSON.stringify(board)).not.toContain(gold.name);
  const publicEntry = board.groups[0].items.find(row => row.rank === 1);
  expect(publicEntry).toMatchObject({ author: null, trophy: 'gold', ref: expect.stringMatching(/^[a-f\d]{64}$/) });
  const officialTextPath = `${boardPath}/text/${publicEntry.ref}`;
  expect(await ok(primary, officialTextPath)).toMatchObject({ author: null, text: golden.text });
  await preferences(trophy, { showAward: false, version: 1 });
  expect(await ok(primary, `${boardPath}?format=summary`)).toEqual(board);
  await preferences(trophy, { shareText: true, acknowledgeIdentityLink: true, version: 1 });
  await member(id, 'leaderboard-consent', gold, 'PATCH', { allowed: false });
  const revoked = await result(gold);
  expect(revoked.competition).toMatchObject({ publicPublished: true, publicationAllowed: false, placement: { place: 1 } });
  const official = (await ok(primary, boardPath)).items.find(row => row.rank === 1 && row.group === 1);
  expect(official).toEqual({ rank: 1, group: 1, message: expect.any(String) });
  expect((await request(primary, officialTextPath)).status).toBe(404);
  expect(await ok(primary, publicTextPath)).toMatchObject({ text: golden.text });
  const note = await member(id, 'archive/note', gold, 'POST', {});
  await ok(primary, `/api/notes/${note.noteId}`, gold, 'PATCH', { content: 'Düzenlenebilir not.' });
  expect(await member(id, 'archive/note', gold, 'POST', {})).toEqual({ noteId: note.noteId, created: false });
  expect((await result(gold)).text).toBe(golden.text);
  const worksPath = `${eventPath}/archive?view=works&organization=contest`;
  expect((await request(primary, worksPath)).status).toBe(401);
  expect((await ok(primary, worksPath, gold)).items).toContainEqual(expect.objectContaining({ id, original: true, result: 'ready', noteId: note.noteId }));
  expect((await ok(primary, worksPath, outsider)).items).toEqual([]);
  expect((await request(primary, `${eventPath}/${id}/archive/work`, outsider)).status).toBe(404);
  expect(await member(id, 'archive/work', gold)).toMatchObject({ manuscript: { text: golden.text }, ready: true });
  expect(await member(id, 'archive/recovery-note', gold, 'POST', { key: 'original' })).toEqual({ noteId: note.noteId, created: false });
  const recovered = await member(id, 'archive/work', active[31]);
  expect(recovered).toMatchObject({ manuscript: null, ready: false, copies: [{ text: 'Kişisel kurtarma metni.' }] });
  const recoveryKey = recovered.copies[0].key;
  const recoveryNote = await member(id, 'archive/recovery-note', active[31], 'POST', { key: recoveryKey });
  expect(recoveryNote.created).toBe(true);
  expect(await member(id, 'archive/recovery-note', active[31], 'POST', { key: recoveryKey })).toEqual({ noteId: recoveryNote.noteId, created: false });
  expect((await ok(primary, `${eventPath}/archive?organization=all`, gold)).items)
    .toContainEqual(expect.objectContaining({ id, organizationKind: 'contest' }));
  await ok(primary, `${adminPath}/${id}/reviews/${revisionTarget.assignment}/moderation`, staff, 'PATCH', { action: 'invalidate', reason });
  expect(await result(gold)).toMatchObject({ state: 'awaiting_approval' });
  expect((await request(primary, `${eventPath}/${id}/results`, gold)).status).toBe(404);
  expect((await request(primary, `${eventPath}/${id}/archive/share-preview`, gold, 'POST', { selection: { award: true }, version: 1 })).status).toBe(404);
  expect((await ok(primary, `${profilePath}&view=awards`)).items).toEqual([]);
  expect((await request(primary, publicTextPath)).status).toBe(404);
  expect(await member(id, 'archive/work', gold)).toMatchObject({ manuscript: { text: golden.text }, ready: false });
  expect((await request(primary, boardPath)).status).toBe(404);
  await action(id, 'reviews', 'publish');
  expect((await result(gold)).competition).toMatchObject({ placement: { place: 2 }, awards: [], awardState: 'pending' });
  expect((await png(gold, pngSelection, 2)).fields).toMatchObject({ awards: [], criterionAwards: [] });
  expect((await request(primary, `${eventPath}/${id}/archive/share-preview`, gold, 'POST', { selection: { rank: true }, version: 1 })).status).toBe(409);
  await ok(primary, `${adminPath}/${id}/achievements`, staff, 'POST', { revision: (await readEvent(id)).revision, reason });
  const updated = await result(gold);
  expect(updated).toMatchObject({ version: 2, updated: true, competition: { awardsChanged: true, awardState: 'approved' } });
  expect(updated.competition.awards.find(award => award.trophy).trophy).toBe('silver');
  expect(updated.competition.awards.find(award => award.trophy).preferences.showAward).toBe(false);
  expect((await share(gold, { award: true }, 2)).fields.awards).toEqual([]);
  expect((await request(primary, publicTextPath)).status).toBe(404);
  expect((await preferenceError(gold, trophy, { showAward: true, acknowledgeIdentityLink: true, version: 2 })).status).toBe(409);
  expect(await Award.findById(trophy.id).lean()).toMatchObject({ valid: false, version: 2 });
  const archive = await JSZip.loadAsync(await ok(primary, `${adminPath}/${id}/archive/download?type=full`, staff));
  expect(JSON.parse(await archive.file('00_Arsiv_Bilgileri.json').async('string')).resultVersion).toBe(2);
  await action(sibling, 'status', 'cancel');
  const cancelled = await member(sibling, 'personal-result', otherSession[0]);
  expect(cancelled).toMatchObject({ state: 'cancelled', event: { sessionNumber: 2 } });
  if (process.env.LIVE_WRITING_CONTEST_FIXTURES) {
    await writeFile(process.env.LIVE_WRITING_CONTEST_FIXTURES, JSON.stringify({
      gold: golden, silver: silvery, bronze: bronzed, high: highResult, low: lowResult, last: lastResult,
      one: oneResult, two: twoResult, none: noneResult, criteria: golden, pending, hidden, revoked, updated, cancelled,
      tie: tieResults[1], 'tie-second': tieResults[2], missing: await result(active[30]),
      recovery: await result(active[31]), publicAward: revoked, adminPending, adminPreview,
    }, null, 2));
  }
}, 150000);

it('cancels live writing with a retained private draft and no grading records', async () => {
  const event = await create(baseline + 300 * minute, 3, {}, 'scored', 'meetup');
  const writers = people.slice(0, 3);
  await enroll(event, writers);
  await enter(event, writers);
  const draft = await claim(event.id, writers[0]);
  await member(event.id, 'draft', writers[0], 'PUT', { ...draft, text: 'İptal öncesi özel taslak.' });
  await action(event.id, 'status', 'cancel');
  expect((await member(event.id, 'text', writers[0])).draft.text).toBe('İptal öncesi özel taslak.');
  expect(await member(event.id, 'personal-result', writers[0])).toMatchObject({ state: 'cancelled', participated: true, hasSubmission: false });
  const item = await member(event.id, 'archive/work', writers[0]);
  expect(item).toMatchObject({ manuscript: null, ready: false, copies: [{ text: 'İptal öncesi özel taslak.' }] });
  expect((await ok(primary, `${eventPath}/archive?view=works&organization=meetup`, writers[0])).items)
    .toContainEqual(expect.objectContaining({ id: event.id, result: 'recovery' }));
  expect((await request(primary, `${eventPath}/${event.id}/archive/recovery-note`, writers[0], 'POST', { key: 'original' })).status).toBe(404);
  const note = await member(event.id, 'archive/recovery-note', writers[0], 'POST', { key: item.copies[0].key });
  expect(note.created).toBe(true);
  expect(await Review.countDocuments({ event: event.id })).toBe(0);
  expect(await Award.countDocuments({ event: event.id })).toBe(0);
}, 50000);
