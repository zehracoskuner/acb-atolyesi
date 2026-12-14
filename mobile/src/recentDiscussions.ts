import AsyncStorage from '@react-native-async-storage/async-storage';

export type DiscussionKind = 'work' | 'chapter' | 'log';
const limit = 12;
const key = (userId: string) => `recent.discussions.v1:${userId}`;
const writes = new Map<string, Promise<void>>();
const target = /^(work|chapter|log):[a-f\d]{24}$/i;

async function read(userId: string): Promise<string[]> {
  const saved = await AsyncStorage.getItem(key(userId));
  if (!saved) return [];
  const items: unknown = JSON.parse(saved);
  return Array.isArray(items) ? items.filter(item => typeof item === 'string' && target.test(item)).slice(0, limit) : [];
}

export async function readRecentDiscussions(userId: string) {
  await writes.get(userId)?.catch(() => {});
  return read(userId);
}

export function recordDiscussion(userId: string, kind: DiscussionKind, id: string) {
  const value = `${kind}:${id}`.toLowerCase();
  if (!target.test(value)) return;
  const task = (writes.get(userId) || Promise.resolve()).catch(() => {}).then(async () => {
    const items = await read(userId).catch(() => []);
    if (items[0] !== value) {
      await AsyncStorage.setItem(key(userId), JSON.stringify([value, ...items.filter(item => item !== value)].slice(0, limit)));
    }
  });
  writes.set(userId, task);
  void task.catch(() => {}).finally(() => { if (writes.get(userId) === task) writes.delete(userId); });
}
