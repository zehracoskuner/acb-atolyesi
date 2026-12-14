import type { Comment } from './types';

export function threadLogComments(items: readonly Comment[]): Comment[] {
  const roots = new Map(items.filter(item => !item.parentId).map(item => [item._id, { ...item, replies: [] as Comment[] }]));
  return items.flatMap(item => {
    const root = item.parentId ? roots.get(item.threadId || item.parentId) : undefined;
    if (root) { root.replies.push(item); return []; }
    return [roots.get(item._id) ?? item];
  });
}
