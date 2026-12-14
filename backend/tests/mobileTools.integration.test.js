import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
vi.mock('dotenv/config', () => ({}));
vi.mock('../services/emailService.js', () => ({ sendVerificationEmail: vi.fn(), sendPasswordResetEmail: vi.fn(), sendEmailVerifyOtp: vi.fn(), sendStaffMail: vi.fn() }));
// This suite sends a bulk of independent saves in seconds; quotas have their own tests.
vi.mock('../middlewares/rateLimiter.js', async importOriginal => ({ ...(await importOriginal()), writeLimiter: (_req, _res, next) => next() }));
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import auth from '../routes/auth.js';
import mobile from '../routes/mobile.js';
import notes from '../routes/notes.js';
import workNotes from '../routes/workNotes.js';
import characters from '../routes/characters.js';
import plots from '../routes/plots.js';
import world from '../routes/world.js';
import Work from '../models/Work.js';
import User from '../models/User.js';
import Note from '../models/Note.js';
import { newTermsAcceptance } from '../config/terms.js';
import { createWebSession } from '../services/authSession.js';

const initial = { title: 'Çağrı’nın notu', content: '<h2>İstanbul</h2><p><strong>Yağmur</strong> ve <em>öykü</em>.</p>', body: '<p>Üç şehir.</p>',
  name: 'Gezgin', role: 'Anlatıcı', tagline: 'Kendi sesini arar', notes: 'Türkçe notlar', description: 'Sabah', goal: 'Tanışma', act: 'giris', status: 'idea', draftText: 'İlk sahne', characters: [] };
describe('mobile form durability contract on real routes and MongoDB', () => {
  let repl, server, base, token, otherToken, workId, webCookie;
  beforeAll(async () => {
    vi.stubEnv('JWT_SECRET', randomUUID() + randomUUID());
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(repl.getUri(), { dbName: `mobile_forms_${randomUUID().replaceAll('-', '')}` });
    for (const name of ['author', 'other']) await User.create({ email: `${name}@example.test`, kullaniciAdi: `forms_${name}`, sifreHash: await bcrypt.hash('real-test-password', 4), emailVerified: true, profileComplete: true, birthYear: 1990, ...newTermsAcceptance() });
    const app = express(); app.use(express.json(), cookieParser());
    app.use('/api/auth', auth); app.use('/api/mobile', mobile); app.use('/api/notes', notes);
    app.use('/api/works/:workId/notes', workNotes); app.use('/api/characters', characters); app.use('/api/plots', plots); app.use('/api/world', world);
    app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
    server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); }); base = `http://127.0.0.1:${server.address().port}/api`;
    token = (await request('/auth/login', 'POST', { email: 'author@example.test', sifre: 'real-test-password', client: 'native' }, '')).data.token;
    otherToken = (await request('/auth/login', 'POST', { email: 'other@example.test', sifre: 'real-test-password', client: 'native' }, '')).data.token;
    const owner = await User.findOne({ email: 'author@example.test' });
    await createWebSession({}, { cookie: (name, value) => { webCookie = `${name}=${value}`; }, set: () => {} }, owner);
    workId = String((await Work.create({ user: owner._id, title: 'Yağmurun Öyküsü' }))._id);
  }, 600000);
  afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); await mongoose.disconnect(); if (repl) await repl.stop(); vi.unstubAllEnvs(); }, 30000);
  async function request(path, method = 'GET', body, credential = token) {
    const headers = { 'Content-Type': 'application/json' };
    if (credential) Object.assign(headers, credential === webCookie ? { Cookie: webCookie } : { Authorization: `Bearer ${credential}` });
    const r = await fetch(base + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, data: await r.json() };
  }
  const options = kind => ({ ...(kind !== 'personal' ? { workId } : {}), ...(kind === 'world' ? { category: 'locations' } : {}) });
  const mutation = kind => ({ ...options(kind), draftId: randomUUID(), data: { ...initial } });

  it.each(['personal', 'notes', 'characters', 'scenes', 'world'])('preserves %s and rejects an old version after a legacy web edit', async kind => {
    const body = mutation(kind); const created = await request(`/mobile/tools/${kind}`, 'POST', body);
    expect(created.status).toBe(200);
    const saved = created.data.saved; expect(saved.version).toMatch(/^[a-f\d]{64}$/);
    const query = new URLSearchParams(options(kind));
    expect((await request(`/mobile/tools/${kind}/${saved.recordId}?${query}`)).data.saved).toEqual(saved);
    const legacyPath = kind === 'personal' ? `/notes/${saved.recordId}` : kind === 'notes' ? `/works/${workId}/notes/${saved.recordId}` : kind === 'characters' ? `/characters/${saved.recordId}` : kind === 'scenes' ? `/plots/${workId}/scenes/${saved.recordId}` : `/world/${workId}/entries/${saved.recordId}`;
    const changed = kind === 'personal' ? { content: '<p>Web yeni metin.</p>' } : kind === 'notes' ? { body: '<p>Web yeni metin.</p>' } : kind === 'characters' ? { workId, notes: 'Web karakter notu' } : kind === 'scenes' ? { draftText: 'Web sahne metni' } : { category: 'locations', notes: 'Web dünya notu' };
    expect((await request(legacyPath, kind === 'notes' ? 'PUT' : 'PATCH', changed, webCookie)).status).toBe(200);
    const stale = await request(`/mobile/tools/${kind}`, 'POST', { ...body, recordId: saved.recordId, expectedVersion: saved.version });
    expect(stale.status).toBe(409); expect(stale.data.current.version).not.toBe(saved.version);
    expect((await request(`/mobile/tools/${kind}/${saved.recordId}?${query}`)).data.saved).toEqual(stale.data.current);
    const explicit = await request(`/mobile/tools/${kind}`, 'POST', { ...body, recordId: saved.recordId, expectedVersion: stale.data.current.version });
    expect(explicit.status).toBe(200);
    for (const [key, value] of Object.entries(saved.data)) expect(explicit.data.saved.data[key]).toEqual(value);
  });

  it('makes retried creation idempotent and exposes divergent retries as a conflict', async () => {
    const body = mutation('personal');
    const [a, b] = await Promise.all([request('/mobile/tools/personal', 'POST', body), request('/mobile/tools/personal', 'POST', body)]);
    expect(a.status).toBe(200); expect(b.status).toBe(200); expect(a.data.saved).toEqual(b.data.saved);
    expect(await Note.countDocuments({ _id: a.data.saved.recordId })).toBe(1);
    const changed = await request('/mobile/tools/personal', 'POST', { ...body, data: { ...initial, content: '<p>Yanıt kaybından sonraki yeni metin.</p>' } });
    expect(changed.status).toBe(409); expect(changed.data.current).toEqual(a.data.saved);
  });
  it('syncs exercise text privately without creating a notebook entry', async () => {
    const path = '/mobile/tools/exercise';
    const body = { category: 'atelier-bakis-acisi', draftId: randomUUID(), data: { title: 'Egzersiz', content: 'İlk satır\n\nİkinci <satır>.' } };
    const result = await request(path, 'POST', body);
    expect(result.status).toBe(200);
    const { saved } = result.data;
    expect(saved.data).toEqual(body.data);
    expect((await request(path, 'POST', body)).data.saved).toEqual(saved);
    expect((await request(`${path}/${saved.recordId}?category=${body.category}`, 'GET', undefined, otherToken)).status).toBe(404);
    const next = { ...body, recordId: saved.recordId, expectedVersion: saved.version, data: { ...body.data, content: 'Yeni sürüm.' } };
    expect((await request(path, 'POST', next)).status).toBe(200);
    const stale = await request(path, 'POST', { ...next, data: body.data });
    expect(stale.status).toBe(409);
    expect(stale.data.current.data.content).toBe('Yeni sürüm.');
    expect(await Note.exists({ _id: saved.recordId })).toBeNull();
  });
  it('shares attempt metadata between native and cookie sessions with isolated, revisioned archives', async () => {
    const path = '/mobile/tools/exercise';
    const category = 'atelier-room';
    const brief = { title: 'Üç ayrıntıyla bir oda', prompt: 'Bir odayı anlat.', constraints: 'Üç ayrıntı kullan.' };
    const body = { category, draftId: randomUUID(), data: { title: brief.title, content: '<p>Mobilde <b>iki</b> satır.</p>' },
      exercise: { richText: true, timer: { phase: 'paused', remainingMs: 240000 }, duration: 5, brief } };
    const created = await request(path, 'POST', body);
    expect(created.status).toBe(200);
    const first = created.data.saved;
    const query = `?category=${category}`;
    expect((await request(`${path}/${first.recordId}${query}`, 'GET', undefined, webCookie)).data.saved).toEqual(first);
    const initialArchive = await request(path, 'GET', undefined, webCookie);
    expect(initialArchive.data.items).toContainEqual(expect.objectContaining({ recordId: first.recordId, words: 3, category }));
    expect((await request(path, 'GET', undefined, otherToken)).data.items).toEqual([]);
    const finished = { ...body, recordId: first.recordId, expectedVersion: first.version,
      exercise: { ...body.exercise, timer: { phase: 'finished' }, completedAt: Date.now(), elapsedMs: 60000 },
      data: { ...body.data, content: '<p>Web’de <strong>bitirdim.</strong></p>' } };
    const saved = await request(path, 'POST', finished, webCookie);
    expect(saved.status).toBe(200);
    expect((await request(path, 'POST', finished, webCookie)).data.saved).toEqual(saved.data.saved);
    const rejected = await request(path, 'POST', { ...finished, exercise: body.exercise });
    expect(rejected.status).toBe(409);
    expect(rejected.data.current.exercise).toEqual(finished.exercise);
    expect((await request(path)).data.items).toContainEqual(expect.objectContaining({
      recordId: first.recordId, words: 2, completedAt: finished.exercise.completedAt, elapsedMs: 60000,
    }));
    const repeat = await request(path, 'POST', { ...body, draftId: randomUUID() }, webCookie);
    expect(repeat.status).toBe(200);
    expect(repeat.data.saved.recordId).not.toBe(first.recordId);
    expect((await request(path, 'POST', { ...body, ownerId: 'another-account' }, webCookie)).status).toBe(403);
  });
  it('guards web edits against a newer mobile note and keeps its linked work on retry', async () => {
    const { data: { item: openedOnWeb } } = await request('/notes', 'POST', {
      title: 'Egzersiz', content: 'İlk metin', workId,
    }, webCookie);
    const recordId = openedOnWeb._id;
    const webPath = `/notes/${recordId}`;
    const mobilePath = `/mobile/tools/personal/${recordId}`;
    const { data: { saved: openedOnMobile } } = await request(mobilePath);
    const mobileEdit = '<p>Mobilde yeni metin.<br><br><strong>Çığ ve öykü.</strong></p>';
    const mobileSave = await request('/mobile/tools/personal', 'POST', {
      draftId: randomUUID(), recordId, expectedVersion: openedOnMobile.version,
      data: { ...openedOnMobile.data, content: mobileEdit },
    });
    expect(mobileSave.status).toBe(200);
    const webChange = { title: 'Web başlığı', expectedRevision: openedOnWeb.revision };
    const rejected = await request(webPath, 'PATCH', webChange, webCookie);
    expect(rejected.status).toBe(409);
    expect(rejected.data.current).toMatchObject({ title: 'Egzersiz', workId, content: 'Mobilde yeni metin.\n\nÇığ ve öykü.' });
    expect(rejected.data.current.revision).toBeGreaterThan(openedOnWeb.revision);
    const denied = await request(webPath, 'PATCH', webChange, otherToken);
    expect(denied.status).toBe(404);
    expect(denied.data.current).toBeUndefined();
    const confirmed = { ...webChange, expectedRevision: rejected.data.current.revision };
    const webSave = await request(webPath, 'PATCH', confirmed, webCookie);
    expect(webSave.status).toBe(200);
    const retried = await request(webPath, 'PATCH', confirmed, webCookie);
    expect(retried.status).toBe(200);
    expect(retried.data.item.revision).toBe(webSave.data.item.revision);
    expect((await request(mobilePath)).data.saved.data).toEqual({ title: 'Web başlığı', content: mobileSave.data.saved.data.content });
    expect(webSave.data.item.workId).toBe(workId);
    expect((await request(webPath, 'DELETE')).status).toBe(200);
    expect((await request('/notes', 'GET', undefined, webCookie)).data.items.some(item => item._id === recordId)).toBe(false);
  });
  it.each(['personal', 'notes', 'world'])('does not bring a deleted %s record back after a lost create receipt', async kind => {
    const body = mutation(kind);
    const path = `/mobile/tools/${kind}`;
    const created = await request(path, 'POST', body);
    expect(created.status).toBe(200);
    const { recordId, version } = created.data.saved;
    const query = new URLSearchParams(options(kind));
    const webPath = kind === 'personal' ? `/notes/${recordId}` : kind === 'notes'
      ? `/works/${workId}/notes/${recordId}` : `/world/${workId}/entries/${recordId}?category=locations`;
    expect((await request(webPath, 'DELETE', undefined, webCookie)).status).toBe(200);
    expect((await request(`${path}/${recordId}?${query}`)).status).toBe(404);
    expect((await request(path, 'POST', { ...body, recordId, expectedVersion: version })).status).toBe(404);
    expect((await request(path, 'POST', body)).status).toBe(410);
    expect((await request(`${path}/${recordId}?${query}`)).status).toBe(404);
  });
  it('allows only one of two simultaneous writes using the same version', async () => {
    const body = mutation('personal'); const { data: { saved } } = await request('/mobile/tools/personal', 'POST', body);
    const results = await Promise.all(['Bir', 'İki'].map(title => request('/mobile/tools/personal', 'POST', { ...body, recordId: saved.recordId, expectedVersion: saved.version, data: { ...initial, title } })));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const winner = results.find(result => result.status === 200).data.saved;
    expect((await request(`/mobile/tools/personal/${saved.recordId}`)).data.saved).toEqual(winner);
  });
  it('enforces record ownership and never returns another account’s text', async () => {
    const body = mutation('personal'); const { data: { saved } } = await request('/mobile/tools/personal', 'POST', body);
    const denied = await request(`/mobile/tools/personal/${saved.recordId}`, 'GET', undefined, otherToken);
    expect(denied.status).toBe(404); expect(denied.data.saved).toBeUndefined();
    expect((await request('/mobile/tools/scenes', 'POST', mutation('scenes'), otherToken)).status).toBe(403);
    expect((await request('/mobile/tools/personal', 'POST', body, '')).status).toBe(401);
  });
  it('requires an explicit version and keeps note formatting while removing executable markup', async () => {
    const body = { ...mutation('personal'), data: { ...initial, content: initial.content + '<script>alert(1)</script><img src=x onerror=alert(1)>' } };
    const { data: { saved } } = await request('/mobile/tools/personal', 'POST', body);
    expect(saved.data.content).toBe(initial.content);
    expect((await request('/mobile/tools/personal', 'POST', { ...body, recordId: saved.recordId })).status).toBe(400);
  });
  it('shares web work-note formatting with mobile and keeps the plain field in sync', async () => {
    const endpoint = `/works/${workId}/notes`;
    const created = await request(endpoint, 'POST', {});
    expect(created.status).toBe(201);
    expect(created.data.item.body).toBe('');
    const recordId = created.data.item._id;
    const html = '<h2>Bölüm</h2>İlk satır<div><br /></div><div><b>İkinci satır</b></div><ul><li>Fikir</li></ul>';
    const update = await request(`${endpoint}/${recordId}`, 'PUT', { title: 'Eser notu', richBody: html + '<img src=x>' });
    expect(update.status).toBe(200);
    expect(update.data.item.body).toBe('Bölüm\nİlk satır\n\nİkinci satır\nFikir');
    expect(update.data.item.mobileRichBody).toEqual({ html, plain: update.data.item.body });
    expect((await request(`${endpoint}/${recordId}`, 'PUT', { title: 'Yeni başlık' })).status).toBe(200);
    const { data: { saved } } = await request(`/mobile/tools/notes/${recordId}?workId=${workId}`);
    expect(saved.data).toEqual({ title: 'Yeni başlık', body: html });
    const mobileUpdate = await request('/mobile/tools/notes', 'POST', {
      workId, recordId, draftId: randomUUID(), expectedVersion: saved.version, data: { ...saved.data, title: 'Mobil başlık' },
    });
    expect(mobileUpdate.status).toBe(200);
    const webNote = (await request(endpoint)).data.items.find(item => item._id === recordId);
    expect(webNote.body).toBe(update.data.item.body);
    expect(webNote.mobileRichBody).toEqual(update.data.item.mobileRichBody);
    const cleared = await request(`${endpoint}/${recordId}`, 'PUT', { richBody: '' });
    expect(cleared.data.item.mobileRichBody).toEqual({ html: '', plain: '' });
    expect(cleared.data.item.body).toBe('');
  });
  it.each(['scenes', 'world'])('isolates %s records and atomically rejects two competing writes to the same nested item', async kind => {
    const body = mutation(kind); const { data: { saved } } = await request(`/mobile/tools/${kind}`, 'POST', body);
    expect((await request(`/mobile/tools/${kind}`, 'POST', mutation(kind))).status).toBe(200);
    const independent = await request(`/mobile/tools/${kind}`, 'POST', { ...body, recordId: saved.recordId, expectedVersion: saved.version, data: { ...initial, title: 'İlk değişiklik', name: 'İlk değişiklik' } });
    expect(independent.status).toBe(200);
    const results = await Promise.all(['Bir', 'İki'].map(value => request(`/mobile/tools/${kind}`, 'POST', { ...body, recordId: saved.recordId, expectedVersion: independent.data.saved.version, data: { ...initial, title: value, name: value } })));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  });
  it.each(['locations', 'timeline', 'rules', 'notes'])('shares world %s between the mobile editor and the web list', async category => {
    const scope = { workId, category };
    const path = `/world/${workId}`;
    const draftId = randomUUID();
    const created = await request('/mobile/tools/world', 'POST', {
      ...scope, draftId, data: { name: 'Gölgeli şehir', description: 'İlk satır\nİkinci satır', notes: 'Öykü notu' },
    });
    expect(created.status).toBe(200);
    const { recordId } = created.data.saved;
    const editor = `/mobile/tools/world/${recordId}?${new URLSearchParams(scope)}`;
    const worldState = (await request(path)).data.world;
    expect(worldState[category]).toContainEqual(expect.objectContaining({ _id: recordId, description: 'İlk satır\nİkinci satır' }));
    for (const other of ['locations', 'timeline', 'rules', 'notes'].filter(value => value !== category)) {
      expect(worldState[other]).not.toContainEqual(expect.objectContaining({ _id: recordId }));
    }
    const webEdit = await request(`${path}/entries/${recordId}`, 'PATCH', { category, notes: 'Web düzenlemesi · ığüşöç' });
    expect(webEdit.status).toBe(200);
    const mobileRead = await request(editor);
    expect(mobileRead.data.saved.data.notes).toBe('Web düzenlemesi · ığüşöç');
    const mobileEdit = await request('/mobile/tools/world', 'POST', {
      ...scope, draftId, recordId, expectedVersion: mobileRead.data.saved.version,
      data: { ...mobileRead.data.saved.data, name: 'Yeni ad · Şehir' },
    });
    expect(mobileEdit.status).toBe(200);
    expect((await request(path)).data.world[category]).toContainEqual(expect.objectContaining({ _id: recordId, name: 'Yeni ad · Şehir' }));
    expect((await request(`${path}/entries/${recordId}`, 'DELETE')).status).toBe(200);
    expect((await request(editor)).status).toBe(404);
    expect((await request(path)).data.world[category]).not.toContainEqual(expect.objectContaining({ _id: recordId }));
  });
  it.each(['personal', 'notes'])('preserves legacy %s newlines and literal markup while keeping the web field plain', async kind => {
    const original = 'İlk satır\n\nİkinci <bir> & üçüncü satır\n';
    const endpoint = kind === 'personal' ? '/notes' : `/works/${workId}/notes`; const field = kind === 'personal' ? 'content' : 'body';
    const created = await request(endpoint, 'POST', { title: 'Düz metin', [field]: original });
    const recordId = created.data.item._id;
    const { data: { saved } } = await request(`/mobile/tools/${kind}/${recordId}?${new URLSearchParams(options(kind))}`);
    expect(saved.data[field]).toContain('&lt;bir&gt;'); expect(saved.data[field]).toContain('<br>');
    const updated = await request(`/mobile/tools/${kind}`, 'POST', { ...options(kind), draftId: randomUUID(), recordId, expectedVersion: saved.version, data: { ...saved.data, title: 'Mobilde değişen başlık' } });
    expect(updated.status).toBe(200);
    const legacy = (await request(endpoint)).data.items.find(item => item._id === recordId);
    expect(legacy[field]).toBe(original);
    const webChange = kind === 'personal' ? { content: 'Web yeni\nsatır' } : { body: 'Web yeni\nsatır' };
    await request(`${endpoint}/${recordId}`, kind === 'personal' ? 'PATCH' : 'PUT', webChange);
    const afterWeb = await request(`/mobile/tools/${kind}/${recordId}?${new URLSearchParams(options(kind))}`);
    expect(afterWeb.data.saved.data[field]).toBe('<p>Web yeni<br>satır</p>');
  });
});
