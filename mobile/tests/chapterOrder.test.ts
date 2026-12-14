import { describe, expect, it } from 'vitest';
import { chapterNumber, chapterOrderIssues, lastStudioChapter, orderedChapters } from '../src/chapterOrder';

describe('chapter order display', () => {
  it('preserves explicit order zero and gaps through chapter ten', () => {
    const input = [...Array.from({ length: 10 }, (_, order) => ({ _id: String(order), order })), { _id: 'next', order: 11 }].reverse();
    expect(orderedChapters(input).map(chapter => chapter.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11]);
    expect(chapterOrderIssues(input)).toEqual({ gaps: ['10'], duplicates: [], unnumbered: false });
    expect(input[0]?._id).toBe('next');
  });
  it('reports duplicate and unnumbered entries without inventing new numbers', () => {
    const input = [{ _id: 'b', order: 1 }, { _id: 'absent' }, { _id: 'a', order: 1 }, { _id: 'end', order: 30 }];
    expect(orderedChapters(input).map(chapter => chapter._id)).toEqual(['a', 'b', 'end', 'absent']);
    expect(chapterOrderIssues(input)).toEqual({ gaps: ['2–29'], duplicates: [1], unnumbered: true });
    expect(chapterNumber(-1)).toBeUndefined();
  });
});
it('continues the last numbered chapter including drafts and falls back for legacy chapters', () => {
  expect(lastStudioChapter([])).toBeUndefined();
  const only = { _id: 'only', order: 1 };
  expect(lastStudioChapter([only])).toBe(only);
  const chapters = Array.from({ length: 25 }, (_, index) => ({ _id: String(index), order: index + 1,
    status: index === 24 ? 'draft' : 'published' })).reverse();
  expect(lastStudioChapter(orderedChapters([...chapters, { _id: 'legacy' }]))).toBe(chapters[0]);
  expect(lastStudioChapter(orderedChapters([{ _id: 'legacy' }]))?._id).toBe('legacy');
});
