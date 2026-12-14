import type { FeedItem } from './types';

export type CommunityEvent = { kind: 'reset' | 'access' | 'change' | 'busy'; id?: string; item?: FeedItem; created?: boolean; deleted?: boolean };
const listeners = new Set<(event: CommunityEvent) => void>();
const logs = new Map<string, FeedItem | null>();
const changedLogs = new Map<string, number>();
const createdLogs = new Map<string, number>();
const pending = new Set<string>();
let revision = 0;
let epoch = 0;
export const communityEpoch = () => epoch;
export const communityRevision = () => revision;
export const subscribeCommunity = (listener: (event: CommunityEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function emit(event: CommunityEvent) { for (const listener of listeners) listener(event); }
export function clearCommunity(kind: 'reset' | 'access' = 'reset') {
  epoch++; revision++; logs.clear(); changedLogs.clear(); createdLogs.clear(); pending.clear(); emit({ kind });
}
export const getLog = (id: string) => logs.get(id);
export const logBusy = (id: string) => pending.has(id);
export function lockLog(id: string) { if (pending.has(id)) return false; pending.add(id); emit({ kind: 'busy', id }); return true; }
export function unlockLog(id: string) { pending.delete(id); emit({ kind: 'busy', id }); }
export function ingestLog(item: FeedItem) {
  const previous = logs.get(item._id);
  const next = { ...previous, ...item, type: 'log' as const };
  delete (next as FeedItem & { isPinned?: boolean }).isPinned;
  if (previous?.author && item.author && previous.author._id === item.author._id) {
    next.author = { ...previous.author, ...item.author };
  }
  logs.set(item._id, next); emit({ kind: 'change', id: item._id, item: next });
  return next;
}

export function forgetLog(id: string) {
  if (logs.get(id) === null) return;
  changedLogs.set(id, ++revision);
  logs.set(id, null);
  emit({ kind: 'change', id, deleted: true });
}

export function reconcileFeedLog(item: FeedItem, since: number) {
  if ((changedLogs.get(item._id) ?? 0) > since) return logs.get(item._id);
  return ingestLog(item);
}

export function logsCreatedSince(since: number) {
  if (since === revision) return [];
  const items: FeedItem[] = [];
  for (const [id, createdAt] of createdLogs) {
    const item = logs.get(id);
    if (item && createdAt > since) items.push(item);
  }
  return items;
}
// Both profile and discovery use these same normalized journals. Chapters never
// enter this map, even when Mongo IDs happen to be identical across collections.
export function receiveCommunity(path: string, method: string, result: any) {
  if (!result || typeof result !== 'object') return;
  if (method === 'GET') {
    const items = Array.isArray(result.items) ? result.items : [];
    if (/^\/feed\/top-logs(?:\?|$)/.test(path) || /^\/logs\/[^/?]+(?:\?|$)/.test(path)) {
      for (const item of items) if (typeof item?._id === 'string' && (!item.type || item.type === 'log')) ingestLog(item);
    } else if (/^\/logs\/[^/?]+\/detail$/.test(path) && typeof result.item?._id === 'string') {
      ingestLog(result.item);
    } else {
      const id = path.match(/^\/logs\/([^/?]+)\/comments(?:\?|$)/)?.[1];
      const previous = id && logs.get(id);
      if (previous && Array.isArray(result.items) && result.hasMore === undefined && !result.pagination && !result.pages) {
        if (previous.commentCount !== items.length) ingestLog({ ...previous, commentCount: items.length });
      }
    }
    return;
  }
  if (/^\/public\/profile\/[^/]+\/(follow|block)$/.test(path)) { clearCommunity('access'); return; }
  if (path === '/logs' && method === 'POST' && typeof result.item?._id === 'string') {
    const id = result.item._id;
    changedLogs.set(id, ++revision);
    createdLogs.set(id, revision);
    const item = ingestLog(result.item);
    emit({ kind: 'change', id, item, created: true });
    return;
  }
  const match = path.match(/^\/logs\/([^/]+)(.*)$/); if (!match) return;
  const id = match[1]!, suffix = match[2] || '', previous = logs.get(id);
  if (!suffix && method === 'DELETE') { forgetLog(id); return; }
  if (!suffix && method === 'PATCH' && typeof result.item?._id === 'string') {
    changedLogs.set(id, ++revision);
    ingestLog(result.item);
  } else if (suffix === '/like' && previous && typeof result.likeCount === 'number' && typeof result.likedByMe === 'boolean') {
    changedLogs.set(id, ++revision);
    ingestLog({ ...previous, likeCount: result.likeCount, likedByMe: result.likedByMe });
  } else if (suffix.startsWith('/comments') && previous && ['POST', 'DELETE'].includes(method)) {
    changedLogs.set(id, ++revision);
    if (typeof previous.commentCount === 'number') ingestLog({ ...previous, commentCount: Math.max(0, previous.commentCount + (method === 'POST' ? 1 : -1)) });
  }
}

export const feedKey = (item: FeedItem) => `${item.type}:${item._id}`;
export function mergeFeed(current: FeedItem[], incoming: FeedItem[]) {
  return [...new Map([...current, ...incoming].map(item => [feedKey(item), item])).values()];
}
export function orderFeed(items: FeedItem[]) {
  return [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b._id.localeCompare(a._id) || a.type.localeCompare(b.type));
}
