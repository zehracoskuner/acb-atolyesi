import { listPrivateKeys, readPrivate, removePrivate, writePrivate } from './privateVault';
import { api, activeAccountId, ApiError } from './api';
import { syncIssue, stopsSync, type SyncReport } from './syncResult';
export interface ReadingPosition { storyId: string; chapterId: string; scrollPosition: number; savedAt: number; synced?: boolean; anchor?: { id: string; fraction: number }; contentVersion?: string }
export type RemoteReadingPosition =
  | { found: false; clearedAt?: number }
  | { found: true; chapterId: string; scrollPosition: number; savedAt?: number; updatedAt: string };
const queue = new Map<string, Promise<void>>();
const storage = new Map<string, Promise<void>>();
let lastStamp = 0;
function onDisk(key: string, write: () => Promise<void>) {
  const next = (storage.get(key) || Promise.resolve()).catch(() => {}).then(write);
  storage.set(key, next); return next.finally(() => { if (storage.get(key) === next) storage.delete(key); });
}
export const readingKey = (userId: string, storyId: string) => `reading:${userId}:${storyId}`;
export async function readPosition(userId: string, storyId: string) {
  if (activeAccountId() !== userId) return null;
  const raw = await readPrivate(userId, readingKey(userId, storyId)); return raw ? JSON.parse(raw) as ReadingPosition : null;
}
export function preferredReadingPosition(storyId: string, local: ReadingPosition | null, remote?: RemoteReadingPosition | null): ReadingPosition | null {
  if (!remote) return local;
  if (!remote.found) {
    return local && !local.synced && (remote.clearedAt === undefined || local.savedAt > remote.clearedAt) ? local : null;
  }
  const savedAt = remote.savedAt ?? Date.parse(remote.updatedAt);
  if (local && !local.synced && local.savedAt > savedAt) return local;
  const samePosition = local?.savedAt === savedAt && local.chapterId === remote.chapterId;
  return { storyId, chapterId: remote.chapterId, scrollPosition: remote.scrollPosition, savedAt, synced: true,
    ...(samePosition && { anchor: local.anchor, contentVersion: local.contentVersion }) };
}
export function discardClearedPosition(userId: string, storyId: string, clearedAt: number) {
  const key = readingKey(userId, storyId);
  return onDisk(key, async () => {
    const current = await readPosition(userId, storyId);
    if (current && current.savedAt <= clearedAt) await removePrivate(userId, [key]);
  });
}
export async function lastReadingPosition(userId: string) {
  const prefix = `reading:${userId}:`;
  const keys = await listPrivateKeys(userId, prefix);
  let newest: ReadingPosition | undefined;
  for (const key of keys) {
    try {
      const raw = await readPrivate(userId, key);
      if (!raw) continue;
      const item = JSON.parse(raw) as ReadingPosition;
      if (item?.storyId && item.chapterId && Number.isFinite(item.savedAt) && (!newest || item.savedAt > newest.savedAt)) newest = item;
    } catch { /* An unreadable record should not block the remaining works. */ }
  }
  return newest;
}
export async function trackReading(userId: string, position: Omit<ReadingPosition, 'savedAt'> & { savedAt?: number }, retry = false, upload = true) {
  if (activeAccountId() !== userId || (retry && !position.savedAt)) return;
  const key = readingKey(userId, position.storyId);
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  const snapshot: ReadingPosition = { ...position, synced: false, savedAt: position.savedAt || lastStamp };
  // Persist immediately, independently of a slow previous network request.
  const persisted = onDisk(key, async () => {
    const current = await readPosition(userId, position.storyId);
    if (!current || current.savedAt <= snapshot.savedAt) await writePrivate(userId, key, JSON.stringify(snapshot));
  });
  if (!upload) return persisted;
  const next = (queue.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
    await persisted;
    if ((await readPosition(userId, position.storyId))?.savedAt !== snapshot.savedAt) return;
    if (activeAccountId() !== userId) return;
    const receipt = await api<{ ok: boolean; stale?: boolean }>('/reading-progress', 'POST', snapshot);
    if (receipt.ok !== true) throw new ApiError(502, 'Okuma konumu doğrulanamadı.');
    await onDisk(key, async () => {
      if ((await readPosition(userId, position.storyId))?.savedAt === snapshot.savedAt) {
        if (receipt.stale) await removePrivate(userId, [key]);
        else await writePrivate(userId, key, JSON.stringify({ ...snapshot, synced: true }));
      }
    });
  });
  queue.set(key, next); try { await next; } finally { if (queue.get(key) === next) queue.delete(key); }
}
export async function syncReading(userId: string): Promise<SyncReport> {
  const report: SyncReport = { issues: [], stopped: false };
  let keys: string[];
  try { keys = await listPrivateKeys(userId, `reading:${userId}:`); }
  catch (error) { report.issues.push(syncIssue('storage', 'reading', 'Okuma kayıtları', error)); return report; }
  for (const key of keys) {
    if (activeAccountId() !== userId) { report.stopped = true; break; }
    if (queue.has(key)) continue;
    const storyId = key.slice(`reading:${userId}:`.length);
    try {
      // Read when this record is reached, rather than retrying a stale batch snapshot.
      const position = await readPosition(userId, storyId);
      if (activeAccountId() !== userId) { report.stopped = true; break; }
      if (position && !position.synced && !queue.has(key)) await trackReading(userId, position, true);
    } catch (error) {
      report.issues.push(syncIssue('reading', storyId, 'Okuma ilerlemesi', error));
      if (await stopsSync(error)) { report.stopped = true; break; }
    }
  }
  return report;
}
