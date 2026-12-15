import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import mongoose from 'mongoose';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import Achievement from '../models/LiveWritingAchievement.js';
import Notification from '../models/Notification.js';
import Note from '../models/Note.js';
import NotificationPreference from '../models/NotificationPreference.js';
import { workshopAnnouncementPreference } from '../../shared/liveWritingOrganization.js';
import { preferenceId } from '../services/notificationPreferences.js';
import { scoringV1 } from '../config/liveWritingEvents.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review, LiveWritingResult as Result, LiveWritingResultVersion as Version } from '../models/LiveWritingReview.js';
import { adminPath, eventPath, isolatedWorkshop, key, minute, workshopRequest } from './fixtures/liveWritingAcceptanceHarness.mjs';

let cluster, primary, secondary, admin, guest, writers;
const baseline = Math.ceil(Date.now() / minute) * minute;
const iso = time => new Date(time).toISOString().slice(0, 16);
const flags = { pilot: true, contest: false };
const hour = 60 * minute;
const reason = 'Yalıtılmış pilot doğrulaması.';
const setClock = at => Promise.all([primary, secondary].map(node => node.send('clock', { at })));
async function ok(node, path, who, method, body) {
  const response = await workshopRequest(node, path, who, method, body);
  expect(response.status, `${method ?? 'GET'} ${path} ${JSON.stringify(response.data)}`).toBeLessThan(300);
  return response.data;
}
const member = (id, path, who, method, body, node = primary) => ok(node, `${eventPath}/${id}/${path}`, who, method, body);
const readEvent = async id => (await ok(primary, `${adminPath}/${id}`, admin)).item;
const control = async (id, path, action, extra = {}) => ok(primary, `${adminPath}/${id}/${path}`, admin, path === 'reviews' ? 'POST' : 'PATCH',
  { action, revision: (await readEvent(id)).revision, reason, ...extra });

beforeAll(async () => {
  cluster = await isolatedWorkshop();
  [primary, secondary] = await Promise.all([cluster.spawn(flags), cluster.spawn(flags)]);
  [admin, guest, ...writers] = await cluster.accounts(17, ['admin']);
}, 35000);
afterAll(async () => { await cluster?.close(); }, 30000);

async function create(at, size, kind = 'meetup', type = kind === 'meetup' ? 'unscored' : 'scored') {
  await setClock(at);
  const start = at + 35 * minute;
  const catalog = await ok(primary, `${adminPath}/catalog`, admin);
  const { item } = await ok(primary, adminPath, admin, 'POST', {
    organizationKind: kind, shortDescription: 'Yalıtılmış pilot.', requestId: randomUUID(), type,
    exerciseId: catalog.items[0].id, timeZone: 'UTC', startsAt: iso(start), registrationOpensAt: iso(at + minute),
    registrationClosesAt: iso(at + 10 * minute), confirmation: { opensAt: iso(at + 11 * minute), closesAt: iso(start - 2 * minute) },
    welcomeMessage: 'Yalıtılmış oturuma hoş geldiniz.', settings: { totalCapacity: size, writingMinutes: 1, reviewMinutes: 1,
      submissionGraceMinutes: 0, groupCapacity: 15, targetReviews: 8 },
  });
  return { id: item._id, start };
}

async function enroll({ id, start }, people) {
  await control(id, 'status', 'announce');
  await setClock(start - 32 * minute);
  await Promise.all(people.map(who => member(id, 'participation/join', who, 'POST', key({
    publicationNoticeVersion: 2, constructiveNoticeVersion: 1, leaderboardConsent: true,
  }))));
  await setClock(start - 15 * minute);
  await control(id, 'status', 'approve', { allowSmall: true });
  await Promise.all(people.map(who => member(id, 'participation/confirm', who, 'POST', key())));
}

async function enterAndWrite({ id, start }, people) {
  await setClock(start - minute);
  await Promise.all(people.map(who => member(id, 'participation/check-in', who, 'POST', key())));
  const lobby = await member(id, 'lobby?room=1', people[0]);
  if (lobby.organizationKind === 'meetup') expect(lobby).toMatchObject({
    welcomeMessage: 'Yalıtılmış oturuma hoş geldiniz.', workshopRules: expect.stringContaining('intihal'),
  });
  await setClock(start);
  await member(id, 'room', people[0]);
  return Promise.all(people.map(async (who, index) => {
    const draft = { writerId: randomUUID(), revision: 0 };
    const current = await member(id, 'writer', who, 'PUT', draft);
    return { ...draft, revision: current.text.revision, text: `Yalıtılmış pilot için gerçek deneme metni ${index}.` };
  }));
}

it('runs 15 writers across two processes, reopens async reviews, and only publishes once after an administrator decision', async () => {
  const contest = await create(baseline, 15, 'contest');
  expect((await workshopRequest(primary, `${adminPath}/${contest.id}/status`, admin, 'PATCH',
    { action: 'announce', revision: (await readEvent(contest.id)).revision, reason })).status).toBe(409);
  const event = await create(baseline + hour, 15);
  const { id, start } = event;
  await NotificationPreference.create({ _id:preferenceId(guest.id,'workshop',workshopAnnouncementPreference), user:guest.id,
    kind:'workshop', target:workshopAnnouncementPreference, enabled:false });
  await enroll(event, writers);
  await Promise.all([primary, secondary].map(node => node.send('workshop-tick', { at:start - 15 * minute })));
  expect(await Notification.countDocuments({ liveWritingEvent:id, liveWritingNoticeKind:'pilot_announcement' })).toBe(16);
  expect(await Notification.exists({ liveWritingEvent:id, recipient:guest.id, liveWritingNoticeKind:'pilot_announcement' })).toBeNull();
  const announcement = await Notification.findOne({ liveWritingEvent:id, recipient:writers[0].id, liveWritingNoticeKind:'pilot_announcement' }).lean();
  const noticePath = `/api/notifications?eventNotice=${announcement._id}`;
  expect((await ok(primary, noticePath, writers[0])).items).toMatchObject([{ liveWritingEventId:id, liveWritingNoticeKind:'pilot_announcement' }]);
  expect((await ok(primary, noticePath, guest)).items).toEqual([]);
  expect((await ok(primary, `${eventPath}/${id}`, guest)).item).toMatchObject({ id, participation:null, activeApplications:15 });
  expect((await workshopRequest(primary, `${eventPath}/${id}/lobby`, guest)).status).toBe(404);
  expect((await ok(primary, `${eventPath}/pinned?announcements=1`, guest)).announcements.map(row => row.id)).not.toContain(contest.id);
  const overlap = await workshopRequest(secondary, `${adminPath}/${id}/sessions`, admin, 'POST',
    { requestId: randomUUID(), startsAt: iso(start + minute) });
  expect(overlap.status).toBe(409);
  const countNotice = kind => Notification.countDocuments({ liveWritingEvent: id, liveWritingNoticeKey: new RegExp(`:${kind}:1$`) });
  await Promise.all([primary, secondary].map(node => node.send('pilot-notices', { at: start - 10 * minute })));
  expect(await countNotice('start_soon')).toBe(15);
  await Promise.all([primary, secondary].map(node => node.send('pilot-notices', { at: start })));
  const drafts = await enterAndWrite(event, writers);
  expect(await countNotice('start')).toBe(15);
  await setClock(start + 3000);
  await control(id, 'live', 'pause');
  await setClock(start + 7000);
  await control(id, 'live', 'resume');
  const before = performance.now();
  await Promise.all(writers.map((who, index) => member(id, 'submission', who, 'PUT',
    { ...drafts[index], confirmed: true }, index % 2 ? primary : secondary)));
  const submissionMilliseconds = Math.round(performance.now() - before);
  await setClock(start + minute + 5000);
  await member(id, 'reviews', writers[0]);
  const opened = await Event.findById(id).lean();
  expect(+opened.reviewEndsAt - +opened.reviewStartedAt).toBe(24 * hour);
  expect(await Text.countDocuments({ event: id, reviewGroup: { $type: 'number' } })).toBe(15);
  const assignments = await Review.find({ event: id }).lean();
  expect(assignments).toHaveLength(75);
  const owner = new Map((await Text.find({ event: id }).select('user')).map(row => [String(row._id), String(row.user)]));
  const accounts = new Map(writers.map(who => [who.id, who]));
  expect(assignments.every(row => owner.get(String(row.submission)) !== String(row.reviewer))).toBe(true);
  expect(new Set(assignments.map(row => `${row.reviewer}:${row.submission}`)).size).toBe(75);
  const held = assignments[0];
  const who = accounts.get(String(held.reviewer));
  const complete = (row, node) => member(id, `reviews/${row.assignment}`, accounts.get(String(row.reviewer)), 'PUT',
    { action: 'complete', revision: 0, requestId: randomUUID(), feedbackParts: {} }, node);
  const reviewLoopStarted = performance.now();
  for (const batch of Map.groupBy(assignments.slice(1), row => row.position).values()) {
    await Promise.all(batch.map((row, index) => complete(row, index % 2 ? primary : secondary)));
  }
  const reviewMilliseconds = Math.round(performance.now() - reviewLoopStarted);
  const extraWriter = writers.find(writer => writer.id !== who.id && writer.id !== owner.get(String(held.submission)) &&
    !assignments.some(row => String(row.reviewer) === writer.id && String(row.submission) === String(held.submission)));
  expect(await member(id, 'reviews', extraWriter)).toMatchObject({ extraAvailable:true, suggestedExtrasRemaining:2 });
  const extras = [];
  for (let index = 0; index < 3; index++) extras.push(await member(id, 'reviews/extra', extraWriter, 'POST', { requestId: randomUUID() }));
  expect(extras.every(row => typeof row.assignment === 'string')).toBe(true);
  expect(await member(id, 'reviews', extraWriter)).toMatchObject({ suggestedExtrasRemaining:0 });
  expect(await Review.exists({ event:id, assignment:extras[0].assignment, submission:held.submission })).toBeTruthy();
  expect(await member(id, 'reviews/technical', who, 'POST', {})).toMatchObject({ technicalIssue: true });
  expect(await member(id, 'leaderboard-consent', who, 'PATCH', { allowed: false })).toMatchObject({ allowed: false });
  await secondary.kill();
  secondary = await cluster.spawn(flags);
  await setClock(+opened.reviewLiveEndsAt + 1000);
  await Promise.all([primary, secondary].map(node => node.send('workshop-tick', { at:+opened.reviewLiveEndsAt + 1000 })));
  expect(await Notification.countDocuments({ liveWritingEvent:id, liveWritingNoticeKind:'live_finished' })).toBe(1);
  expect((await ok(secondary, `${eventPath}/pinned`, who)).reviews).toEqual([]);
  await control(id, 'reviews', 'finish_async');
  const feed = await ok(secondary, `${eventPath}/pinned`, who);
  expect(feed.reviews).toContainEqual(expect.objectContaining({ id, assigned: 5, completed: 4 }));
  expect((await ok(primary, `${eventPath}/pinned`, guest)).reviews).toEqual([]);
  expect(JSON.stringify(feed.reviews)).not.toContain('deneme metni');
  await member(id, 'reviews/return', who, 'POST', {});
  await complete(held, secondary);
  expect((await member(id, 'personal-result', who)).state).toBe('reviewing');
  await control(id, 'reviews', 'release_technical');
  await Promise.all([primary, secondary].map(node => node.send('workshop-tick', { at: +opened.reviewLiveEndsAt + 1000 })));
  expect(await Notification.countDocuments({ liveWritingEvent:id, liveWritingNoticeKind:'review_target' })).toBe(1);
  expect(await Version.countDocuments({ event:id })).toBe(0);
  await control(id, 'reviews', 'finish_publish');
  const results = await Promise.all([primary, secondary].map(node => member(id, 'reviews', who, undefined, undefined, node)));
  expect(results.every(row => row.status === 'completed')).toBe(true);
  expect(await Version.countDocuments({ event: id, publishedBy:admin.id })).toBe(1);
  expect(await Result.countDocuments({ event: id, rank: null, reviewCount: 5 })).toBe(15);
  expect(await Notification.countDocuments({ liveWritingEvent: id, type: 'live_writing_feedback' })).toBe(15);
  expect(await Achievement.countDocuments({ event: id })).toBe(0);
  expect((await readEvent(id)).status).toBe('completed');
  expect(await Event.exists({ _id: id, seriesCompletedAt: { $type: 'date' } })).toBeTruthy();
  expect((await member(id, 'personal-result', who)).state).toBe('ready');
  expect((await ok(primary, `${eventPath}/pinned`, who)).reviews).toEqual([]);
  expect((await ok(primary, `${eventPath}/pinned`, guest)).resultNotice).toBeNull();
  await control(id, 'reviews', 'announce_results');
  expect((await ok(primary, `${eventPath}/pinned`, guest)).resultNotice).toBeNull();
  expect((await ok(primary, `${eventPath}/pinned`, who)).resultNotice).toMatchObject({ _id:id, canOpen:true });
  expect(await ok(primary, `${adminPath}/${id}/reviews?view=groups`, admin)).toMatchObject({ pilotStats: {
    applied: 15, attended: 15, validTexts: 15, assigned: 15, finished: 15, returned: 1,
  } });
  await ok(primary, '/api/feedback', who, 'POST', { kind:'suggestion', workshopEvent:id, workshopAnswers:{ writingTime:'yes' } });
  expect((await ok(primary, '/api/feedback', admin)).items).toContainEqual(expect.objectContaining({ workshopAnswers: { writingTime:'yes' } }));
  expect((await workshopRequest(primary, '/api/feedback', guest, 'POST',
    { kind:'suggestion', workshopEvent:id, workshopAnswers:{ writingTime:'yes' } })).status).toBe(404);
  process.stdout.write(`Pilot ${JSON.stringify({ pilotWriters: 15, submissions: 15, validReviews: 75, results: 15, submissionMilliseconds, reviewMilliseconds })}\n`);
}, 90000);

it('scales down the pool, protects drafts while disabled, and leaves results private at the hard limit', async () => {
  const three = writers.slice(0, 3);
  const event = await create(baseline + 5 * hour, three.length);
  const { id, start } = event;
  await enroll(event, three);
  const drafts = await enterAndWrite(event, three);
  const saved = await member(id, 'draft', three[0], 'PUT', drafts[0]);
  const legacy = new mongoose.Types.ObjectId();
  const legacyTexts = await Text.collection.insertMany(three.slice(0, 2).map((who, index) => ({ event:legacy, user:new mongoose.Types.ObjectId(who.id),
    anonymousCode:`Eski sentetik metin ${index}`, showcase:{ mode:'username', code:randomUUID() } })));
  const legacyAwards = await Achievement.collection.insertMany(three.slice(0, 2).map(who => ({ event:legacy, user:new mongoose.Types.ObjectId(who.id),
    kind:'gold', valid:true, showAward:true, shareText:true, pinned:true })));
  await Promise.all([primary, secondary].map(node => node.send('workshop-enabled', { enabled:false })));
  expect((await workshopRequest(primary, `${eventPath}/${id}/text`, three[0])).status).toBe(404);
  const withdrawn = await ok(primary, `${eventPath}/publication-preferences`, three[0], 'PATCH', { allowed:false });
  expect(withdrawn).toMatchObject({ profile:1, showcase:1 });
  expect(withdrawn.official).toBeGreaterThanOrEqual(1);
  expect(await Achievement.findById(legacyAwards.insertedIds[0]).lean()).toMatchObject({ valid:true, showAward:false, shareText:false, pinned:false });
  expect(await Achievement.findById(legacyAwards.insertedIds[1]).lean()).toMatchObject({ valid:true, showAward:true, shareText:true, pinned:true });
  expect((await Text.findById(legacyTexts.insertedIds[0]).lean()).showcase.mode).toBe('private');
  expect((await Text.findById(legacyTexts.insertedIds[1]).lean()).showcase.mode).toBe('username');
  expect((await Text.findOne({ event:id, user:three[0].id }).lean()).draft.text).toBe(drafts[0].text);
  await Promise.all([primary, secondary].map(node => node.send('workshop-enabled', { enabled:true })));
  expect((await member(id, 'text', three[0])).draft.text).toBe(drafts[0].text);
  await Promise.all(three.slice(1).map((writer, index) => member(id, 'submission', writer, 'PUT', { ...drafts[index + 1], confirmed:true })));
  await setClock(start + minute + 1000);
  expect((await member(id, 'reviews', three[0])).items).toHaveLength(2);
  expect(saved.text.draft.text).toBe(drafts[0].text);
  const opened = await Event.findById(id).lean();
  await setClock(+opened.reviewLiveEndsAt + 1000);
  expect((await member(id, 'reviews', three[0])).status).toBe('results_review');
  await control(id, 'reviews', 'finish_async');
  const window = await Event.findById(id).lean();
  await control(id, 'reviews', 'pause');
  await setClock(+window.reviewEndsAt + 1000);
  await Promise.all([admin, three[0]].map(async who => {
    who.token = (await primary.send('reauthenticate', { user:who.id })).token;
  }));
  expect((await member(id, 'reviews', three[0])).status).toBe('results_review');
  expect(await Notification.countDocuments({ liveWritingEvent:id, liveWritingNoticeKind:'review_time_up' })).toBe(1);
  expect(await Result.countDocuments({ event:id })).toBe(0);
  await control(id, 'reviews', 'finish_private');
  expect((await member(id, 'archive/work', three[0])).manuscript.text).toBe(drafts[0].text);
  expect((await member(id, 'personal-result', three[0])).state).toBe('without_results');
  await ok(primary, `${eventPath}/publication-preferences`, three[0], 'PATCH', { allowed: false });
  expect(await Participant.countDocuments({ user: three[0].id, 'leaderboardConsent.allowed': true })).toBe(0);
  expect(await Notification.countDocuments({ liveWritingEvent:id, liveWritingNoticeKind:'without_results' })).toBe(3);
}, 45000);

it('invalidates reminders on postponement, transfer and cancellation, and only notifies the new confirmed schedule', async () => {
  const people = writers.slice(0, 2);
  const event = await create(baseline + 8 * hour, people.length);
  const { id, start } = event;
  await enroll(event, people);
  const later = await ok(primary, `${adminPath}/${id}/sessions`, admin, 'POST', { requestId: randomUUID(), startsAt: iso(start + 2 * hour) });
  await control(later.id, 'status', 'approve', { allowSmall:true });
  const reminders = (slot, version) => Notification.find({ liveWritingEvent:slot,
    liveWritingNoticeKey: `${slot}:start_soon:${version}` }).lean();
  await setClock(start - 10 * minute);
  await primary.send('pilot-notices', { at:start - 10 * minute });
  expect(await reminders(id, 1)).toHaveLength(2);
  await ok(primary, `${adminPath}/${id}/sessions/transfer`, admin, 'POST', { user:people[0].id, from:id, target:later.id, reason });
  expect((await reminders(id, 1)).map(row => String(row.recipient))).toEqual([people[1].id]);
  await member(later.id, 'participation/confirm', people[0], 'POST', key());
  const changed = start + hour;
  await control(id, 'status', 'postpone', { startsAt:iso(changed), registrationOpensAt:iso(changed - 35 * minute),
    registrationClosesAt:iso(changed - 20 * minute), confirmation:{ opensAt:iso(changed - 19 * minute), closesAt:iso(changed - 2 * minute) } });
  expect(await reminders(id, 1)).toHaveLength(0);
  await setClock(changed - 15 * minute);
  await control(id, 'status', 'approve', { allowSmall:true });
  await member(id, 'participation/confirm', people[1], 'POST', key({ scheduleVersion:2 }));
  await setClock(changed - 10 * minute);
  await Promise.all([primary, secondary].map(node => node.send('pilot-notices', { at:changed - 10 * minute })));
  expect((await reminders(id, 2)).map(row => String(row.recipient))).toEqual([people[1].id]);
  await control(id, 'status', 'cancel');
  await primary.send('pilot-notices', { at:changed - 8 * minute });
  expect(await reminders(id, 2)).toHaveLength(0);
  const laterStart = start + 2 * hour;
  await setClock(laterStart - 10 * minute);
  await Promise.all([primary, secondary].map(node => node.send('pilot-notices', { at:laterStart - 10 * minute })));
  expect((await reminders(later.id, 1)).map(row => String(row.recipient))).toEqual([people[0].id]);
  await control(later.id, 'status', 'cancel');
  expect(await reminders(later.id, 1)).toHaveLength(0);
  expect(await Notification.countDocuments({ liveWritingEvent: { $in:[id, later.id] }, liveWritingNoticeKey: /:start:/ })).toBe(0);
}, 45000);

it('keeps the next room waiting if a previous slot overruns its planned live window', async () => {
  const root = await create(baseline + 10 * hour, 2);
  await enroll(root, []);
  const laterStart = root.start + 45 * minute;
  const later = await ok(primary, `${adminPath}/${root.id}/sessions`, admin, 'POST', { requestId:randomUUID(), startsAt:iso(laterStart) });
  await control(later.id, 'status', 'approve', { allowSmall:true });
  await Event.updateOne({ _id:root.id }, { $set:{ status:'writing_paused', writingStartedAt:new Date(root.start),
    pausedAt:new Date(root.start + 1000) }, $unset:{ nextLiveActionAt:1 } });
  await setClock(laterStart);
  expect(await ok(primary, `${adminPath}/${later.id}/live`, admin)).toMatchObject({ status:'gathering' });
  await Event.updateOne({ _id:root.id }, { $set:{ status:'cancelled' } });
  await setClock(laterStart + 4000);
  expect(await ok(secondary, `${adminPath}/${later.id}/live`, admin)).toMatchObject({ status:'writing',
    writingStartedAt:new Date(laterStart + 4000).toISOString() });
}, 35000);

it('completes an eight-writer meetup with a consented scored highlight and rejects contest actions', async () => {
  [primary, secondary] = await Promise.all([cluster.spawn({ pilot:true, contest:true, tournament:true }), cluster.spawn({ pilot:true, contest:true, tournament:true })]);
  await NotificationPreference.updateOne({ _id:preferenceId(guest.id,'workshop',workshopAnnouncementPreference) },
    { $setOnInsert:{ user:guest.id,kind:'workshop',target:workshopAnnouncementPreference,enabled:false } }, { upsert:true });
  const people = writers.slice(0, 8);
  const contest = await create(baseline + 3 * hour, 8, 'contest');
  expect(await readEvent(contest.id)).toMatchObject({ contestPolicy:true, pilotReview:false });
  const event = await create(baseline + 3 * hour, people.length, 'meetup', 'scored');
  const { id, start } = event;
  expect(await readEvent(id)).toMatchObject({ organizationKind:'meetup', pilotReview:true, trophyEnabled:false });
  await control(contest.id, 'status', 'approve', { allowSmall:true });
  expect((await ok(primary, `${eventPath}/pinned?announcements=1`, people[0])).announcements.some(row => row.id === contest.id)).toBe(false);
  await control(contest.id, 'status', 'announce');
  await enroll(event, people);
  const feed = await ok(primary, `${eventPath}/pinned?announcements=1`, people[0]);
  expect(feed.item.id).toBe(id);
  expect(feed.announcements.map(row => row.id)).toEqual(expect.arrayContaining([id,contest.id]));
  expect(feed.announcements[0].id).toBe(feed.item.id);
  expect((await ok(primary, `${eventPath}/pinned?announcements=1`)).announcements).toBeUndefined();
  const drafts = await enterAndWrite(event, people);
  await Promise.all(people.map((who,index) => member(id, 'submission', who, 'PUT', { ...drafts[index], confirmed:true })));
  await setClock(start + minute + 1000);
  await member(id, 'reviews', people[0]);
  expect((await ok(primary, `${adminPath}/${id}/reviews`, admin)).highlight.reason).toContain('yetersiz');
  const texts = await Text.find({ event:id }).lean();
  const winner = texts.find(row => String(row.user) === people[0].id);
  const assignments = await Review.find({ event:id }).lean();
  expect(assignments).toHaveLength(40);
  expect([...Map.groupBy(assignments, row => String(row.submission)).values()].every(rows => rows.length === 5)).toBe(true);
  for (const row of assignments) {
    const who = people.find(account => account.id === String(row.reviewer));
    const score = String(row.submission) === String(winner._id) ? 5 : 3;
    await member(id, `reviews/${row.assignment}`, who, 'PUT', { action:'complete', revision:0, requestId:randomUUID(),
      scores:Object.fromEntries(scoringV1.criteria.map(criterion => [criterion.id, score])) });
  }
  const opened = await Event.findById(id).lean();
  await setClock(+opened.reviewLiveEndsAt + 1000);
  const scores = score => scoringV1.criteria.map(criterion => ({ criterion:criterion.id, score }));
  await Review.updateMany({ event:id, submission:winner._id }, { $set:{ scores:scores(3) } });
  expect((await ok(primary, `${adminPath}/${id}/reviews`, admin)).highlight.reason).toContain('eşit');
  await Review.updateMany({ event:id, submission:winner._id }, { $set:{ scores:scores(5) } });
  const preview = await ok(primary, `${adminPath}/${id}/reviews`, admin);
  expect(preview.tournament).toBeUndefined();
  expect(preview.highlight).toMatchObject({ text:drafts[0].text, averageScore:20, reviewCount:5, publicationAllowed:true });
  expect(preview.closing).toMatchObject({ valid:40, average:5, missing:0, sufficient:true });
  expect((await workshopRequest(primary, `${eventPath}/${id}/community/assignment`, guest, 'POST', { noticeVersion:1 })).status).toBe(404);
  expect((await workshopRequest(primary, `${adminPath}/${id}/reviews`, admin, 'POST',
    { action:'contest_open_community', revision:preview.revision, reason })).status).toBe(409);
  expect(await Review.countDocuments({ event:contest.id })).toBe(0);
  await control(id, 'reviews', 'publish_highlight', { candidateKey:preview.highlight.key });
  await Promise.all([primary, secondary].map(node => node.send('workshop-tick', { at:+opened.reviewLiveEndsAt + 1000 })));
  expect((await ok(primary, `${eventPath}/pinned`, guest)).highlight).toMatchObject({ text:drafts[0].text, username:null });
  expect(await Notification.countDocuments({ liveWritingEvent:id, liveWritingNoticeKind:'pilot_highlight' })).toBe(16);
  expect((await member(id, 'personal-result', people[0])).state).toBe('preparing');
  await member(id, 'leaderboard-consent', people[0], 'PATCH', { allowed:false });
  expect((await workshopRequest(primary, `${eventPath}/${id}/highlight`, guest)).status).toBe(404);
  expect((await ok(primary, `${eventPath}/pinned`, guest)).highlight).toBeNull();
  const later = await ok(primary, `${adminPath}/${id}/sessions`, admin, 'POST', { requestId:randomUUID(), startsAt:iso(start + 45 * minute) });
  await control(later.id, 'status', 'approve', { allowSmall:true });
  expect((await ok(primary, `${adminPath}/${id}/reviews`, admin)).highlight.reason).toContain('Bağımsız');
  await control(id, 'reviews', 'finish_publish');
  expect((await member(id, 'personal-result', people[0])).state).toBe('ready');
}, 45000);

it('recovers durable last-minute intake and offline drafts as notes for both organizations', async () => {
  const people = writers.slice(3, 5);
  for (const [index, kind] of ['meetup','contest'].entries()) {
    if (kind === 'contest') [primary, secondary] = await Promise.all([cluster.spawn({ pilot:true, contest:true }), cluster.spawn({ pilot:true, contest:true })]);
    const event = await create(baseline + (6 + index) * hour, people.length, kind);
    const { id, start } = event;
    await enroll(event, people);
    const drafts = await enterAndWrite(event, people);
    await member(id, 'draft', people[1], 'PUT', drafts[1]);
    const receivedAt = start + minute - 50;
    await setClock(receivedAt);
    expect(await secondary.send('stage-submission', { event:id, user:people[0].id, at:receivedAt,
      payload:{ ...drafts[0], confirmed:true } })).toMatchObject({ staged:true });
    await secondary.kill();
    secondary = await cluster.spawn({ pilot:true, contest:kind === 'contest' });
    await setClock(receivedAt + 1);
    const endpoint = `${adminPath}/${id}/incident`;
    const change = async (action, props) => ok(primary, endpoint, admin, 'PATCH', { action, revision:(await readEvent(id)).revision, ...props });
    const description = { message:'Teknik aksaklık için özür dileriz. Kopyalar Atölye Çalışmalarım’da.', feed:true };
    await change('save', description);
    expect((await member(id, 'lobby', people[1])).technicalNotice).toBeUndefined();
    await change('publish', description);
    await change('publish', { ...description, message:'Güncel açıklama. Teknik aksaklık için özür dileriz.' });
    expect(await Notification.countDocuments({ liveWritingEvent:id, liveWritingNoticeKind:'technical_message' })).toBe(2);
    expect((await member(id, 'room', people[1])).technicalNotice).toContain('Güncel açıklama');
    const cmd = { action:'end', revision:(await readEvent(id)).revision, reason:'Bağlantı kesintisi.' };
    await primary.send('fail-note-write');
    expect((await workshopRequest(primary, endpoint, admin, 'PATCH', cmd)).status).toBe(500);
    expect((await Event.findById(id).lean()).status).toBe('writing');
    expect(await Note.countDocuments({ 'liveWritingSource.event':id })).toBe(0);
    await ok(secondary, endpoint, admin, 'PATCH', cmd);
    await ok(primary, endpoint, admin, 'PATCH', cmd);
    expect((await Event.findById(id).lean())).toMatchObject({ status:'cancelled', technicalEnd:{ reason:cmd.reason } });
    expect((await Event.findById(id).lean()).seriesCompletedAt).toBeUndefined();
    expect(await Result.countDocuments({ event:id })).toBe(0);
    expect(await Note.countDocuments({ 'liveWritingSource.event':id, 'liveWritingSource.technical':true })).toBe(2);
    expect((await Text.findOne({ event:id, user:people[0].id }).lean()).submission.text).toBe(drafts[0].text);
    const offline = { text:'Bağlantısız cihazdaki son sentetik taslak.' };
    const restored = await member(id, 'recovery', people[1], 'PUT', offline, secondary);
    expect((await member(id, 'recovery', people[1], 'PUT', offline)).text.technicalNoteId).toBe(restored.text.technicalNoteId);
    expect((await Note.findById(restored.text.technicalNoteId).lean()).content).toBe(offline.text);
    expect((await Text.findOne({ event:id, user:people[1].id }).lean()).submission).toBeUndefined();
    expect((await member(id, 'archive/work', people[1])).technicalNotes).toHaveLength(2);
  }
}, 75000);
