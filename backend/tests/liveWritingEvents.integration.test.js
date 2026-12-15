import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newTermsAcceptance } from '../config/terms.js';
import cookieOrigin from '../middlewares/cookieOrigin.js';
import ensureAuth from '../middlewares/ensureAuth.js';
import requireRole from '../middlewares/requireRole.js';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import adminRoutes from '../routes/admin.js';
import memberRoutes from '../routes/liveWritingEvents.js';
import { createNativeSession, createWebSession } from '../services/authSession.js';
import { prepareEventNumbers } from '../services/liveWritingNumbers.js';
import { exerciseById } from '../../shared/writingExercises.ts';

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const database = `acb_live_writing_test_${randomUUID().replaceAll('-', '')}`;
const path = '/api/admin/live-writing-events';
const publicPath = '/api/live-writing-events';
const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

function draft(changes = {}) {
  return { requestId: randomUUID(), name: 'Kıyıda bir akşam', shortDescription: 'Kısa bir yazı buluşması.',
    type: 'scored', startsAt: `${day(40)}T20:30`, registrationOpensAt: `${day(38)}T12:00`,
    registrationClosesAt: `${day(40)}T19:30`, exerciseId: 'object-memory', ...changes };
}

describe.skipIf(!uri)('live writing admin routes with test accounts and MongoDB', () => {
  let server, base, admin, cookie, tokens;

  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri)) throw new Error('Only isolated loopback MongoDB is allowed.');
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
    vi.stubEnv('CLIENT_URL', 'https://workshop.example.test');
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', undefined);
    await mongoose.connect(uri, { dbName: database });
    await LiveWritingEvent.createIndexes();
    const accounts = await Promise.all(['admin', 'user', 'moderator'].map(role => User.create({
      email: `${role}@example.test`, kullaniciAdi: `workshop_${role}`, role, birthYear: 1990, emailVerified: true,
      ...newTermsAcceptance(),
    })));
    [admin] = accounts;
    tokens = Object.fromEntries(await Promise.all(accounts.map(async account => [account.role, await createNativeSession(account)])));
    await createWebSession({}, { cookie: (name, value) => { cookie = `${name}=${value}`; }, set() {} }, admin);
    const app = express();
    app.use(cookieParser(), express.json(), cookieOrigin);
    for (const prefix of ['/api/admin', '/api/test-admin']) app.use(prefix, ensureAuth, requireRole('admin'), adminRoutes);
    app.use(publicPath, memberRoutes);
    app.use((req, res) => res.status(404).json({ message: 'Bulunamadı.' }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}`;
  }, 30000);

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    vi.unstubAllEnvs();
  });

  async function send(suffix = '', { method = 'GET', role = 'admin', body, headers, prefix = path } = {}) {
    const token = tokens[role];
    const res = await fetch(base + prefix + suffix, { method, headers: {
      ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }), ...headers,
    }, ...(body && { body: JSON.stringify(body) }) });
    return { status: res.status, cache: res.headers.get('cache-control'), data: res.status === 204 ? null : await res.json() };
  }
  const create = body => send('', { method: 'POST', body });
  const edit = (item, body) => send(`/${item._id}`, { method: 'PUT', body: { ...body, revision: item.revision } });
  const status = (item, action, extra = {}) => send(`/${item._id}/status`, { method: 'PATCH', body: {
    action, revision: item.revision, reason: 'Yerel yönetici işlemi.', ...(action === 'approve' && { allowSmall: true }), ...extra,
  } });

  it('uses persisted admin roles, denies guests and moderators, and applies cookie origin checks', async () => {
    for (const role of ['guest', 'user', 'moderator']) {
      const code = role === 'guest' ? 401 : 403;
      for (const suffix of ['', '/catalog']) expect((await send(suffix, { role })).status).toBe(code);
      expect((await send('', { method: 'POST', body: draft(), role, headers: { 'x-role': 'admin' } })).status).toBe(code);
    }
    expect((await send('', { prefix: '/api/test-admin/live-writing-events' })).status).toBe(200);
    const web = { role: 'guest', method: 'POST', body: draft() };
    expect((await send('', { ...web, headers: { Cookie: cookie, Origin: 'https://untrusted.example.test' } })).status).toBe(403);
    expect((await send('', { ...web, headers: { Cookie: cookie } })).status).toBe(403);
    const result = await send('', { ...web, headers: { Cookie: cookie, Origin: 'https://workshop.example.test' } });
    expect(result.status).toBe(201);
    expect(result.data.item.createdBy).toBe(String(admin._id));
    const { item } = result.data;
    const mobileDetail = await send(`/${item._id}`);
    expect(mobileDetail.data.item).toMatchObject({ _id: item._id, eventNumber: item.eventNumber, revision: item.revision });
    const update = await edit(mobileDetail.data.item, { ...web.body, shortDescription: 'Mobilden güncellenen açıklama.' });
    expect(update.status).toBe(200);
    const webDetail = await send(`/${item._id}`, { role: 'guest', headers: { Cookie: cookie, Origin: 'https://workshop.example.test' } });
    expect(webDetail.data.item).toMatchObject({ shortDescription: 'Mobilden güncellenen açıklama.', revision: item.revision + 1 });
  });

  it('keeps the feature and private metadata unavailable to members, with no notifications', async () => {
    const { data: { item } } = await create(draft({ name: 'Özel etkinlik' }));
    for (const suffix of ['', `/${item._id}`, `/${item._id}/identity`]) {
      const response = await send(suffix, { role: 'user', prefix: publicPath });
      expect(response).toMatchObject({ status: 404, cache: 'private, no-store' });
      expect(JSON.stringify(response.data)).not.toMatch(/Özel etkinlik|exercise|history|createdBy|email|metadata/);
    }
    expect((await send(`/${item._id}`, { role: 'user' })).status).toBe(403);
    expect((await send(`/${item._id}/identity`)).status).toBe(404);
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
    try { expect((await send(`/${item._id}`, { role: 'user', prefix: publicPath })).status).toBe(404); }
    finally { vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', undefined); }
    expect(await Notification.countDocuments()).toBe(0);
  });

  it('blocks reads and admin operations on a configured application database even if rollout flags are enabled', async () => {
    const eventCount = await LiveWritingEvent.countDocuments();
    const previous = Object.fromEntries(['MONGO_URI', 'LIVE_WRITING_EVENTS_ENABLED', 'LIVE_WRITING_CONTEST_ENABLED']
      .map(name => [name, process.env[name]]));
    vi.stubEnv('MONGO_URI', 'mongodb://127.0.0.1/application');
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
    vi.stubEnv('LIVE_WRITING_CONTEST_ENABLED', 'true');
    try {
      expect((await send('/catalog')).data).toMatchObject({ memberAccessEnabled: false });
      expect((await send('', { prefix: publicPath, role: 'user' })).status).toBe(404);
      expect((await send()).status).toBe(404);
      expect((await create(draft())).status).toBe(404);
      expect((await send('/meetup-beta', { method: 'PATCH', body: { target: 20 } })).status).toBe(404);
      expect(await LiveWritingEvent.countDocuments()).toBe(eventCount);
      expect(await Notification.countDocuments()).toBe(0);
    } finally {
      for (const [name, value] of Object.entries(previous)) vi.stubEnv(name, value);
    }
  });

  it('rejects invalid dates, ranges and capacity, and accepts a small event', async () => {
    for (const changes of [
      { startsAt: `${day(-1)}T20:30` }, { startsAt: '2030-02-30T12:00' }, { timeZone: 'Mars/Olympus' },
      { registrationOpensAt: `${day(-2)}T12:00` }, { settings: { writingMinutes: 0 } }, { settings: { totalCapacity: 151 } },
      { settings: { groupCapacity: 16 } }, { settings: { reviewMinutes: 2.5 } }, { settings: { minRankingReviews: 6 } },
      { settings: { minRankingReviews: 2 } },
      { settings: { targetReviews: 5, groupCapacity: 5 } }, { settings: { anonymousReview: 'true' } },
    ]) expect((await create(draft(changes))).status, JSON.stringify(changes)).toBe(400);
    const { data } = await create(draft({ settings: { totalCapacity: 4, maxWords: 400, allowExamples: false } }));
    expect(data.item.settings).toMatchObject({ totalCapacity: 4, maxWords: 400, recommendedMinimumParticipants: 6, allowExamples: false });
    expect(data.item.settings.minRankingReviews).toBe(3);
    const body = draft({ settings: { minRankingReviews: 4 } });
    const raised = await create(body);
    expect(raised).toMatchObject({ status: 201, data: { item: { settings: { minRankingReviews: 4 } } } });
    expect((await edit(raised.data.item, { ...body, settings: { minRankingReviews: 2 } })).status).toBe(400);
  });

  it('shows the full catalog and preserves exercise and scoring snapshots across catalog edits', async () => {
    const { data: catalog } = await send('/catalog');
    expect(catalog.items).toHaveLength(100);
    const body = draft();
    const { data: { item } } = await create(body);
    expect(item.scoring).toMatchObject({ version: 1, minScore: 1, maxScore: 5, minTotal: 4, maxTotal: 20 });
    expect(item).not.toHaveProperty('requestId');
    expect(item).not.toHaveProperty('requestHash');
    const source = exerciseById(body.exerciseId);
    const original = source.title;
    source.title = 'Katalogda güncellenen başlık';
    let edited;
    try {
      expect((await send('/catalog')).data.items.find(row => row.id === source.id).title).toBe(source.title);
      expect((await send(`/${item._id}`)).data.item.exercise).toEqual(item.exercise);
      edited = (await edit(item, { ...body, name: 'Yeni etkinlik adı' })).data.item;
      expect(edited.exercise).toEqual(item.exercise);
    } finally { source.title = original; }
    const switched = (await edit(edited, { ...body, exerciseId: 'dialogue', type: 'unscored', reason: 'Etkinlik biçimi değişti.' })).data.item;
    expect(switched).not.toHaveProperty('scoring');
    expect(switched.settings).not.toHaveProperty('minRankingReviews');
    expect(switched.exercise.id).toBe('dialogue');
    expect(switched.history.at(-1)).toMatchObject({ reason: 'Etkinlik biçimi değişti.', previousExercise: item.exercise });
  });

  it('deduplicates simultaneous creates and status changes and rejects attempts to start future phases', async () => {
    const body = draft();
    const created = await Promise.all([create(body), create(body)]);
    expect(created.map(result => result.status).sort()).toEqual([200, 201]);
    const item = created[0].data.item;
    expect(created[1].data.item._id).toBe(item._id);
    expect(item.eventNumber).toBeGreaterThan(0);
    expect(created[1].data.item.eventNumber).toBe(item.eventNumber);
    const parallel = await Promise.all([create(draft()), create(draft())]);
    expect(new Set([item.eventNumber, ...parallel.map(row => row.data.item.eventNumber)]).size).toBe(3);
    expect((await create({ ...body, name: 'Another payload' })).status).toBe(409);
    expect((await status(item, 'start')).status).toBe(400);
    expect((await status(item, 'approve', { allowSmall: false })).status).toBe(409);
    const approvals = await Promise.all([status(item, 'approve'), status(item, 'approve')]);
    expect(approvals.map(result => result.status).sort()).toEqual([200, 409]);
    const planned = (await send(`/${item._id}`)).data.item;
    expect(planned.history.map(entry => entry.action)).toEqual(['created', 'approve']);
    expect((await send('?bucket=planned')).data.items.some(row => row._id === item._id)).toBe(true);
    await LiveWritingEvent.updateOne({ _id: item._id }, { $set: { status: 'writing', writingStartedAt: new Date() }, $inc: { revision: 1 } });
    const writing = (await send(`/${item._id}`)).data.item;
    expect(writing.canEdit).toBe(false);
    expect((await edit(writing, { ...body, exerciseId: 'dialogue' })).status).toBe(409);
  });

  it('keeps the original registration opening when rescheduling an announced event', async () => {
    const body = draft({ timeZone: 'UTC' });
    const { data: { item } } = await create(body);
    const announced = (await status(item, 'announce')).data.item;
    const registrationOpensAt = `${day(-1)}T12:00`;
    await LiveWritingEvent.updateOne({ _id: item._id }, { $set: { registrationOpensAt: new Date(`${registrationOpensAt}Z`) } });

    const dates = { ...body, startsAt: `${day(41)}T20:30`, registrationOpensAt };
    expect((await status(announced, 'postpone', { ...dates, registrationOpensAt: `${day(-2)}T12:00` })).status).toBe(400);
    const saved = await status(announced, 'postpone', dates);
    expect(saved).toMatchObject({ status: 200, data: { item: {
      status: 'postponed', startsAt: `${dates.startsAt}:00.000Z`, registrationOpensAt: `${registrationOpensAt}:00.000Z`,
    } } });
  });

  it('records postponement and cancellation, and only deletes empty drafts without reviving retries', async () => {
    const body = draft();
    const { data: { item } } = await create(body);
    expect((await status(item, 'postpone', body)).status).toBe(409);
    const postponed = (await status(item, 'postpone', { ...body, startsAt: `${day(41)}T20:30`, reason: 'Yeni tarih belirlendi.' })).data.item;
    expect(postponed.history.at(-1)).toMatchObject({ action: 'postpone', reason: 'Yeni tarih belirlendi.', to: 'postponed' });
    expect(postponed.history.at(-1).previousSchedule.startsAt).toBe(item.startsAt);
    const approved = (await status(postponed, 'approve')).data.item;
    const cancelled = (await status(approved, 'cancel', { reason: 'Program değişikliği.' })).data.item;
    expect(cancelled.eventNumber).toBe(item.eventNumber);
    expect(cancelled.history.at(-1)).toMatchObject({ action: 'cancel', reason: 'Program değişikliği.', to: 'cancelled' });
    expect((await status(cancelled, 'approve')).status).toBe(409);
    expect((await send(`/${item._id}?revision=${cancelled.revision}`, { method: 'DELETE' })).status).toBe(409);
    const payload = draft();
    const empty = (await create(payload)).data.item;
    const remove = () => send(`/${empty._id}?revision=${empty.revision}`, { method: 'DELETE' });
    await LiveWritingEvent.updateOne({ _id: empty._id }, { $set: { hasActivity: true } });
    expect((await remove()).status).toBe(409);
    const safePayload = draft();
    const safe = (await create(safePayload)).data.item;
    for (let i = 0; i < 2; i++) expect((await send(`/${safe._id}?revision=${safe.revision}`, { method: 'DELETE' })).status).toBe(204);
    expect((await send(`/${safe._id}`)).status).toBe(404);
    expect((await create(safePayload)).status).toBe(410);
    expect((await LiveWritingEvent.findById(safe._id).lean()).history.map(entry => entry.action)).toEqual(['created', 'deleted']);
    expect((await LiveWritingEvent.findById(safe._id).lean()).eventNumber).toBe(safe.eventNumber);
    const legacy = await LiveWritingEvent.create({ status: 'cancelled', requestId: randomUUID(), requestHash: randomUUID() });
    await prepareEventNumbers();
    const migrated = await LiveWritingEvent.findById(legacy._id).lean();
    expect(migrated.eventNumber).toBeGreaterThan(safe.eventNumber);
    await prepareEventNumbers();
    expect((await LiveWritingEvent.findById(legacy._id).lean()).eventNumber).toBe(migrated.eventNumber);
    expect((await create(draft({ eventNumber: item.eventNumber }))).data.item.eventNumber).toBeGreaterThan(migrated.eventNumber);
    expect(await Notification.countDocuments()).toBe(0);
  });
});
