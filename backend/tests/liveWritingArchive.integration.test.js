import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import JSZip from 'jszip';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import User from '../models/User.js';
import Note from '../models/Note.js';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import { LiveWritingArchiveAccess as Access, LiveWritingArchiveLease as Lease } from '../models/LiveWritingAdministration.js';
import ensureAuth from '../middlewares/ensureAuth.js';
import requireRole from '../middlewares/requireRole.js';
import adminRoutes from '../routes/adminLiveWritingEvents.js';
import moderatorRoutes from '../routes/moderator.js';
import memberRoutes from '../routes/liveWritingEvents.js';
import { createNativeSession } from '../services/authSession.js';
import { archiveFiles, archiveRows, archiveSnapshot } from '../services/liveWritingArchiveRows.js';
import { archiveAccounts, seedArchive, syntheticText } from './fixtures/liveWritingArchive.mjs';

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const path = '/live-writing-events';
const id = row => String(row._id);
const reason = 'Deneme akışının gerekçesi.';

describe.skipIf(!uri)('live writing archives and event moderation', () => {
  let server, base, admin, mod, conflictMod, conflictAdmin, reader, example, plain;
  const sessions = new Map();
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri)) throw Error('Use an isolated loopback replica set');
    vi.stubEnv('JWT_SECRET', randomUUID().repeat(2));
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
    vi.stubEnv('LIVE_WRITING_RESULT_EXTRAS_ENABLED', 'true');
    await mongoose.connect(uri, { dbName: `live_archive_${randomUUID().replaceAll('-', '')}` });
    [admin, mod, conflictMod, conflictAdmin, reader] = await archiveAccounts();
    example = await seedArchive(admin, 15, { conflictMod, conflictAdmin });
    plain = await seedArchive(admin, 16, { scored: false });
    const app = express();
    app.use(express.json());
    app.use(`/admin${path}`, ensureAuth, adminRoutes);
    app.use('/moderator', ensureAuth, requireRole('moderator', 'admin'), moderatorRoutes);
    app.use(path, memberRoutes);
    app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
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

  const adminPath = (seed, suffix) => `/admin${path}/${id(seed.event)}/${suffix}`;
  const modPath = seed => `/moderator${path}/${id(seed.event)}`;
  async function http(url, user = admin, method = 'GET', body, signal) {
    if (!sessions.has(id(user))) sessions.set(id(user), await createNativeSession(user));
    return fetch(base + url, { method, signal, headers: { Authorization: `Bearer ${sessions.get(id(user))}`,
      ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
  }
  async function json(...args) {
    const res = await http(...args);
    return { status: res.status, body: await res.json() };
  }
  async function zip(seed, query = 'type=full') {
    const response = await http(adminPath(seed, `archive/download?${query}`));
    expect(response.status, response.status === 200 ? '' : await response.text()).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="Birlikte_Yaziyoruz_[\w.-]+\.zip"$/);
    const bytes = Buffer.from(await response.arrayBuffer());
    const file = await JSZip.loadAsync(bytes, { checkCRC32: true });
    return { bytes, file, read: name => file.file(name).async('string') };
  }
  const assign = (seed, user, body) => json(adminPath(seed, `moderators/${id(user)}`), admin, 'PATCH', { reason, ...body });

  it('exports originals, relationships, ties, and hashes without drafting or account secrets', async () => {
    const archive = await zip(example);
    const filenames = Object.values(archiveFiles).map(([name]) => name);
    expect(Object.keys(archive.file.files).sort()).toEqual(['00_Arsiv_Bilgileri.json','01_Etkinlik_Raporu.html',...filenames,'11_Okuma_Rehberi.txt'].sort());
    const meta = JSON.parse(await archive.read('00_Arsiv_Bilgileri.json'));
    expect(meta).toMatchObject({ eventId: id(example.event), resultVersion: 1, schemaVersion: 1, type: 'full', counts: { texts: 15, reviews: 75 } });
    for (const { name, sha256 } of meta.files.slice(1)) expect(createHash('sha256').update(await archive.read(name)).digest('hex')).toBe(sha256);
    const csv = await archive.read('02_Katilimcilar.csv');
    expect(csv).toMatch(/^\uFEFF/);
    expect(csv).toContain("'=DenemeYazarı Şule");
    const originals = JSON.parse(await archive.read('03_Metinler.json'));
    expect(originals[0]).toMatchObject({ text: syntheticText, code: 'Metin 0001', userId: id(example.users[0]) });
    const feedback = JSON.parse(await archive.read('05_Geri_Bildirimler.json'));
    expect(feedback.find(row => row.late)).toMatchObject({ text: 'Geç yorum.', sender: { id: id(example.users[1]) }, recipient: { id: id(example.users[0]) } });
    expect(await archive.read('04_Degerlendirmeler.csv')).toContain('Sentetik gerekçe');
    expect((await archive.read('07_Kupalar_ve_Basarilar.csv')).match(/Kıyıdaki pencere #15 Birincisi/g)).toHaveLength(2);
    const report = await archive.read('01_Etkinlik_Raporu.html');
    expect(report).toContain('(eşit)');
    expect(report).toContain('&lt;img');
    expect(report).not.toMatch(/<script|<img/);
    expect((await Promise.all(filenames.map(archive.read))).join('\n')).not.toMatch(/@example\.test|SADECE_OZEL_TASLAK|SADECE_KURTARMA|requestHash|extraRequestId/);
    await vi.waitFor(async () => expect(await Access.exists({ event: example.event._id, action: 'download', status: 'completed' })).toBeTruthy());
    expect((await json(adminPath(example, 'archive?category=history'))).body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'download', status: 'completed', version: 1 }),
      expect.objectContaining({ action: 'generate', status: 'completed', version: 1 }),
    ]));
  });

  it('exports both feedback fields with their layout and excludes unpublished evaluation drafts', async () => {
    const seed = await seedArchive(admin, 6);
    const [recorded,draft] = seed.reviews;
    const parts = { liked:'  Birinci satır.\nİkinci satır.', improve:'İmgeyi geliştir.  ' };
    const lateParts = { liked:'Geç gözlem.', improve:'Geç öneri.' };
    await Review.updateOne({ _id:recorded._id },{ $set:{ feedbackParts:parts,
      lateFeedback:{ parts:lateParts,recordedAt:recorded.recordedAt } },$unset:{ feedback:1 } });
    await Review.updateOne({ _id:draft._id },{ $set:{ status:'draft',feedbackParts:{ liked:'SADECE_DEGERLENDIRME_TASLAGI' } },
      $unset:{ recordedAt:1,feedback:1 } });
    const file = await zip(seed);
    const raw = await file.read('05_Geri_Bildirimler.json');
    const records = JSON.parse(raw).filter(row => row.reviewId === id(recorded));
    expect(records).toEqual(expect.arrayContaining([
      expect.objectContaining({ late:false,feedbackParts:parts }), expect.objectContaining({ late:true,feedbackParts:lateParts }),
    ]));
    expect(raw).not.toContain('SADECE_DEGERLENDIRME_TASLAGI');
    const adminRecords = await json(adminPath(seed,'reviews?view=assignments&page=1'));
    expect(adminRecords.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ assignment:recorded.assignment,feedbackParts:parts })]));
    expect(JSON.stringify(adminRecords.body)).not.toContain('SADECE_DEGERLENDIRME_TASLAGI');
  });

  it('paginates and scopes text and participant relationships and exports selected records', async () => {
    const details = await json(adminPath(example, `archive?category=detail&submission=${id(example.texts[0])}`));
    expect(details.body).toMatchObject({ text: { text: syntheticText }, items: expect.arrayContaining([
      expect.objectContaining({ reviewerId: id(example.users[1]), exercise_fit: 4 }),
    ]), result: { rank: 1, tied: true } });
    expect((await json(adminPath(example, `archive?category=detail&submission=${id(plain.texts[0])}`))).status).toBe(404);
    const person = await json(adminPath(example, `archive?category=person&participant=${id(example.users[1])}`));
    expect(person.body.items).toHaveLength(5);
    const filtered = await zip(example, 'type=filtered&categories=reviews,feedback&late=yes');
    const meta = JSON.parse(await filtered.read('00_Arsiv_Bilgileri.json'));
    expect(meta).toMatchObject({ type: 'filtered', filters: { late: 'yes' }, counts: { reviews: 1, feedback: 2 } });
    expect(filtered.file.file('03_Metinler.json')).toBeNull();
    const withoutScores = await zip(plain, 'type=filtered&categories=reviews,results');
    expect(await withoutScores.read('04_Degerlendirmeler.csv')).toMatch(/;"";"";"";"";"";/);
    expect((await json(adminPath(plain, 'archive?category=texts'))).body.nextPage).toBe(2);
  });

  it('denies unassigned staff and ordinary accounts, including an existing session after demotion', async () => {
    for (const user of [mod, reader, conflictAdmin]) expect((await http(adminPath(example, 'archive/download?type=full'), user)).status).toBe(403);
    expect((await http(modPath(example), mod)).status).toBe(404);
    expect((await http(adminPath(example, 'archive'), admin)).status).toBe(200);
    await User.updateOne({ _id: admin._id }, { $set: { role: 'user' } });
    try { expect((await http(adminPath(example, 'archive/download?type=full'))).status).toBe(403); }
    finally { await User.updateOne({ _id: admin._id }, { $set: { role: 'admin' } }); }
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'false');
    try { expect((await http(adminPath(example, 'archive'))).status).toBe(404); }
    finally { vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true'); }
  });

  it('rechecks the administrator before the first archive bytes and honors the shared slot', async () => {
    const url = adminPath(example, 'archive/download?type=full');
    const lease = await Lease.create({ _id: 'live-writing-archive', owner: 'other-process-fixture', expiresAt: new Date(Date.now() + 30000) });
    try { expect((await http(url)).status).toBe(429); }
    finally { await lease.deleteOne(); }
    const create = Access.create.bind(Access);
    const revocation = vi.spyOn(Access, 'create').mockImplementation(async record => {
      const value = await create(record);
      if (record.action === 'download') await User.updateOne({ _id: admin._id }, { $set: { role: 'user' } });
      return value;
    });
    try {
      const response = await http(url);
      expect(response.status).toBe(403);
      expect(response.headers.get('content-disposition')).toBeNull();
      expect(await Access.exists({ event: example.event._id, action: 'download', status: 'failed', failure: 'http_403' })).toBeTruthy();
    } finally {
      revocation.mockRestore();
      await User.updateOne({ _id: admin._id }, { $set: { role: 'admin' } });
    }
  });

  it('scopes multiple staff and keeps hiding separate from versioned invalidation', async () => {
    const review = example.reviews[0], url = `${modPath(example)}/cases/${review.assignment}`;
    expect((await assign(example, mod, { action: 'assign' })).status).toBe(200);
    expect((await assign(example, conflictMod, { action: 'assign' })).status).toBe(200);
    expect((await json(adminPath(example, 'moderators'))).body.items).toHaveLength(2);
    expect((await http(modPath(plain), mod)).status).toBe(404);
    const signals = await json(`${modPath(example)}?view=suspicious`, mod);
    expect(signals.body.items).toEqual(expect.arrayContaining([expect.objectContaining({
      code: expect.any(String), signals: expect.arrayContaining([expect.objectContaining({ kind: 'repeated_feedback' })]),
    })]));
    expect(JSON.stringify(signals.body)).not.toMatch(/Şule|Öykü|reviewerId|authorId/);
    expect((await json(url, conflictMod, 'POST', { action: 'claim', reason })).status).toBe(403);
    expect((await json(url, mod, 'POST', { action: 'claim', reason })).body).toMatchObject({ status: 'reviewing' });
    const detail = await json(`${modPath(example)}?assignment=${review.assignment}`, mod);
    expect(detail.body.item).toMatchObject({ feedback: expect.any(String), code: 'Metin 0001' });
    expect(JSON.stringify(detail.body)).not.toMatch(/Şule|Öykü|reviewerId|authorId/);
    expect((await json(url, mod, 'POST', { action: 'hide', reason })).status).toBe(200);
    expect(await Review.findById(review._id).lean()).toMatchObject({ hiddenAt: expect.any(Date), scores: expect.any(Array) });
    expect((await Event.findById(example.event._id)).reviewResultVersion).toBe(1);
    expect((await json(url, mod, 'POST', { action: 'propose', reason })).body).toMatchObject({ status: 'proposed' });
    expect((await json(url, mod, 'POST', { action: 'accept', reason })).status).toBe(400);
    expect((await http(adminPath(example, 'reviews'), mod, 'POST', { action: 'publish', revision: 0 })).status).toBe(403);
    expect((await json(adminPath(example, `moderation-cases/${review.assignment}`), conflictAdmin, 'POST', { action: 'accept', reason })).status).toBe(403);
    expect((await json(adminPath(example, `moderation-cases/${review.assignment}`), admin, 'POST', { action: 'accept', reason })).body)
      .toMatchObject({ status: 'accepted', version: 2 });
    expect((await json(adminPath(example, `moderation-cases/${review.assignment}`), admin, 'POST', { action: 'restore', reason })).status).toBe(200);
    expect((await Review.findById(review._id)).hiddenAt).toBeUndefined();
    expect((await Review.findById(review._id)).invalidatedAt).toBeInstanceOf(Date);
    expect((await Event.findById(example.event._id)).resultsPublication.version).toBe(1);
    expect((await json(adminPath(example, 'archive?category=summary'))).body.summary).toMatchObject({ preliminary: true, version: 2, publishedVersion: 1 });
    expect((await assign(example, mod, { action: 'revoke' })).status).toBe(200);
    expect((await http(modPath(example), mod)).status).toBe(404);
  });

  it('checks optional timer permissions on each request and refuses shared timing changes by participating staff', async () => {
    const writing = await seedArchive(admin, 17, { live: true, conflictMod });
    const change = (actor, action, revision = 0) => json(`${modPath(writing)}/timeline`, actor, 'PATCH', { action, revision, reason });
    await assign(writing, mod, { action: 'assign' });
    expect((await change(mod, 'pause')).status).toBe(403);
    await assign(writing, mod, { action: 'assign', pause: true, resume: true });
    await assign(writing, conflictMod, { action: 'assign', pause: true });
    expect((await change(conflictMod, 'pause')).status).toBe(403);
    expect((await change(mod, 'pause')).body).toMatchObject({ status: 'writing_paused', revision: 1 });
    await assign(writing, mod, { action: 'assign', pause: true });
    expect((await change(mod, 'resume', 1)).status).toBe(403);
  });

  it('keeps one Mongo snapshot during a concurrent result correction and makes editable personal copies idempotent', async () => {
    await archiveSnapshot(id(plain.event), id(admin), {}, async (event, session) => {
      await Event.updateOne({ _id: event._id }, { $set: { reviewResultVersion: 2 } });
      const records = await archiveRows(event, session, {}, id(admin));
      expect(records.summary.version).toBe(1);
      expect(records.files.results.every(row => row.version === 1)).toBe(true);
    });
    const owner = plain.users[0], notePath = `${path}/${id(plain.event)}/archive/note`;
    expect((await json(notePath, reader, 'POST')).status).toBe(404);
    const first = await json(notePath, owner, 'POST');
    expect(first.status).toBe(201);
    await Note.updateOne({ _id: first.body.noteId, user: owner._id }, { $set: { content: 'Düzenlenmiş kopya' } });
    expect(await json(notePath, owner, 'POST')).toMatchObject({ status: 200, body: { noteId: first.body.noteId, created: false } });
    expect((await Text.findById(plain.texts[0]._id)).submission.text).toBe(syntheticText);
  });

  it.each([15,150,500,1000])('measures the synthetic ZIP with %i submissions', async size => {
    await Access.updateMany({ action: 'generate' }, { $set: { at: new Date(0) } });
    const workshop = size === 15 ? example : await seedArchive(admin, size);
    const before = process.memoryUsage().rss, started = performance.now();
    let peak = before;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 15);
    try {
      const archive = await zip(workshop);
      expect(JSON.parse(await archive.read('00_Arsiv_Bilgileri.json')).counts.texts).toBe(size);
      if (process.env.LIVE_WRITING_PRINT_BENCHMARK === 'true') {
        process.stdout.write(JSON.stringify({ archiveBenchmark: size, ms: Math.round(performance.now() - started), bytes: archive.bytes.length,
          peakRssMiB: Math.round(peak / 1048576), deltaRssMiB: Math.round((peak - before) / 1048576) }) + '\n');
      }
    } finally { clearInterval(timer); }
  }, 30_000);

  it('releases the creation slot on aborted requests and records bounded archive failures', async () => {
    await Access.deleteMany({ action: 'generate' });
    const workshop = await seedArchive(admin, 999, { long: true });
    const url = adminPath(workshop, 'archive/download?type=full');
    const ctl = new AbortController();
    const pending = http(url, admin, 'GET', undefined, ctl.signal).catch(error => error);
    await vi.waitFor(async () => expect(await Access.exists({ event: workshop.event._id, action: 'generate', status: 'started' })).toBeTruthy());
    expect((await http(url)).status).toBe(429);
    ctl.abort();
    await expect(pending).resolves.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(async () => expect(await Access.exists({ event: workshop.event._id, action: 'generate', status: 'cancelled' })).toBeTruthy());
    expect((await http(url)).status).toBe(413);
    expect(await Access.exists({ event: workshop.event._id, status: 'failed', failure: 'http_413' })).toBeTruthy();
    expect(await Text.countDocuments({ event: workshop.event._id })).toBe(1000);
    expect((await zip(workshop, 'type=filtered&categories=texts&group=1')).bytes.length).toBeGreaterThan(0);
  }, 45_000);

  it('ends the transfer and removes the shared lease if the receiver disconnects after body bytes', async () => {
    await Text.bulkWrite(plain.texts.map(text => ({ updateOne: { filter: { _id: text._id },
      update: { $set: { 'submission.text': randomBytes(480_000).toString('base64') } } } })));
    const response = await http(adminPath(plain, 'archive/download?type=filtered&categories=texts'));
    expect(response.status).toBe(200);
    const reader = response.body.getReader();
    const first = await reader.read();
    expect(first.value?.length).toBeGreaterThan(0);
    await reader.cancel();
    await vi.waitFor(async () => expect(await Access.exists({ event: plain.event._id, action: 'download', status: 'cancelled' })).toBeTruthy(), 5000);
    await vi.waitFor(async () => expect(await Lease.exists({ _id: 'live-writing-archive' })).toBeNull(), 5000);
  }, 15_000);
});
