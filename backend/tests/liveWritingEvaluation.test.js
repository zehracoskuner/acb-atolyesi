import { describe, expect, it } from 'vitest';
import { scoringV1 } from '../config/liveWritingEvents.js';
import { distributeLiveWritingReviews, shuffleReviewEntries } from '../services/liveWritingReviewPool.js';
import { calculateReviewResults } from '../services/liveWritingReviewResults.js';
import { cleanReviewFeedback, reviewContent } from '../services/liveWritingReviews.js';
import { reviewPatterns } from '../services/liveWritingReviewAdmin.js';

const counts = [0, 1, 2, 3, 4, 5, 6, 14, 15, 16, 23, 25, 29, 30, 31, 50, 75, 100, 150, 300, 500, 1000];
describe('Dengeli anonim dağıtım', () => {
  it.each(counts)('korunan kurallar, %s teslim ve sekiz karıştırma', count => {
    const texts = Array.from({ length: count }, (_, index) => ({ _id: index, user: index }));
    for (let trial = 0; trial < 8; trial++) {
      const shuffled = shuffleReviewEntries(texts);
      expect(new Set(shuffled.map(row => row.user)).size).toBe(count);
      const edges = distributeLiveWritingReviews(shuffled, 15, 5);
      const byGroup = Map.groupBy(edges, row => row.group);
      const sizes = count === 1 ? [1] : [...byGroup.values()].map(rows => new Set(rows.map(row => row.reviewer)).size);
      expect(sizes).toHaveLength(Math.ceil(count / 15));
      expect(sizes.reduce((total, size) => total + size, 0)).toBe(count);
      if (count) {
        expect(Math.max(...sizes)).toBeLessThanOrEqual(15);
        expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      }
      for (const rows of byGroup.values()) {
        const outgoing = Map.groupBy(rows, row => row.reviewer);
        const incoming = Map.groupBy(rows, row => row.submission);
        expect([...outgoing.keys()].sort()).toEqual([...incoming.keys()].sort());
        const size = outgoing.size;
        const degree = Math.min(5, size - 1);
        const pairs = new Set(rows.map(row => `${row.reviewer}:${row.submission}`));
        expect(pairs.size).toBe(rows.length);
        for (const [user, group] of outgoing) {
          expect(group).toHaveLength(degree);
          expect(incoming.get(user)).toHaveLength(degree);
          expect(group.every(row => row.submission !== user)).toBe(true);
        }
        const mutual = rows.filter(row => pairs.has(`${row.submission}:${row.reviewer}`)).length / 2;
        expect(mutual).toBe(size * Math.max(0, 2 * degree - size + 1) / 2);
      }
    }
  });
});

const ids = scoringV1.criteria.map(row => row.id);
const scores = values => Object.fromEntries(ids.map((id, index) => [id, values[index]]));
const criteria = values => ids.map((criterion, index) => ({ criterion, score: values[index] }));
const review = (submission, reviewer, values, extra = {}) => ({
  _id: `${submission}-${reviewer}`, submission, reviewer, recordedAt: new Date(), scores: values ? criteria(values) : [], ...extra,
});

it('requires all integer criteria only for a scored submission and bounds feedback', () => {
  expect(reviewContent({ scores: scores([1, 2, 3, 5]) }, scoringV1, 500).scores).toEqual(criteria([1, 2, 3, 5]));
  for (const input of [undefined, {}, scores([0, 2, 3, 5]), scores([1, 2, '3', 5]), scores([1, 2, 3.5, 5]),
    scores([1, 2, 3, 6]), { ...scores([1, 2, 3, 4]), other: 5 }, [1, 2, 3, 4]]) {
    expect(() => reviewContent({ scores: input }, scoringV1, 500)).toThrow();
  }
  expect(reviewContent({ scores: { exercise_fit: 1 } }, scoringV1, 500, true).scores).toEqual([criteria([1])[0]]);
  expect(reviewContent({}, null, 500)).toEqual({ scores: [], feedback: '' });
  expect(() => reviewContent({ scores: {} }, null, 500)).toThrow();
  for (const input of ['<script>alert(1)</script>', '&lt;img src=x&gt;', 'https://example.test/profile', '/profil/ornek', 'a'.repeat(501)]) {
    expect(() => cleanReviewFeedback(input, 500)).toThrow();
  }
  expect(cleanReviewFeedback('⭐'.repeat(500), 500)).toHaveLength(500);
});

it('keeps exact ties, original criteria, separate group placements and insufficient scores', () => {
  const texts = ['a', 'b', 'c', 'd', 'e', 'f'].map((name, index) => ({ _id: name, user: name, reviewGroup: index < 5 ? 1 : 2 }));
  const data = [
    ...[[5, 5, 4, 4], [4, 4, 4, 4], [5, 5, 5, 4], [4, 5, 4, 4], [5, 5, 5, 5]].map((values, i) => review('a', i, values)),
    ...[0, 1, 2].map(i => review('b', i, [4, 4, 3, 3])),
    ...[0, 1, 2, 3].map(i => review('c', i, [3, 4, 3, 4])),
    ...[0, 1, 2].map(i => review('d', i, [3, 3, 3, 3])),
    review('e', 0, [5, 5, 5, 5]), review('e', 0, [5, 5, 5, 5]), review('e', 'e', [5, 5, 5, 5]),
    review('e', 1, [5, 5, 5, 5], { invalidatedAt: new Date() }), review('e', 2, [5, 5, 0, 5]),
    ...[0, 1, 2].map(i => review('f', i, [1, 1, 1, 1])),
  ];
  const rows = calculateReviewResults(texts, data, scoringV1, 3);
  expect(rows.map(row => row.rank)).toEqual([1, 2, 2, 4, null, 1]);
  expect(rows[0]).toMatchObject({ averageScore: 18, reviewCount: 5, criterionAverages: criteria([4.6, 4.8, 4.4, 4.2]), achievements: ids });
  expect(rows[4]).toMatchObject({ averageScore: 20, limited: true, reviewCount: 1, achievements: [] });
  const unscored = calculateReviewResults(texts, [review('a', 'b')], null, 3);
  expect(unscored[0]).toMatchObject({ rank: null, reviewCount: 1, averageScore: null, limited: false });
  expect(calculateReviewResults(texts.slice(0, 3), [review('a', 'b', [5, 5, 5, 5]), review('a', 'c', [5, 5, 5, 5])], scoringV1, 3)[0].rank).toBeNull();
  expect(calculateReviewResults(texts.slice(0, 2), [review('a', 'b', [5, 5, 5, 5])], scoringV1, 1)[0])
    .toMatchObject({ rank: null, limited: true, reviewCount: 1, averageScore: 20, achievements: [] });
});

it('flags repeated extreme scores, rapid work, reciprocity and repeated replies without changing rows', () => {
  const texts = ['a', 'b', 'c', 'd'].map(name => ({ _id: name, user: name }));
  const rows = [
    ...['b', 'c', 'd'].map(name => review(name, 'a', [1, 1, 1, 1], { feedback: ' Bir örnek ' })),
    review('a', 'b', [5, 5, 5, 5]), review('a', 'c', [5, 5, 5, 5]),
  ];
  const before = structuredClone(rows);
  expect(reviewPatterns(rows, texts, scoringV1).map(row => row.kind)).toEqual(expect.arrayContaining(['minimum', 'rapid', 'reciprocal', 'repeated_feedback']));
  expect(rows).toEqual(before);
});
