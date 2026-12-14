import { listPrivateKeys, readPrivate, writePrivate } from './privateVault';
import type { Draft, DraftStorage } from './draftEngine';
import { draftKey } from './draftEngine';
export const draftStorage: DraftStorage = {
  async read(key) { const value = await readPrivate(key.split(':')[1]!, key); return value ? JSON.parse(value) as Draft : null; },
  async write(key, draft) { await writePrivate(draft.userId, key, JSON.stringify(draft)); },
};
export async function listDrafts(userId: string): Promise<Draft[]> {
  const keys = (await listPrivateKeys(userId, `draft:${userId}:`)).filter(k => !k.includes(':backup:'));
  return (await Promise.all(keys.map(key => draftStorage.read(key)))).flatMap(draft => {
    return draft?.userId === userId ? [draft] : [];
  });
}

export async function listChapterBackups(userId: string, workId: string, chapterId: string): Promise<Draft[]> {
  const prefix = `${draftKey(userId, chapterId, workId)}:backup:`;
  const keys = (await listPrivateKeys(userId, prefix)).sort().reverse();
  return (await Promise.all(keys.map(key => draftStorage.read(key)))).flatMap(draft => {
    return draft?.userId === userId && draft.workId === workId && draft.chapterId === chapterId && (draft.conflict || draft.backupReason === 'exercise') ? [draft] : [];
  });
}
