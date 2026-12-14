import { expect, it } from 'vitest';
import { threadLogComments } from '../src/discussionThreads';
import type { Comment } from '../src/types';

it('groups journal replies by visible thread without dropping or duplicating comments', () => {
  const items: Comment[] = [
    { _id: 'root', content: 'İlk yorum' },
    { _id: 'child', content: 'Yanıt', parentId: 'root' },
    { _id: 'separate', content: 'Başka yorum' },
    { _id: 'nested', content: 'Yanıta yanıt', parentId: 'child', threadId: 'root' },
    { _id: 'orphan', content: 'Kalan yorum', parentId: 'hidden', threadId: 'hidden' },
  ];
  const grouped = threadLogComments(items);
  expect(grouped.map(item => item._id)).toEqual(['root', 'separate', 'orphan']);
  expect(grouped[0]?.replies?.map(item => item._id)).toEqual(['child', 'nested']);
  expect(items[0]?.replies).toBeUndefined();
});
