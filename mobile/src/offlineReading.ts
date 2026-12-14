import AsyncStorage from '@react-native-async-storage/async-storage';
import type { BookmarkColor } from '../../shared/bookmarkColors.js';
import { activeAccountId, api } from './api';
import { accountWasErased, listPrivateKeys, readPrivate, removePrivate, writePrivate } from './privateVault';
import type { Work } from './types';
import type { ReaderBlock, ReaderLocation } from './readerModel';

export type ChapterReaderData = { _id: string; title: string; order?: number; blocks: ReaderBlock[]; contentVersion: string;
  media?: { type: string; url: string; caption?: string }[] };
export type ChapterIndex = Pick<ChapterReaderData, '_id' | 'title' | 'order'>;
export type DownloadMeta = { work: Work; chapter: Omit<ChapterReaderData, 'blocks' | 'media'>; file: string; savedAt: number; bytes?: number };
export type ReaderBookmark = { id: string; title?: string; chapterTitle?: string; workTitle?: string; coverImage?: string; order?: number;
  color?: BookmarkColor; note?: string; createdAt?: number; location: ReaderLocation; paragraphId?: string; version: string };
export type WorkBookmark = ReaderBookmark & { chapterId: string; workId: string };
type BookmarkRecord = WorkBookmark & { changedAt: number; pending?: boolean; deleted?: boolean };
const prefix = (account: string) => `downloaded-reading.v1:${encodeURIComponent(account)}:`;
const key = (account: string, work: string, chapter: string) => `${prefix(account)}${encodeURIComponent(work)}:${encodeURIComponent(chapter)}:`;
const operations = new Map<string, Promise<unknown>>();
const filePattern = /^\d+-[a-z0-9]+\.json$/;

export async function downloadDirectory() {
  const fs = await import('expo-file-system/legacy');
  if (!fs.documentDirectory) throw new Error('İndirme klasörü açılamadı.');
  return { fs, directory: `${fs.documentDirectory}acb-reading/` };
}

export function serializeReadingOperation<T>(id: string, run: () => Promise<T>): Promise<T> {
  const next = (operations.get(id) || Promise.resolve()).catch(() => {}).then(run);
  operations.set(id, next);
  return next.finally(() => { if (operations.get(id) === next) operations.delete(id); });
}

function metadata(raw: string | null): DownloadMeta | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as DownloadMeta;
    return value.work?._id && value.chapter?._id && filePattern.test(value.file) ? value : null;
  } catch { return null; }
}

export const canDownload = (work: Work) => work.status === 'published' && !work.contentWarning;

export async function listDownloads(account: string) {
  const keys = (await AsyncStorage.getAllKeys()).filter(id => id.startsWith(prefix(account)) && id.endsWith(':meta'));
  const entries = keys.length ? await AsyncStorage.multiGet(keys) : [];
  return entries.flatMap(([, value]) => { const item = metadata(value); return item ? [item] : []; }).sort((a, b) => b.savedAt - a.savedAt);
}

export function saveDownload(account: string, work: Work, chapter: ChapterReaderData) {
  const id = key(account, work._id, chapter._id);
  return serializeReadingOperation(id, async () => {
    if (activeAccountId() !== account || !canDownload(work)) throw new Error('Bu bölüm indirilemiyor.');
    const previous = metadata(await AsyncStorage.getItem(`${id}meta`));
    const { _id, title, order, contentVersion } = chapter;
    const { _id: workId, title: workTitle, author, coverImage, chapterCount, isAnonymous, isOwner, status } = work;
    const savedAt = Date.now();
    const file = `${savedAt}-${Math.random().toString(36).slice(2)}.json`;
    const { fs, directory } = await downloadDirectory();
    const body = JSON.stringify(chapter.blocks);
    if (typeof fs.getFreeDiskStorageAsync === 'function' && await fs.getFreeDiskStorageAsync() < body.length * 3 + 1024 * 1024)
      throw new Error('Cihazda bu bölümü indirmek için yeterli alan yok.');
    const meta: DownloadMeta = { work: { _id: workId, title: workTitle, author, coverImage, chapterCount, isAnonymous, isOwner, status },
      chapter: { _id, title, order, contentVersion }, file, savedAt, bytes: body.length * 2 };
    await fs.makeDirectoryAsync(directory, { intermediates: true });
    try {
      // Keep chapter text on disk outside the SQLite quota used by writing drafts.
      await fs.writeAsStringAsync(directory + file, body);
      if (activeAccountId() !== account) throw new Error('İndirme için yeniden giriş yap.');
      await AsyncStorage.setItem(`${id}meta`, JSON.stringify(meta));
    } catch (error) {
      await fs.deleteAsync(directory + file, { idempotent: true }).catch(() => {});
      throw error;
    }
    if (previous) await fs.deleteAsync(directory + previous.file, { idempotent: true }).catch(() => {});
  });
}

export function deleteDownload(account: string, work: string, chapter: string) {
  const id = key(account, work, chapter);
  return serializeReadingOperation(id, async () => {
    const meta = metadata(await AsyncStorage.getItem(`${id}meta`));
    if (meta) {
      const { fs, directory } = await downloadDirectory();
      await fs.deleteAsync(directory + meta.file, { idempotent: true });
    }
    await AsyncStorage.removeItem(`${id}meta`);
  });
}

export function readDownload(account: string, work: string, chapter: string) {
  const id = key(account, work, chapter);
  return serializeReadingOperation(id, async () => {
    const meta = metadata(await AsyncStorage.getItem(`${id}meta`));
    if (!meta) return null;
    const { fs, directory } = await downloadDirectory();
    if (!(await fs.getInfoAsync(directory + meta.file)).exists) return null;
    const blocks: unknown = JSON.parse(await fs.readAsStringAsync(directory + meta.file));
    if (!Array.isArray(blocks)) return null;
    return { work: meta.work, chapter: { ...meta.chapter, blocks: blocks as ReaderBlock[] } };
  });
}

export function updateDownloadIndex(account: string, work: Work, chapter: ChapterIndex) {
  const id = key(account, work._id, chapter._id);
  return serializeReadingOperation(id, async () => {
    if (accountWasErased(account) || activeAccountId() !== account) return;
    const current = metadata(await AsyncStorage.getItem(`${id}meta`));
    if (current) {
      await AsyncStorage.setItem(`${id}meta`, JSON.stringify({ ...current, work: { ...current.work, title: work.title, chapterCount: work.chapterCount, coverImage: work.coverImage },
        chapter: { ...current.chapter, title: chapter.title, order: chapter.order } }));
    }
  });
}

export async function clearAccountDownloads(account: string) {
  const scope = prefix(account);
  await Promise.allSettled([...operations].filter(([key]) => key.startsWith(scope)).map(([, operation]) => operation));
  const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(scope));
  const entries = await AsyncStorage.multiGet(keys);
  const records = entries.flatMap(([, raw]) => { const meta = metadata(raw); return meta ? [meta] : []; });
  if (records.length) {
    const { fs, directory } = await downloadDirectory();
    for (const record of records) await fs.deleteAsync(directory + record.file, { idempotent: true });
  }
  await AsyncStorage.multiRemove(keys);
}

const legacyBookmarks = (account: string) => `reading-bookmarks.v1:${prefix(account)}`;
const bookmarkAccountKey = (account: string) => `reading-bookmarks.v2:${encodeURIComponent(account)}`;
function bookmarkItems(raw: string | null): ReaderBookmark[] {
  const items: unknown = raw ? JSON.parse(raw) : [];
  return Array.isArray(items) ? items : [];
}
export async function readBookmarks(account: string, work: string, chapter: string): Promise<ReaderBookmark[]> {
  return (await readAllBookmarks(account)).filter(item => item.workId === work && item.chapterId === chapter);
}
export async function readWorkBookmarks(account: string, work: string): Promise<WorkBookmark[]> {
  return (await readAllBookmarks(account)).filter(item => item.workId === work);
}
async function bookmarkRecords(account: string): Promise<BookmarkRecord[]> {
  const raw = await readPrivate(account, bookmarkAccountKey(account));
  if (raw !== null) {
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items)) throw new Error('Ayraç kayıtları okunamadı.');
    return items;
  }
  const start = legacyBookmarks(account);
  const keys = (await listPrivateKeys(account, start)).filter(id => id.endsWith(':'));
  if (!keys.length) return [];
  return (await Promise.all(keys.map(async id => [id, await readPrivate(account, id)] as const))).flatMap(([id, raw]) => {
    try {
      const [work, chapter] = id.slice(start.length, -1).split(':');
      if (!work || !chapter) return [];
      const workId = decodeURIComponent(work), chapterId = decodeURIComponent(chapter);
      return bookmarkItems(raw).map(item => {
        const stamp = Number(item.id.split(':')[0]);
        const createdAt = Number.isSafeInteger(stamp) && stamp > 0 ? stamp : Date.now();
        return { ...item, workId, chapterId, createdAt, changedAt: createdAt, pending: true };
      });
    } catch { return []; }
  });
}

async function saveBookmarkRecords(account: string, records: BookmarkRecord[]) {
  const key = bookmarkAccountKey(account);
  const raw = JSON.stringify(records);
  await writePrivate(account, key, raw);
  const old = await listPrivateKeys(account, legacyBookmarks(account));
  if (old.length && await readPrivate(account, key) === raw) await removePrivate(account, old);
}

export async function readAllBookmarks(account: string): Promise<WorkBookmark[]> {
  if (activeAccountId() !== account || accountWasErased(account)) return [];
  return (await bookmarkRecords(account)).filter(item => !item.deleted);
}

export function changeBookmarks(account: string, work: string, chapter: string, update: (items: ReaderBookmark[]) => ReaderBookmark[]) {
  const key = bookmarkAccountKey(account);
  return serializeReadingOperation(key, async () => {
    if (activeAccountId() !== account) throw new Error('Ayraçları düzenlemek için yeniden giriş yap.');
    const records = await bookmarkRecords(account);
    const scoped = records.filter(item => item.workId === work && item.chapterId === chapter && !item.deleted);
    const items = update(scoped);
    const next = new Map(records.map(item => [item.id, item]));
    const retained = new Set(items.map(item => item.id));
    const now = Date.now();
    for (const old of scoped) if (!retained.has(old.id)) next.set(old.id, { ...old, changedAt: Math.max(now, old.changedAt + 1), pending: true, deleted: true });
    for (const item of items) {
      const old = next.get(item.id);
      if (old === item) continue;
      next.set(item.id, { ...item, workId: work, chapterId: chapter, createdAt: item.createdAt ?? now,
        changedAt: Math.max(now, (old?.changedAt ?? 0) + 1), pending: true, deleted: false });
    }
    await saveBookmarkRecords(account, [...next.values()]);
    return items;
  });
}

const remoteFlights = new Map<string, Promise<void>>();
export async function syncPendingBookmarks(account: string) {
  if ((await bookmarkRecords(account)).some(item => item.pending)) await syncBookmarks(account);
}

export function syncBookmarks(account: string) {
  const running = remoteFlights.get(account);
  if (running) return running;
  const task = sendBookmarks(account).finally(() => remoteFlights.delete(account));
  remoteFlights.set(account, task);
  return task;
}

async function sendBookmarks(account: string) {
  if (activeAccountId() !== account) return;
  const pending = (await bookmarkRecords(account)).filter(item => item.pending);
  const { items } = await api<{ items: BookmarkRecord[] }>('/reading-bookmarks');
  for (let start = 0; start < pending.length && activeAccountId() === account; start += 4) {
    const receipts = await Promise.allSettled(pending.slice(start, start + 4).map(async mark => {
      const { workId, chapterId, location, paragraphId, version, color, note, createdAt, changedAt, deleted } = mark;
      const { item } = await api<{ item: BookmarkRecord }>(`/reading-bookmarks/${encodeURIComponent(mark.id)}`, 'PUT', {
        workId, chapterId, location, paragraphId, version, color, note, createdAt, changedAt, deleted,
      });
      return item;
    }));
    for (const receipt of receipts) if (receipt.status === 'fulfilled' && receipt.value) items.push(receipt.value);
  }
  if (activeAccountId() !== account) return;
  const key = bookmarkAccountKey(account);
  await serializeReadingOperation(key, async () => {
    const merged = new Map((await bookmarkRecords(account)).map(mark => [mark.id, mark]));
    for (const remote of items) {
      const local = merged.get(remote.id);
      if (!local || remote.changedAt >= local.changedAt) merged.set(remote.id, { ...remote, title: local?.title, pending: false });
    }
    await saveBookmarkRecords(account, [...merged.values()]);
  });
}
