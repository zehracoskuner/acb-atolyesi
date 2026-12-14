import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import User from '../models/User.js';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import Achievement from '../models/LiveWritingAchievement.js';
import Notification from '../models/Notification.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingAccess as Access, LiveWritingReview as Review, LiveWritingResult as Result, LiveWritingResultVersion as Version } from '../models/LiveWritingReview.js';
import adminRouter from '../routes/adminLiveWritingEvents.js';
import memberRouter from '../routes/liveWritingEvents.js';
import notificationsRouter from '../routes/notifications.js';
import publicRouter from '../routes/public.js';
import ensureAuth from '../middlewares/ensureAuth.js';
import cookieOrigin from '../middlewares/cookieOrigin.js';
import { newTermsAcceptance } from '../config/terms.js';
import { createNativeSession, createWebSession } from '../services/authSession.js';
import { eraseLiveWritingParticipation } from '../services/liveWritingParticipation.js';
import { distributeLiveWritingReviews } from '../services/liveWritingReviews.js';
import { closeLiveReview } from '../services/liveWritingTimeline.js';

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const path = '/live-writing-events';
const origin = 'https://workshop.example.test';
const defaultVisibility = { text: 'anonymous', feedback: 'anonymous' };
const scores = { exercise_fit: 5, originality: 4, style: 3, reader_impact: 2 };
const id = record => String(record._id);

it('assigns the same texts and balances incoming reviews independently of visibility', () => {
  const texts = Array.from({ length: 19 }, (_, index) => ({ _id: index, user: index }));
  const assignments = distributeLiveWritingReviews(texts, 15, 5);
  expect(distributeLiveWritingReviews(texts.map(text => ({ ...text, visibility: { feedback: 'username' } })), 15, 5))
    .toEqual(assignments);
  expect(assignments).toHaveLength(95);
  expect(assignments.every(row => row.reviewer !== row.submission)).toBe(true);
  for (const { _id } of texts) expect(assignments.filter(row => row.submission === _id)).toHaveLength(5);
});

describe.skipIf(!uri)('live writing privacy over HTTP', () => {
  let server, base, admin, writer, reviewer, peer, extraPeer, outsider, moderator, native, web;

  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri)) throw Error('Use the isolated loopback replica set');
    vi.stubEnv('JWT_SECRET', randomUUID().repeat(2));
    vi.stubEnv('CLIENT_URL', origin);
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
    vi.stubEnv('LIVE_WRITING_RESULT_EXTRAS_ENABLED', 'true');
    await mongoose.connect(uri, { dbName: `live_privacy_${randomUUID().replaceAll('-', '')}` });
    [admin, writer, reviewer, peer, extraPeer, outsider, moderator] = await User.create(['admin', 'writer', 'reviewer', 'peer', 'extra-peer', 'outsider', 'moderator'].map(name => ({
      email: `${name}@example.test`, kullaniciAdi: `real-${name}`, avatarUrl: `https://example.test/avatar/${name}`,
      role: ['admin', 'moderator'].includes(name) ? name : 'user', birthYear: 1990, profileComplete: true, ...newTermsAcceptance(),
    })));
    native = new Map();
    for (const user of [admin, writer, reviewer, peer, extraPeer, outsider, moderator]) {
      native.set(id(user), { Authorization: `Bearer ${await createNativeSession(user)}` });
    }
    await createWebSession({ cookies: {} }, { cookie: (name, value) => { web = { Cookie: `${name}=${value}`, Origin: origin }; }, set() {} }, writer, false);
    const app = express();
    app.use(cookieParser(), express.json(), cookieOrigin);
    app.use(path, memberRouter);
    app.use(`/admin${path}`, ensureAuth, adminRouter);
    app.use('/notifications', notificationsRouter);
    app.use('/public', publicRouter);
    app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }, 30_000);

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    vi.unstubAllEnvs();
  });

  async function http(url, user, { method = 'GET', body, headers } = {}) {
    const response = await fetch(base + url, { method, headers: { ...native.get(user ? id(user) : ''), ...headers,
      ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json(), cache: response.headers.get('cache-control') };
  }

  function event(data = {}) {
    return Event.create({ name: 'İzole yazı etkinliği', type: 'scored', status: 'registration_open',
      startsAt: new Date(Date.now() + 3_600_000), announcedAt: new Date(Date.now() - 60_000),
      registrationOpensAt: new Date(Date.now() - 60_000), registrationClosesAt: new Date(Date.now() + 600_000),
      settings: { totalCapacity: 10, recommendedMinimumParticipants: 2, groupCapacity: 5, targetReviews: 3, minRankingReviews: 3,
        writingMinutes: 15, gatheringMinutes: 5, reviewMinutes: 20, submissionGraceMinutes: 2 },
      requestId: randomUUID(), requestHash: randomUUID(), ...data });
  }

  it('stores private and independent preferences through both transports and guards against spoofed changes', async () => {
    const workshop = await event();
    const url = `${path}/${id(workshop)}`;
    const requestId = randomUUID();
    const body = { requestId, scheduleVersion: 1 };
    expect(await http(`${url}/participation/join`, null, { method: 'POST', body, headers: web }))
      .toMatchObject({ status: 200, data: { participation: { visibility: defaultVisibility, leaderboardConsent: { allowed: false } } } });
    expect(await http(`${url}/visibility`, writer, { method: 'PATCH', body: { text: 'username' } }))
      .toMatchObject({ status: 200, data: { visibility: { text: 'username', feedback: 'anonymous' } } });
    expect(await http(`${url}/participation`, null, { headers: web }))
      .toMatchObject({ status: 200, data: { participation: { visibility: { text: 'username' } } } });
    const unrelated = await http(url, reviewer);
    expect(unrelated.data.item.participation).toBeNull();
    expect(JSON.stringify(unrelated.data)).not.toMatch(/visibility|real-writer/);
    expect((await http(`${url}/visibility`, reviewer, { method: 'PATCH', body: { text: 'username' } })).status).toBe(404);
    expect((await http(`${url}/visibility`, writer, { method: 'PATCH', body: { feedback: 'username', user: id(reviewer) } })).status).toBe(400);
    expect((await http(`${url}/participation/join`, writer, { method: 'POST', body: { ...body, visibility: { feedback: 'username' } } })).status).toBe(409);
    expect(await http(`${url}/participation/join`, reviewer, { method: 'POST', body: { ...body, leaderboardConsent: true, visibility: { feedback: 'username' } } }))
      .toMatchObject({ status: 200, data: { participation: { visibility: { text: 'anonymous', feedback: 'username' },
        leaderboardConsent: { allowed: true, noticeVersion: 1, changedAt: expect.any(String) } } } });
    expect((await http(`${url}/participation/join`, reviewer, { method: 'POST', body: { ...body, leaderboardConsent: false, visibility: { feedback: 'username' } } })).status).toBe(409);
    expect((await http(`${url}/visibility`, null, { method: 'PATCH', body: { feedback: 'username' }, headers: { ...web, Origin: 'https://other.test' } })).status).toBe(403);
    const changes = await Promise.all([
      http(`${url}/visibility`, writer, { method: 'PATCH', body: { text: 'anonymous' } }),
      http(`${url}/visibility`, null, { method: 'PATCH', headers: web, body: { feedback: 'username' } }),
    ]);
    expect(changes.map(result => result.status)).toEqual([200, 200]);
    expect((await http(`${url}/participation`, writer)).data.participation.visibility).toEqual({ text: 'anonymous', feedback: 'username' });
  }, 20_000);

  it('keeps old or incomplete publication markers private', async () => {
    const workshop = await event({ status: 'results_published', reviewsFinalizedAt: new Date(),
      resultsPublication: { publishedAt: new Date() } });
    const url = `${path}/${id(workshop)}`;
    await Text.create({ event: workshop._id, user: writer._id, anonymousCode: 'Metin eski',
      submission: { kind: 'early', text: 'Gizli metin' }, showcase: { mode: 'username', code: randomUUID(), changedAt: new Date() } });
    expect((await http(`${url}/showcase`)).status).toBe(404);
    expect((await http(`${url}/archive`, writer)).status).toBe(404);
    await Event.updateOne({ _id: workshop._id }, { $unset: { reviewsFinalizedAt: 1 }, $set: { 'resultsPublication.publishedBy': admin._id } });
    expect((await http(`${url}/showcase`)).status).toBe(404);
    expect((await http(`${path}/archive`, writer)).data.items).toEqual([]);
  });

  it('keeps the personal score but suppresses a legacy two-review placement and award', async () => {
    const at = new Date();
    const publication = { version: 1, publishedAt: at, publishedBy: admin._id };
    const workshop = await event({ status: 'results_published', reviewsFinalizedAt: at, reviewPoolAt: at,
      reviewResultVersion: 1, awardsVersion: 1, resultsPublication: publication, leaderboardPublication: publication });
    await Participant.create({ event: workshop._id, user: peer._id, firstRequestedAt: at,
      status: 'confirmed', attendance: { at, kind: 'on_time' } });
    const text = await Text.create({ event: workshop._id, user: peer._id, anonymousCode: 'Eski inceleme kaydı',
      reviewGroup: 1, submission: { kind: 'early', text: 'Önceden kesinleşmiş kişisel metin' } });
    const result = await Result.create({ event: workshop._id, submission: text._id, version: 1, group: 1,
      rank: 1, reviewCount: 2, averageScore: 14, limited: false, achievements: ['style'] });
    const award = await Achievement.create({ event: workshop._id, user: peer._id, submission: text._id,
      result: result._id, version: 1, valid: true, group: 1, kind: 'rank_1', earnedAt: at, showAward: true, shareText: true,
      history: [{ result: result._id, version: 1, valid: true, at }] });
    const url = `${path}/${id(workshop)}`;
    expect((await http(`${url}/results`, peer)).data.items).toMatchObject([{ rank: null, reviewCount: 2,
      averageScore: 14, limited: true, achievements: [] }]);
    expect((await http(`${url}/leaderboard`)).data.items).toEqual([]);
    expect((await http(`${url}/achievements`, peer)).data.items).toMatchObject([{ id: id(award), valid: false }]);
    const profile = `/public/profile/${id(peer)}/workshop-achievements`;
    expect((await http(profile)).data.items).toEqual([]);
    expect((await http(`${profile}?view=texts`)).data.items).toEqual([]);
    expect((await Result.findById(result._id)).rank).toBe(1);
  });

  it('gates identities, freezes scores, audits admin reads and separates showcase consent', async () => {
    const workshop = await event({ name: 'Birlikte Yazıyoruz', status: 'submission', finalizedAt: new Date() });
    const url = `${path}/${id(workshop)}`;
    const adminUrl = `/admin${url}`;
    const authors = [writer, reviewer, peer, extraPeer];
    await Participant.create(authors.map(user => ({ event: workshop._id, user: user._id,
      firstRequestedAt: new Date(), status: 'confirmed', attendance: { at: new Date(), kind: 'on_time' },
      ...(user === writer ? { visibility: { text: 'username', feedback: 'anonymous' } } : {}),
    })));
    const [first, second, third, fourth] = await Text.create(authors.map((user, index) => ({ event: workshop._id, user: user._id,
      anonymousCode: `Metin ${index}`, submission: { kind: 'early', text: `Teslim metni ${index}` } })));
    const advance = (action, revision, actor = admin) => http(`${adminUrl}/reviews`, actor, { method: 'POST',
      body: { action, revision, ...(['complete', 'resume'].includes(action) && { reason: 'Etkinlik kapanışı' }) } });
    expect((await advance('publish', 0)).status).toBe(409);
    expect((await advance('open', 0)).status).toBe(200);
    const assignments = await http(`${url}/reviews`, reviewer);
    expect(assignments).toMatchObject({ status: 200, cache: 'private, no-store' });
    expect(assignments.data.items.map(row => row.text).sort()).toEqual(['Teslim metni 0', 'Teslim metni 2', 'Teslim metni 3']);
    for (const row of assignments.data.items) {
      expect(row).toEqual({ assignment: expect.any(String), text: row.text, review: null, status: 'pending', revision: 0, extra: false, receipt: null });
    }
    const hidden = JSON.stringify(assignments.data);
    for (const secret of [...authors.map(id), id(first), id(second), id(third), id(fourth), 'real-writer', 'real-reviewer', 'real-peer', 'Metin 0', 'visibility', 'avatar']) {
      expect(hidden).not.toContain(secret);
    }
    const reviewUrl = `${url}/reviews/${assignments.data.items.find(row => row.text === 'Teslim metni 0').assignment}`;
    expect((await http(reviewUrl, writer, { method: 'PUT', body: { scores } })).status).toBe(404);
    expect((await http(reviewUrl, reviewer, { method: 'PUT', body: { scores, reviewer: id(writer) } })).status).toBe(400);
    expect((await http(reviewUrl, reviewer, { method: 'PUT', body: { scores, feedback: 'Özel geri bildirim' } })).status).toBe(200);
    const other = await http(`${url}/reviews`, writer);
    const writerWeb = await http(`${url}/reviews`, null, { headers: web });
    expect(writerWeb.data.items).toEqual(other.data.items);
    for (const [actor, rows] of [[writer, other.data.items], [reviewer, assignments.data.items],
      [peer, (await http(`${url}/reviews`, peer)).data.items], [extraPeer, (await http(`${url}/reviews`, extraPeer)).data.items]]) {
      for (const item of rows) {
        const endpoint = `${url}/reviews/${item.assignment}`;
        if (endpoint !== reviewUrl) expect((await http(endpoint, actor, { method: 'PUT', body: { scores } })).status).toBe(200);
      }
    }
    for (const actor of [reviewer, moderator, null]) expect([401, 403]).toContain((await http(`${adminUrl}/privacy-records`, actor)).status);
    expect(await Access.countDocuments({ event: workshop._id })).toBe(0);
    const adminData = await http(`${adminUrl}/privacy-records`, admin);
    expect(adminData).toMatchObject({ status: 200, cache: 'private, no-store', data: { items: expect.arrayContaining([
      expect.objectContaining({ owner: { id: id(writer), username: 'real-writer' }, visibility: { text: 'username', feedback: 'anonymous' }, showcase: 'private',
        reviews: expect.arrayContaining([expect.objectContaining({ reviewer: { id: id(reviewer), username: 'real-reviewer' }, feedback: 'Özel geri bildirim', scores: expect.arrayContaining([{ criterion: 'exercise_fit', score: 5 }]) })]) }),
    ]) } });
    expect(await Access.exists({ event: workshop._id, admin: admin._id, action: 'privacy_records', subjects: reviewer._id })).toBeTruthy();
    const participants = await http(`${adminUrl}/participants`, admin);
    expect(participants.status, JSON.stringify(participants.data)).toBe(200);
    expect(await Access.exists({ event: workshop._id, admin: admin._id, action: 'participants' })).toBeTruthy();
    expect((await advance('finalize', 1)).status).toBe(409);
    const current = await Event.findById(workshop._id);
    await closeLiveReview(id(workshop), current.reviewEndsAt);
    expect((await advance('finalize', 2)).status).toBe(200);
    expect((await advance('complete', 3)).status).toBe(409);
    for (const suffix of ['/results', '/archive', '/showcase', '/leaderboard', '/achievements']) expect((await http(`${url}${suffix}`, writer)).status).toBe(404);
    expect((await http(`${url}/showcase`, writer, { method: 'PUT', body: { mode: 'username' } })).status).toBe(404);
    expect(await Notification.countDocuments({ liveWritingEvent: workshop._id })).toBe(0);
    expect((await http(`${url}/visibility`, reviewer, { method: 'PATCH', body: { feedback: 'username' } })).status).toBe(200);
    expect((await advance('publish', 3, outsider)).status).toBe(403);
    const publication = await Promise.all([advance('publish', 3), advance('publish', 3)]);
    expect(publication.map(result => result.status).sort()).toEqual([200, 200]);
    expect((await advance('complete', 4, moderator)).status).toBe(403);
    const published = await Event.findById(workshop._id).lean();
    const completed = await Promise.all([advance('complete', 4), advance('complete', 4)]);
    for (const response of completed) expect(response).toMatchObject({ status: 200, data: { status: 'completed', revision: 5 } });
    const finished = await Event.findById(workshop._id).lean();
    expect(finished.history.filter(entry => entry.action === 'reviews_complete')).toMatchObject([
      { from: 'results_published', to: 'completed', by: admin._id, reason: 'Etkinlik kapanışı' },
    ]);
    expect(finished.resultsPublication).toEqual(published.resultsPublication);
    expect(await Version.countDocuments({ event: workshop._id })).toBe(1);
    expect(await Achievement.countDocuments({ event: workshop._id })).toBe(20);
    expect(await Notification.countDocuments({ liveWritingEvent: workshop._id })).toBe(4);
    expect((await advance('open', 5)).status).toBe(409);
    expect((await advance('resume', 5)).status).toBe(409);
    expect((await http(`${url}/archive`, outsider)).status).toBe(404);
    expect((await http(`${url}/results`, outsider)).status).toBe(404);
    const ownArchive = (await http(`${url}/archive`, writer)).data;
    expect(ownArchive.feedback).toHaveLength(3);
    expect(ownArchive.feedback.find(item => item.text === 'Özel geri bildirim')?.reviewer).toEqual({ username: 'real-reviewer' });
    expect(ownArchive.submission.showcase).toBe('private');
    expect((await http(`${path}/archive`, writer)).data.items).toEqual([expect.objectContaining({ id: id(workshop) })]);
    const initial = (await http(`${url}/results`, writer)).data;
    expect(initial.items).toMatchObject([{ rank: 1, group: 1, reviewCount: 3, averageScore: 14 }]);
    expect(JSON.stringify(initial)).not.toMatch(/real-reviewer|Metin 1/);
    const reviewersArchive = await http(`${url}/archive`, reviewer);
    expect(reviewersArchive).toMatchObject({ status: 200, cache: 'private, no-store', data: { submission: { code: 'Metin 1', text: 'Teslim metni 1' } } });
    expect(JSON.stringify(reviewersArchive.data)).not.toMatch(/Teslim metni 0|Özel geri bildirim|Metin 0/);
    const awards = (await http(`${url}/achievements`, writer)).data.items;
    expect(awards).toHaveLength(5);
    const gold = awards.find(row => row.kind === 'rank_1');
    expect(gold).toMatchObject({ title: expect.stringMatching(/^Birlikte Yazıyoruz #\d{2,} Birincisi$/), trophy: 'gold',
      preferences: { showAward: false, shareText: false, pinned: false } });
    const reviewerGold = (await http(`${url}/achievements`, reviewer)).data.items.find(row => row.kind === 'rank_1');
    expect(reviewerGold).toBeDefined();
    const profile = `/public/profile/${id(writer)}/workshop-achievements`;
    expect((await http(profile)).data.items).toEqual([]);
    const patchAward = (actor, body, headers) => http(`${url}/achievements/${gold.id}`, actor, { method: 'PATCH', body, headers });
    expect((await patchAward(reviewer, { showAward: true, acknowledgeIdentityLink: true })).status).toBe(404);
    expect((await patchAward(writer, { showAward: true })).status).toBe(400);
    expect(await patchAward(null, { showAward: true, pinned: true, acknowledgeIdentityLink: true }, web)).toMatchObject({ status: 200 });
    expect((await http(profile)).data.items).toMatchObject([{ title: gold.title, pinned: true }]);
    expect((await http(`${profile}?view=texts`)).data.items).toEqual([]);
    const extraPins = awards.filter(row => row.id !== gold.id).slice(0, 3);
    const pins = await Promise.all(extraPins.map(row => http(`${url}/achievements/${row.id}`, writer, { method: 'PATCH', body: { pinned: true } })));
    expect(pins.map(row => row.status).sort()).toEqual([200, 200, 409]);
    expect((await patchAward(writer, { showAward: false, shareText: true, acknowledgeIdentityLink: true })).status).toBe(200);
    expect((await http(profile)).data.items).toEqual([]);
    expect((await http(`${profile}?view=texts`)).data.items).toEqual([{ text: 'Teslim metni 0' }]);

    const leaderboard = `${url}/leaderboard`;
    const consent = (actor, allowed) => http(`${url}/leaderboard-consent`, actor, { method: 'PATCH', body: { allowed } });
    expect((await http(leaderboard)).status).toBe(404);
    expect((await consent(writer, true)).status).toBe(200);
    expect((await consent(reviewer, true)).status).toBe(200);
    const preview = (await http(`/admin${leaderboard}`, admin)).data;
    expect(preview.items.filter(row => row.consent.allowed)).toHaveLength(2);
    expect((await consent(writer, false)).status).toBe(200);
    const publish = actor => http(`/admin${leaderboard}`, actor, { method: 'POST', body: { revision: preview.revision } });
    expect((await publish(moderator)).status).toBe(403);
    expect((await publish(outsider)).status).toBe(403);
    expect((await Promise.all([publish(admin), publish(admin)])).map(row => row.status)).toEqual([200, 200]);
    expect(await Access.countDocuments({ event: workshop._id, action: 'publish_leaderboard' })).toBe(1);
    const official = (await http(leaderboard)).data;
    expect(official.items).toEqual(expect.arrayContaining([
      { group: 1, rank: 1, message: 'Yazar paylaşım yapmayı tercih etmedi.' },
      expect.objectContaining({ group: 1, rank: 1, author: null, text: 'Teslim metni 1', averageScore: 14 }),
    ]));
    expect(JSON.stringify(official)).not.toMatch(/real-reviewer|Özel geri bildirim|Metin 1/);
    expect((await consent(reviewer, false)).status).toBe(200);
    expect((await consent(reviewer, true)).status).toBe(409);
    expect((await http(leaderboard)).data.items.every(row => !row.text && !row.criterionAverages)).toBe(true);
    expect((await http(`${url}/showcase`)).data.items).toEqual([]);
    expect((await http(`${url}/showcase`, admin, { method: 'PUT', body: { mode: 'username' } })).status).toBe(404);
    expect((await http(`${url}/showcase`, writer, { method: 'PUT', body: { mode: 'username', user: id(reviewer) } })).status).toBe(400);
    expect((await http(`${url}/showcase`, writer, { method: 'PUT', body: { mode: 'anonymous' } })).status).toBe(200);
    expect((await http(`${url}/showcase`)).data.items).toEqual([{ code: expect.not.stringMatching(/^Metin/), author: null, text: 'Teslim metni 0' }]);
    expect((await http(`${url}/showcase`, writer, { method: 'PUT', body: { mode: 'username' } })).status).toBe(200);
    expect((await http(`${url}/showcase`)).data.items[0].author).toEqual({ username: 'real-writer' });
    expect((await http(`${url}/visibility`, null, { method: 'PATCH', headers: web, body: { text: 'anonymous' } })).status).toBe(200);
    expect((await http(`${url}/visibility`, reviewer, { method: 'PATCH', body: { feedback: 'anonymous' } })).status).toBe(200);
    expect((await http(`${url}/visibility`, reviewer, { method: 'PATCH', body: { feedback: 'username' } })).status).toBe(409);
    expect((await http(`${url}/archive`, writer)).data.feedback).toEqual(ownArchive.feedback.map(item => ({ ...item, reviewer: null })));
    const afterAnonymizing = (await http(`${url}/results`, writer)).data.items;
    expect(afterAnonymizing.map(({ author: _author, ...result }) => result))
      .toEqual(initial.items.map(({ author: _author, ...result }) => result));
    expect(afterAnonymizing[0].author ?? null).toBeNull();
    expect((await http(reviewUrl, reviewer, { method: 'PUT', body: { scores } })).status).toBe(409);
    expect(await Review.countDocuments({ event: workshop._id })).toBe(12);
    expect(await Notification.countDocuments({ liveWritingEvent: workshop._id })).toBe(4);
    expect((await http('/notifications', writer)).data.items).toMatchObject([{ sender: null,
      text: 'Yazı atölyesi sonuçların hazır. Bir atölye başarısı kazandın!' }]);
    expect(await Version.countDocuments({ event: workshop._id, publicationKey: `live-writing:${id(workshop)}:results-published:1` })).toBe(1);
    expect((await http('/notifications', outsider)).data.items).toEqual([]);
    expect((await http(`${url}/showcase`, writer, { method: 'PUT', body: { mode: 'private' } })).status).toBe(200);
    expect(await http(`${url}/showcase`)).toMatchObject({ status: 200, data: { items: [] }, cache: 'private, no-store' });
    expect((await http(`${url}/achievements/${reviewerGold.id}`, reviewer, { method: 'PATCH',
      body: { showAward: true, acknowledgeIdentityLink: true } })).status).toBe(200);
    const update = await http(`/admin${reviewUrl}/moderation`, admin, { method: 'PATCH', body: { action: 'invalidate', reason: 'Sınama düzeltmesi.' } });
    expect(update).toMatchObject({ status: 200, data: { version: 2 } });
    expect(await Achievement.findById(gold.id).lean()).toMatchObject({ valid: false, pinned: true, shareText: true,
      history: [{ valid: true, version: 1 }, { valid: false, version: 2 }] });
    expect((await http(`${profile}?view=texts`)).data.items).toEqual([]);
    expect((await http(leaderboard)).status).toBe(404);
    expect((await http(`/public/profile/${id(reviewer)}/workshop-achievements`)).data.items).toMatchObject([{ title: reviewerGold.title }]);
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'false');
    try {
      expect((await http(`${url}/showcase`)).status).toBe(404);
      expect((await http(`${url}/archive`, writer)).status).toBe(404);
      expect((await http('/notifications', writer)).data.items).toEqual([]);
    } finally { vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true'); }
    await mongoose.connection.transaction(session => eraseLiveWritingParticipation({ $in: [writer._id] }, session));
    expect(await Text.exists({ _id: first._id })).toBeNull();
    expect(await Review.countDocuments({ event: workshop._id })).toBe(6);
    expect(await Notification.countDocuments({ liveWritingEvent: workshop._id })).toBe(3);
    expect(await Achievement.countDocuments({ event: workshop._id, user: writer._id })).toBe(0);
    expect((await http(`${url}/archive`, reviewer)).data.result).toMatchObject({ rank: 1, reviewCount: 3, averageScore: 14 });
    await User.updateOne({ _id: admin._id }, { $set: { role: 'user' } });
    expect((await http(`${adminUrl}/privacy-records`, admin)).status).toBe(403);
  }, 20_000);
});
