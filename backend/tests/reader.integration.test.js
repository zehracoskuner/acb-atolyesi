import express from 'express';
import mongoose from 'mongoose';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DomUtils, parseDocument } from 'htmlparser2';
import User from '../models/User.js';
import Work from '../models/Work.js';
import Chapter from '../models/Chapter.js';
import InlineComment from '../models/InlineComment.js';
import Comment from '../models/Comment.js';
import Quote from '../models/Quote.js';
import ReadingBookmark from '../models/ReadingBookmark.js';
import Notification from '../models/Notification.js';
import ReadingProgress from '../models/ReadingProgress.js';
import AuthSession from '../models/AuthSession.js';
import ReadingList from '../models/ReadingList.js';
import Library from '../models/Library.js';
import { createNativeSession } from '../services/authSession.js';
import { newTermsAcceptance } from '../config/terms.js';
import publicRouter from '../routes/public.js';
import inlineRouter from '../routes/inlineComments.js';
import commentRouter from '../routes/comments.js';
import quoteRouter from '../routes/quotes.js';
import progressRouter from '../routes/readingProgress.js';
import userRouter from '../routes/user.js';
import worksRouter from '../routes/works.js';
import chapterRouter from '../routes/chapter.js';
import readingListsRouter from '../routes/readingLists.js';
import libraryRouter from '../routes/library.js';
import bookmarksRouter from '../routes/readingBookmarks.js';
vi.mock('../services/emailService.js', () => ({ sendMail: vi.fn(), sendStaffMail: vi.fn(), SITE_URL: 'https://example.test' }));
const uri = process.env.CHAPTER_TEST_MONGO_URI;
describe.skipIf(!uri)('mobile reader HTTP contracts', () => {
  let server, base, owner, token, work, first, second;
  const database = `reader_${randomUUID().replaceAll('-', '')}`;
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri)) throw new Error('Loopback test database only');
    vi.stubEnv('JWT_SECRET', randomBytes(48).toString('hex')); vi.stubEnv('READER_PREVIEW_CHARACTERS', '120');
    await mongoose.connect(uri, { dbName: database });
    await Promise.all([User, Work, Chapter, Comment, InlineComment, Quote, ReadingProgress, AuthSession, ReadingBookmark, Notification].map(m => m.init()));
    const app = express(); app.use(express.json());
    app.use('/public', publicRouter); app.use('/inline-comments', inlineRouter); app.use('/comments', commentRouter); app.use('/quotes', quoteRouter); app.use('/reading-progress', progressRouter);
    app.use('/user', userRouter); app.use('/works', worksRouter); app.use('/reading-lists', readingListsRouter); app.use('/library', libraryRouter);
    app.use('/chapters', chapterRouter);
    app.use('/reading-bookmarks', bookmarksRouter);
    server = app.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); if (mongoose.connection.name === database) await mongoose.connection.dropDatabase(); await mongoose.disconnect(); vi.unstubAllEnvs(); });
  beforeEach(async () => {
    owner = await User.create({ email: `${randomUUID()}@reader.test`, kullaniciAdi: randomUUID(), birthYear: 1990, ...newTermsAcceptance() });
    token = await createNativeSession(owner);
    work = await Work.create({ user: owner._id, title: 'Eser adı', status: 'published' });
    first = await Chapter.create({ work: work._id, title: 'Yayındaki ilk başlık', content: `<p>${'İlk pasaj. '.repeat(30)}</p><p>PREVIEW_BOUNDARY_SECRET</p>`, order: 1, status: 'published', draftContent: { title: 'DRAFT_TITLE_SECRET', content: 'DRAFT_TEXT_SECRET' } });
    second = await Chapter.create({ work: work._id, title: 'İkinci bölüm', content: '<p>SECOND_CHAPTER_SECRET</p>', order: 2, status: 'published' });
    await Work.updateOne({ _id: work._id }, { publishedChapterIds: [second._id, first._id] });
  });
  async function request(path, { guest = false, method = 'GET', body, bearer = token } = {}) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(!guest ? { Authorization: `Bearer ${bearer}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  const read = () => request(`/public/works/${work._id}/chapters/${first._id}`);
  it('uses the same order across owner and reader endpoints after deletion, append and reorder', async () => {
    const rows = await Chapter.insertMany(Array.from({ length: 23 }, (_, index) => {
      const order = index + 3;
      return { work: work._id, order, title: order === 10 ? 'Özel başlık' : `Bölüm ${order}`,
        status: order === 11 ? 'draft' : 'published' };
    }));
    const ten = rows.find(row => row.order === 10);
    await Chapter.collection.updateOne({ _id: ten._id }, { $set: { order: '10' } });
    await Work.updateOne({ _id: work._id }, { $push: { publishedChapterIds: { $each: rows.map(row => row._id).reverse() } } });
    const removed = rows.find(row => row.order === 6);
    expect((await request(`/chapters/${removed._id}`, { method: 'DELETE' })).status).toBe(200);
    const added = await request('/chapters', { method: 'POST', body: { workId: String(work._id) } });
    expect(added.body.item).toMatchObject({ order: 26, title: 'Yeni bölüm', status: 'draft' });
    const narrative = Array.from({ length: 26 }, (_, index) => index + 1).filter(order => order !== 6);
    async function orders() {
      const [web, mobile, reader] = await Promise.all([request(`/chapters?workId=${work._id}`),
        request(`/works/${work._id}/chapters`), request(`/public/works/${work._id}/chapters`)]);
      expect(web.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ _id: String(ten._id), title: 'Özel başlık' })]));
      expect(web.body.items.map(item => item._id)).toEqual(mobile.body.items.map(item => item._id));
      expect(reader.body.items.map(item => item._id)).toEqual(web.body.items.filter(item => item.status === 'published').map(item => item._id));
      return web.body.items.map(item => item.order);
    }
    expect(await orders()).toEqual(narrative);
    expect((await request(`/chapters/${ten._id}`, { method: 'PUT', body: { order: 6 } })).status).toBe(200);
    expect(await orders()).toEqual(narrative.filter(order => order !== 10).concat(6).sort((a, b) => a - b));
  });
  it('uses narrative order and sends only the configured first-chapter excerpt to guests', async () => {
    const result = await request(`/public/works/${work._id}/preview?chapterId=${second._id}`, { guest: true });
    expect(result.status).toBe(200); expect(result.body.item._id).toBe(String(first._id));
    expect(Array.from(DomUtils.textContent(parseDocument(result.body.item.content)))).toHaveLength(120);
    expect(JSON.stringify(result.body)).not.toMatch(/PREVIEW_BOUNDARY_SECRET|SECOND_CHAPTER_SECRET|DRAFT_/);
    const list = await request(`/public/works/${work._id}/chapters?reader=1`, { guest: true }); expect(list.body.items.map(c => c._id)).toEqual([String(first._id)]);
    const members = await request(`/public/works/${work._id}/chapters`); expect(members.body.items.map(c => c._id)).toEqual([String(first._id), String(second._id)]);
    expect((await request(`/public/works/${work._id}/chapters/${first._id}`, { guest: true })).status).toBe(401);
    await Comment.create({ author: owner._id, work: work._id, chapter: second._id, content: 'SECOND_CHAPTER_SECRET quoted by a reader', status: 'published' });
    await InlineComment.create({ author: owner._id, workId: work._id, chapterId: first._id, paragraphIndex: 1, paragraphText: 'PREVIEW_BOUNDARY_SECRET', content: 'PREVIEW_BOUNDARY_SECRET in comment', status: 'published' });
    for (const path of [`/comments/chapter/${second._id}`, `/inline-comments?chapterId=${first._id}`, `/inline-comments?chapterId=${second._id}`]) {
      const result = await request(path, { guest: true }); expect(result.status).toBe(401); expect(JSON.stringify(result.body)).not.toMatch(/PREVIEW_BOUNDARY_SECRET|SECOND_CHAPTER_SECRET/);
    }
    expect((await request(`/quotes/user/${owner._id}`, { guest: true })).status).toBe(401);
  });
  it('never returns draft title, body or removed chapters via reader APIs', async () => {
    const result = await read(); expect(result.status).toBe(200); expect(result.body.item.title).toBe(first.title); expect(JSON.stringify(result.body)).not.toMatch(/DRAFT_/);
    await Chapter.updateOne({ _id: first._id }, { status: 'draft' }); expect((await read()).status).toBe(404);
    expect((await request(`/public/works/${work._id}/preview`, { guest: true })).body.item._id).toBe(String(second._id));
    await Work.updateOne({ _id: work._id }, { status: 'draft' }); expect((await request(`/public/works/${work._id}/preview`, { guest: true })).status).toBe(404);
  });
  it('advertises the latest owner edit by save time with the actual working title and stored cover', async () => {
    await Promise.all([
      Chapter.updateOne({ _id: first._id }, { savedAt: new Date('2026-11-30T12:00:00Z') }),
      Chapter.updateOne({ _id: second._id }, { savedAt: new Date('2026-11-29T12:00:00Z') }),
      Work.updateOne({ _id: work._id }, { coverImage: 'https://example.test/cover.jpg' }),
    ]);
    const other = await User.create({ email: `${randomUUID()}@reader.test`, kullaniciAdi: randomUUID(), birthYear: 1990, ...newTermsAcceptance() });
    const foreign = await Work.create({ user: other._id, title: 'Other work' });
    await Chapter.create({ work: foreign._id, title: 'FOREIGN_EDIT', savedAt: new Date(), status: 'draft' });
    const result = await request('/works?studio=1');
    expect(result.status).toBe(200);
    expect(result.body.items[0]).toMatchObject({ _id: String(work._id), coverImage: 'https://example.test/cover.jpg' });
    expect(result.body.latestChapter).toEqual({ workId: String(work._id), chapterId: String(first._id), title: 'DRAFT_TITLE_SECRET', savedAt: '2026-11-30T12:00:00.000Z' });
    expect(JSON.stringify(result.body)).not.toMatch(/DRAFT_TEXT_SECRET|FOREIGN_EDIT/);
  });
  it('recommends only readable next chapters after completion and leaves cleared progress absent', async () => {
    const hidden = await Chapter.create({ work: work._id, title: 'Yayında olmayan bölüm', order: 2, status: 'draft' });
    await Chapter.updateOne({ _id: second._id }, { order: 7 });
    await Work.updateOne({ _id: work._id }, { publishedChapterIds: [second._id, hidden._id, first._id] });
    const save = (chapter, scrollPosition) => request('/reading-progress', { method: 'POST', body: { storyId: String(work._id), chapterId: String(chapter._id), scrollPosition } });
    await save(first, 99.9);
    expect((await request('/reading-progress')).body.items[0].scrollPosition).toBe(99);
    expect((await request('/reading-progress')).body.items[0]).not.toHaveProperty('nextChapter');
    await save(first, 100);
    expect((await request('/reading-progress')).body.items[0].nextChapter).toEqual({ _id: String(second._id), order: 7, title: second.title });
    await save(second, 100);
    expect((await request('/reading-progress')).body.items[0].nextChapter).toBeNull();
    await request(`/reading-progress/${work._id}`, { method: 'DELETE' });
    expect((await request('/reading-progress')).body.items).toEqual([]);
  });
  it('scopes profile works, working chapter revisions, reading lists and the library to their permitted viewers', async () => {
    const other = await User.create({ email: `${randomUUID()}@reader.test`, kullaniciAdi: randomUUID(), birthYear: 1990, ...newTermsAcceptance() });
    const draft = await Work.create({ user: owner._id, title: 'PRIVATE_DRAFT_WORK', status: 'draft' });
    const anonymous = new mongoose.Types.ObjectId();
    await Work.collection.insertOne({ _id: anonymous, user: owner._id, title: 'ANONYMOUS_WORK', status: 'published', isAnonymous: true });
    const privateList = await ReadingList.create({ owner: owner._id, name: 'PRIVATE_LIST', isPrivate: true });
    const publicList = await ReadingList.create({ owner: owner._id, name: 'Herkese açık', isPrivate: false });
    const savedWork = await Work.create({ user: other._id, title: 'SAVED_BOOK', status: 'published' });
    await Library.create({ user: owner._id, work: savedWork._id });
    await User.updateOne({ _id: owner._id }, { followers: [other._id], following: [other._id] });
    expect((await request('/user/profile')).body.stats).toMatchObject({ totalWorks: 3, publishedWorks: 2 });
    expect((await request('/user/works')).body.items.map(entry => entry._id)).toEqual(expect.arrayContaining([String(draft._id), String(anonymous)]));
    expect((await request(`/works/${work._id}/chapters`)).body.items[0].title).toBe('DRAFT_TITLE_SECRET');
    expect((await request(`/reading-lists/${privateList._id}`)).status).toBe(200);
    expect((await request('/library')).body.items.map(entry => entry._id)).toEqual([String(savedWork._id)]);
    expect((await request(`/library/${savedWork._id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await request('/library')).body.items).toEqual([]);
    token = await createNativeSession(other);
    for (const guest of [false, true]) {
      const profile = await request(`/public/profile/${owner._id}`, { guest });
      expect(profile.body.user).toMatchObject({ followerCount: 1, followingCount: 1, workCount: 1 });
      expect(profile.body.user).not.toHaveProperty('email');
      const shelf = await request(`/public/profile/${owner._id}/works`, { guest });
      expect(shelf.body.items.map(entry => entry._id)).toEqual([String(work._id)]);
      expect(JSON.stringify(shelf.body)).not.toMatch(/DRAFT_|ANONYMOUS_WORK/);
      const lists = await request(`/reading-lists/user/${owner._id}`, { guest });
      expect(lists.body.items.map(entry => entry._id)).toEqual([String(publicList._id)]);
      expect((await request(`/reading-lists/${privateList._id}`, { guest })).status).toBe(403);
    }
    for (const type of ['followers', 'following']) {
      const result = await request(`/public/profile/${owner._id}/connections?type=${type}`);
      expect(result.body.items.map(entry => entry._id)).toEqual([String(other._id)]);
    }
    expect((await request(`/works/${draft._id}`)).status).toBe(404);
    expect((await request(`/works/${work._id}/chapters`)).status).toBe(404);
    expect((await request(`/user/works?userId=${owner._id}`)).body.items.map(entry => entry._id)).toEqual([String(savedWork._id)]);
    expect((await request(`/library?userId=${owner._id}`)).body.items).toEqual([]);
    expect((await request(`/reading-lists?userId=${owner._id}`)).body.items).toEqual([]);
    expect((await request('/library', { guest: true })).status).toBe(401);
  });
  it('verifies the paragraph snapshot, paginates comments, and keeps changed and legacy comments detached', async () => {
    const { body: { item } } = await read();
    const payload = { workId: String(work._id), chapterId: String(first._id), paragraphIndex: 0, blockId: item.blocks[0].id, contentVersion: item.contentVersion, content: 'Bu pasaja yorum' };
    expect((await request('/inline-comments', { method: 'POST', body: payload })).status).toBe(201);
    const summary = await request(`/inline-comments?chapterId=${first._id}&summary=1`); expect(summary.body.counts[0]).toBe(1);
    await InlineComment.create({ author: owner._id, workId: work._id, chapterId: first._id, paragraphIndex: 0, content: 'Eski indeks yorumu' });
    let old = await request(`/inline-comments?chapterId=${first._id}&paragraphIndex=-1&page=1`); expect(old.body.items).toHaveLength(1);
    await Chapter.updateOne({ _id: first._id }, { content: '<p>Tamamen yeni metin.</p>' });
    expect((await request('/inline-comments', { method: 'POST', body: payload })).status).toBe(409);
    expect((await request(`/inline-comments?chapterId=${first._id}&summary=1&contentVersion=${item.contentVersion}`)).status).toBe(409);
    old = await request(`/inline-comments?chapterId=${first._id}&paragraphIndex=-1&page=1`); expect(old.body.items).toHaveLength(2); expect(old.body.items.every(c => c.paragraphIndex === -1)).toBe(true);
  });
  it('keeps newer progress, including backwards reading, scoped to user/work and rejects stale retries', async () => {
    const send = (chapter, position, savedAt) => request('/reading-progress', { method: 'POST', body: { storyId: String(work._id), chapterId: String(chapter._id), scrollPosition: position, savedAt } });
    const now = Date.now() - 1000;
    expect((await send(first, 90, now)).status).toBe(200);
    expect((await send(second, 0, now + 100)).status).toBe(200);
    expect((await send(first, 99, now)).body.stale).toBe(true);
    expect((await request(`/reading-progress/${work._id}`)).body).toMatchObject({ chapterId: String(second._id), scrollPosition: 0 });
    await send(first, 12, now + 200); expect((await request(`/reading-progress/${work._id}`)).body.scrollPosition).toBe(12);
    const other = await User.create({ email: `${randomUUID()}@reader.test`, kullaniciAdi: randomUUID(), birthYear: 1990, ...newTermsAcceptance() }); token = await createNativeSession(other);
    expect((await request(`/reading-progress/${work._id}`)).body.found).toBe(false);
  });
  it('keeps cleared progress hidden when a device uploads an older snapshot and accepts new reading', async () => {
    const storyId = String(work._id);
    const path = `/reading-progress/${storyId}`;
    const send = (chapter, savedAt) => request('/reading-progress', {
      method: 'POST', body: { storyId, chapterId: String(chapter._id), scrollPosition: 65, savedAt },
    });
    const old = Date.now() - 10_000;
    expect((await send(first, old)).body).toEqual({ ok: true });
    expect((await request(path, { method: 'DELETE' })).body).toEqual({ ok: true });
    const { body: cleared } = await request(path);
    expect(cleared).toEqual({ found: false, clearedAt: expect.any(Number) });
    expect((await request('/reading-progress')).body.items).toEqual([]);
    const row = await ReadingProgress.findOne({ user: owner._id, story: work._id }).lean();
    expect(row).not.toHaveProperty('chapter');
    expect(row).not.toHaveProperty('chapterTitle');
    expect((await send(second, old + 1_000)).body).toEqual({ ok: true, stale: true });
    expect((await send(second, cleared.clearedAt)).body).toEqual({ ok: true, stale: true });
    expect((await request(path)).body).toEqual(cleared);
    expect((await send(second, Date.now())).body).toEqual({ ok: true });
    expect((await request(path)).body).toMatchObject({ found: true, chapterId: String(second._id), scrollPosition: 65 });
    expect((await send(first, old + 2_000)).body).toEqual({ ok: true, stale: true });
  });
  it('uses server work/author metadata, enforces quote limits and duplicate visibility semantics', async () => {
    expect((await request('/quotes/policy', { guest: true })).body).toEqual({ min: 10, max: 500, visibility: 'public' });
    const { item: published } = (await read()).body;
    const block = published.blocks[0];
    const point = { index: block.index, blockId: block.id, paragraphId: block.paragraphId };
    const text = 'İlk pasaj. İlk pasaj.';
    const body = { workId: String(work._id), chapterId: String(first._id), contentVersion: published.contentVersion, text,
      start: { ...point, offset: 0 }, end: { ...point, offset: text.length }, workTitle: 'FORGED', authorName: 'FORGED' };
    expect((await request('/quotes', { method: 'POST', body: { workId: body.workId, text } })).status).toBe(400);
    expect((await request('/quotes', { method: 'POST', body: { ...body, text: 'Kaynakta olmayan bir alıntı.' } })).status).toBe(422);
    expect((await request('/quotes', { method: 'POST', body: { ...body, chapterId: String(second._id) } })).status).toBe(409);
    expect((await request('/quotes', { method: 'POST', body: { ...body, start: { ...point, index: 1, offset: 0 } } })).status).toBe(422);
    expect((await request('/quotes', { method: 'POST', body: { ...body, text: 'DRAFT_TEXT_SECRET' } })).status).toBe(422);
    const saved = await request('/quotes', { method: 'POST', body }); expect(saved.status).toBe(201); expect(saved.body.item).toMatchObject({ workTitle: work.title, authorName: owner.kullaniciAdi });
    const duplicate = await request('/quotes', { method: 'POST', body });
    expect(duplicate).toMatchObject({ status: 200, body: { existing: true, item: { _id: saved.body.item._id } } });
    const legacy = await Quote.create({ work: work._id, user: owner._id, text: 'Hiç yayımlanmamış eski metin.', workTitle: work.title, authorName: owner.kullaniciAdi });
    expect((await request('/quotes/my')).body.items).toContainEqual(expect.objectContaining({ _id: String(legacy._id), sourceStatus: 'unverified' }));
    await Chapter.updateOne({ _id: first._id }, { $set: { content: '<p>Paragraf sonradan değişti.</p>' } });
    expect((await request('/quotes/my')).body.items).toContainEqual(expect.objectContaining({ _id: saved.body.item._id, text }));
    await Chapter.updateOne({ _id: first._id }, { $set: { status: 'draft' } });
    const withdrawn = (await request('/quotes/my')).body.items.find(item => item._id === saved.body.item._id);
    expect(withdrawn).toMatchObject({ sourceStatus: 'unavailable' }); expect(withdrawn.text).toBeUndefined();
    expect((await request(`/quotes/${saved.body.item._id}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('creates a single notified inline reply, keeps nested replies in the same passage and protects its root', async () => {
    const visitor = await User.create({ email: `${randomUUID()}@reader.test`, kullaniciAdi: randomUUID(), birthYear: 1990, ...newTermsAcceptance() });
    const bearer = await createNativeSession(visitor);
    const { item } = (await read()).body, block = item.blocks[0];
    const data = { workId: String(work._id), chapterId: String(first._id), paragraphIndex: block.index, blockId: block.id,
      paragraphId: block.paragraphId, contentVersion: item.contentVersion };
    const post = (fields, credentials) => request('/inline-comments', { method: 'POST', body: { ...data, ...fields }, bearer: credentials });
    const root = (await post({ content: 'Kök yorum' })).body.item;
    const message = { content: 'Tek yanıt', parentId: root._id, requestId: randomUUID() };
    const replies = await Promise.all([post(message, bearer), post(message, bearer)]);
    expect(replies.map(value => value.status).sort()).toEqual([200, 201]);
    expect(await Notification.countDocuments({ inlineCommentId: replies[0].body.item._id, recipient: owner._id, passageId: block.paragraphId })).toBe(1);
    const nested = await post({ content: 'Yanıta yanıt', parentId: replies[0].body.item._id, requestId: randomUUID() });
    expect(nested.body.item).toMatchObject({ parentId: root._id, replyTo: replies[0].body.item._id });
    const unrelated = item.blocks[1];
    expect((await post({ content: 'Yanlış pasaj', parentId: root._id, paragraphIndex: unrelated.index, paragraphId: unrelated.paragraphId, blockId: unrelated.id }, bearer)).status).toBe(404);
    expect((await request(`/inline-comments/${root._id}`, { method: 'DELETE', bearer })).status).toBe(403);
    expect((await request(`/inline-comments/${root._id}`, { method: 'DELETE' })).body.tombstone).toBe(true);
    const list = await request(`/inline-comments?chapterId=${first._id}&paragraphIndex=${block.index}&page=1`);
    expect(list.body.items[0]).toMatchObject({ isDeleted: true, content: '', replies: [{ content: 'Tek yanıt' }, { content: 'Yanıta yanıt' }] });
  });

  it('lists only downloadable published chapters and keeps private bookmark edits and tombstones account-scoped', async () => {
    const visitor = await User.create({ email: `${randomUUID()}@reader.test`, kullaniciAdi: randomUUID(), birthYear: 1990, ...newTermsAcceptance() });
    const bearer = await createNativeSession(visitor);
    const path = `/public/works/${work._id}/offline-manifest`;
    expect((await request(path, { guest: true })).status).toBe(401);
    const manifest = (await request(path)).body.items;
    expect(manifest.map(chapter => chapter._id)).toEqual([String(first._id), String(second._id)]);
    expect(manifest[0]).not.toHaveProperty('blocks');
    await Chapter.updateOne({ _id: first._id }, { $set: { moderationHold: true } });
    expect((await request(path)).body.items).toEqual(manifest);
    const id = randomUUID(), changedAt = Date.now();
    const mark = { workId: String(work._id), chapterId: String(first._id), location: { scrollPosition: 25 },
      color: 'sage', note: 'Kişisel not', version: manifest[0].contentVersion, changedAt };
    const bookmark = `/reading-bookmarks/${id}`;
    expect((await request(bookmark, { method: 'PUT', body: mark })).body.item.note).toBe('Kişisel not');
    expect((await request('/reading-bookmarks', { bearer })).body.items).toEqual([]);
    expect((await request(bookmark, { bearer, method: 'PUT', body: { ...mark, deleted: true, changedAt: changedAt + 1 } })).body.item.deleted).toBe(true);
    expect((await request('/reading-bookmarks')).body.items[0].deleted).toBe(false);
    await request(bookmark, { method: 'PUT', body: { ...mark, changedAt: changedAt + 3, deleted: true } });
    expect((await request(bookmark, { method: 'PUT', body: mark })).body.item.deleted).toBe(true);
    await Chapter.updateOne({ _id: second._id }, { $set: { status: 'draft' } });
    expect((await request(path)).body.items.map(chapter => chapter._id)).toEqual([String(first._id)]);
    expect((await request(`/reading-bookmarks/${randomUUID()}`, { method: 'PUT', body: { ...mark, chapterId: String(second._id) } })).status).toBe(404);
  });
});
