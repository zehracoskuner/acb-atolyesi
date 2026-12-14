import { beforeAll, afterAll, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Work from '../models/Work.js';
import Chapter from '../models/Chapter.js';
import Log from '../models/Log.js';
import AuthSession from '../models/AuthSession.js';
import Notification from '../models/Notification.js';
import NotificationPreference from '../models/NotificationPreference.js';
import PushDelivery from '../models/PushDelivery.js';
import WebPushDelivery from '../models/WebPushDelivery.js';
import router from '../routes/notifications.js';
import { createNativeSession, createWebSession } from '../services/authSession.js';
import { newTermsAcceptance } from '../config/terms.js';
import { prepareNotificationRetention } from '../services/notificationRetention.js';
import { notifyNewChapter } from '../services/activityNotifications.js';
import { notifyReply } from '../services/notificationService.js';

let mongo, server, base, user, now, cutoff;
const retainedModels = [Notification, PushDelivery, WebPushDelivery];
beforeAll(async () => {
  vi.stubEnv('JWT_SECRET', 'notification-retention-isolated-test-secret-123456789');
  mongo = await MongoMemoryServer.create({
    binary: { version: '7.0.14', downloadDir: fileURLToPath(new URL('../node_modules/.cache/mongodb-binaries', import.meta.url)) },
    instance: { args: ['--setParameter', 'ttlMonitorEnabled=false', '--setParameter', 'ttlMonitorSleepSecs=1'] },
  });
  await mongoose.connect(mongo.getUri(), { dbName: 'notification_retention_test', autoIndex: false });
  await prepareNotificationRetention();
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api/notifications', router);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/api/notifications`;
}, 120000);
afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await mongo?.stop();
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  await mongoose.connection.db.admin().command({ setParameter: 1, ttlMonitorEnabled: false });
  await Promise.all([...retainedModels, User, AuthSession, NotificationPreference, Work, Chapter, Log].map(model => model.deleteMany({})));
  now = Date.now();
  cutoff = now - 90 * 86400 * 1000;
  user = await User.create({ email: 'retention@test.example', kullaniciAdi: 'retention',
    birthYear: 1990, profileComplete: true, ...newTermsAcceptance() });
});
afterEach(() => vi.restoreAllMocks());

async function seedNotification(age, read = false, recipient = user._id) {
  return Notification.create({ recipient, type: 'follow', text: 'Test notification', read,
    createdAt: new Date(age), updatedAt: new Date(now) });
}

it('returns readable context, filters unread notices and withholds inaccessible content', async () => {
  const author = await User.create({ email: 'avatar@test.example', kullaniciAdi: 'kalem', avatarUrl: 'https://example.test/avatar.png',
    birthYear: 1990, profileComplete: true, ...newTermsAcceptance() });
  const work = await Work.create({ user: author._id, title: 'Kıyı', status: 'published' });
  const chapter = await Chapter.create({ work: work._id, title: 'İlk bölüm', order: 1, status: 'published', content: 'Yayımlanan içerik' });
  const draft = await Chapter.create({ work: work._id, title: 'DRAFT_SECRET', order: 2, status: 'draft', content: '' });
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: [chapter._id] });
  const reportId = new mongoose.Types.ObjectId();
  const [follow, published, hidden, report, staff] = await Notification.create([
    { recipient: user._id, sender: author._id, type: 'follow', text: 'kalem seni takip etmeye başladı.', read: true },
    { recipient: user._id, sender: author._id, type: 'new_chapter', work: work._id, chapter: chapter._id, text: 'Yeni bölüm' },
    { recipient: user._id, sender: author._id, type: 'new_chapter', work: work._id, chapter: draft._id, text: 'DRAFT_SECRET' },
    { recipient: user._id, type: 'report_update', report: reportId, text: `Başvuru ${reportId}: Karar yayımlandı.` },
    { recipient: user._id, sender: author._id, type: 'new_registration', text: 'Yönetim bildirimi' },
  ]);
  const headers = { Authorization: `Bearer ${await createNativeSession(user)}` };
  const inbox = (suffix = '') => fetch(base + suffix, { headers }).then(response => response.json());
  const all = await inbox();
  const byId = Object.fromEntries(all.items.map(item => [item._id, item]));
  expect(byId[follow.id].sender).toMatchObject({ kullaniciAdi: 'kalem', avatarUrl: 'https://example.test/avatar.png' });
  expect(byId[published.id]).toMatchObject({ work: { title: 'Kıyı' }, chapter: { title: 'İlk bölüm' } });
  expect(byId[hidden.id]).toMatchObject({ unavailable: true, sender: null, chapter: null });
  expect(byId[staff.id]).toMatchObject({ unavailable: true, sender: null });
  expect(JSON.stringify(all)).not.toContain('DRAFT_SECRET');
  expect(byId[report.id].text).toBe('Başvurunuz: Karar yayımlandı.');
  expect((await inbox('?unread=1&limit=1')).unreadCount).toBe(4);
  expect((await inbox('?unread=1')).items.map(item => item._id)).not.toContain(follow.id);
  await Work.updateOne({ _id: work._id }, { isAnonymous: true });
  expect((await inbox()).items.find(item => item._id === published.id).sender).toBeNull();
  const other = await Notification.create({ recipient: author._id, type: 'warning', text: 'Uyarı' });
  expect((await fetch(`${base}/read-all`, { headers, method: 'PATCH' })).status).toBe(200);
  expect(await inbox('?unread=1')).toEqual({ items: [], unreadCount: 0 });
  expect((await Notification.findById(other.id)).read).toBe(false);
});

it('honors per-account subscriptions and thread mutes from the authenticated mobile endpoint', async () => {
  const author = await User.create({ email: 'author@test.example', kullaniciAdi: 'writer', birthYear: 1990, profileComplete: true, ...newTermsAcceptance() });
  const work = { _id: new mongoose.Types.ObjectId(), title: 'Test work', user: author._id, status: 'published' };
  const chapter = { _id: new mongoose.Types.ObjectId(), status: 'published' };
  await Work.collection.insertOne(work);
  const token = await createNativeSession(user);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const pref = (kind, id, enabled) => fetch(`${base}/preferences/${kind}/${id}`, { headers,
    ...(enabled === undefined ? {} : { method: 'PUT', body: JSON.stringify({ enabled }) }) });
  expect((await fetch(`${base}/preferences/chapters/${work._id}`)).status).toBe(401);
  expect(await (await pref('chapters', work._id)).json()).toEqual({ enabled: null });
  expect((await pref('chapters', work._id, true)).status).toBe(200);
  const authorHeaders = { Authorization: `Bearer ${await createNativeSession(author)}` };
  expect(await (await fetch(`${base}/preferences/chapters/${work._id}`, { headers: authorHeaders })).json()).toEqual({ enabled: null });
  await notifyNewChapter(chapter, work, null);
  expect(await Notification.countDocuments({ recipient: user._id, type: 'new_chapter' })).toBe(1);
  await User.updateOne({ _id: user._id }, { $addToSet: { following: author._id } });
  await pref('chapters', work._id, false);
  await notifyNewChapter(chapter, work, null);
  expect(await Notification.countDocuments({ recipient: user._id, type: 'new_chapter' })).toBe(1);
  await pref('chapter', chapter._id, false);
  await notifyReply({ senderId: author._id, recipientId: user._id, workId: work._id, chapterId: chapter._id });
  expect(await Notification.countDocuments({ recipient: user._id, type: 'comment' })).toBe(0);
  await pref('chapter', chapter._id, null);
  await notifyReply({ senderId: author._id, recipientId: user._id, workId: work._id, chapterId: chapter._id });
  expect(await Notification.countDocuments({ recipient: user._id, type: 'comment' })).toBe(1);
});

it('lists saved preferences and accessible recent discussions only for the current account', async () => {
  const author = await User.create({ email: 'author@test.example', kullaniciAdi: 'writer', birthYear: 1990, profileComplete: true, ...newTermsAcceptance() });
  const chapter = new mongoose.Types.ObjectId(), work = new mongoose.Types.ObjectId(), missing = new mongoose.Types.ObjectId();
  await Work.collection.insertOne({ _id: work, title: 'Yeraltı Bahçesi', user: author._id, status: 'published', publishedChapterIds: [chapter] });
  await Chapter.collection.insertOne({ _id: chapter, title: 'Kapı', work, user: author._id, status: 'published' });
  const publicLog = await Log.create({ author: author._id, content: 'Bir günlük paylaşımı', visibility: 'public' });
  const privateLog = await Log.create({ author: author._id, content: 'Gizli paylaşım', visibility: 'private' });
  const headers = { Authorization: `Bearer ${await createNativeSession(user)}`, 'Content-Type': 'application/json' };
  const update = (target, enabled) => fetch(`${base}/preferences/${target}`, { method: 'PUT', headers, body: JSON.stringify({ enabled }) });
  await update(`chapters/${work}`, true);
  await update(`chapter/${chapter}`, false);
  await update(`log/${missing}`, false);
  expect((await fetch(`${base}/preferences`)).status).toBe(401);
  expect((await fetch(`${base}/preferences?page=-1`, { headers })).status).toBe(400);
  const works = await (await fetch(`${base}/preferences?section=works`, { headers })).json();
  expect(works).toEqual({ items: [{ kind: 'chapters', id: String(work), title: 'Yeraltı Bahçesi', enabled: true }], recent: [], hasMore: false });
  const path = `${base}/preferences?section=threads&recent=chapter:${chapter},log:${publicLog.id},log:${privateLog.id}`;
  const read = () => fetch(path, { headers }).then(response => response.json());
  const initial = await read();
  expect(initial.items).toEqual(expect.arrayContaining([
    { kind: 'chapter', id: String(chapter), title: 'Kapı', subtitle: 'Yeraltı Bahçesi', enabled: false },
    { kind: 'log', id: String(missing), title: null, enabled: false },
  ]));
  expect(initial.recent).toEqual([{ kind: 'log', id: publicLog.id, title: 'Bir günlük paylaşımı', subtitle: 'Günlük sohbeti', enabled: null }]);
  await update(`chapter/${chapter}`, null);
  expect((await read()).recent.map(item => item.id)).toEqual([String(chapter), publicLog.id]);
  const other = { Authorization: `Bearer ${await createNativeSession(author)}` };
  expect((await (await fetch(path, { headers: other })).json()).items).toEqual([]);
});

it('installs 90-day TTL indexes even with autoIndex disabled and can run again', async () => {
  await prepareNotificationRetention();
  for (const model of retainedModels) {
    const indexes = await model.collection.indexes();
    expect(indexes.find(index => index.key.createdAt === 1)).toMatchObject({ expireAfterSeconds: 7776000 });
  }
});

it.each(['web', 'mobile'])('%s excludes expired read/unread items and the exact boundary before TTL deletion', async client => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  await seedNotification(cutoff - 1);
  await seedNotification(cutoff - 1, true);
  await seedNotification(cutoff);
  const oldestActive = await seedNotification(cutoff + 1);
  const recent = await seedNotification(now - 1000, true);
  await seedNotification(now - 500, false, new mongoose.Types.ObjectId());
  let headers;
  if (client === 'mobile') headers = { Authorization: `Bearer ${await createNativeSession(user)}` };
  else {
    let token;
    await createWebSession({}, { cookie: (name, value) => { token = value; }, set: () => {} }, user, false);
    headers = { Cookie: `token=${token}` };
  }
  // Prove the API is filtering, rather than relying on the database monitor.
  expect(await Notification.countDocuments()).toBe(6);
  const response = await fetch(base, { headers });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.items.map(item => item._id)).toEqual([String(recent._id), String(oldestActive._id)]);
  expect(body.unreadCount).toBe(1);
  const marked = await fetch(`${base}/${oldestActive._id}/read`, { method: 'PATCH', headers });
  expect(marked.status).toBe(200);
  expect((await Notification.findById(oldestActive._id)).createdAt.getTime()).toBe(cutoff + 1);
  expect((await (await fetch(base, { headers })).json()).unreadCount).toBe(0);
});

it('physically deletes expired notifications and delivery records while preserving recent ones', async () => {
  await seedNotification(cutoff - 86400000);
  await seedNotification(cutoff - 86400000, true);
  await seedNotification(now);
  for (const model of [PushDelivery, WebPushDelivery]) {
    await model.collection.insertMany([cutoff - 86400000, now].map(time => ({
      notification: new mongoose.Types.ObjectId(), createdAt: new Date(time), updatedAt: new Date(now),
    })));
  }
  await mongoose.connection.db.admin().command({ setParameter: 1, ttlMonitorEnabled: true });
  await expect.poll(async () => Promise.all(retainedModels.map(model => model.countDocuments())), {
    timeout: 10000, interval: 200,
  }).toEqual([1, 1, 1]);
  expect((await Notification.findOne()).createdAt.getTime()).toBe(now);
}, 15000);
