import { expect, it } from 'vitest';
import { balancedContestAssignments, compareContestScore, contestAssignmentChoice, contestCategory,
  contestScoreRows, contestStanding } from '../services/liveWritingContestPolicy.js';
import { scoringV1 } from '../config/liveWritingEvents.js';

function seeded(seed) {
  return upper => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return Math.floor(seed/4294967296*upper);
  };
}

const participants = count => Array.from({ length:count }, (_,i) => ({ _id:`text-${i}`, user:`user-${i}` }));
const stats = counts => ({ min:Math.min(...counts), max:Math.max(...counts), average:counts.reduce((sum,value) => sum+value,0)/counts.length });

for (const count of [3,8,15,30,50,100,200,500,1000,2000]) it(`balances assignments and simulates community coverage for ${count}`, () => {
  const texts = participants(count);
  const random = seeded(count);
  const assigned = balancedContestAssignments(texts,random);
  const target = Math.min(5,count-1);
  const byTarget = Map.groupBy(assigned,row => row.submission);
  const byReviewer = Map.groupBy(assigned,row => row.reviewer);
  expect(assigned).toHaveLength(count*target);
  for (const text of texts) {
    expect(byTarget.get(text._id)).toHaveLength(target);
    const choices = new Set(byReviewer.get(text.user).map(row => row.submission));
    expect(choices.size).toBe(target);
    expect(choices.has(text._id)).toBe(false);
  }
  const owner = new Map(texts.map(row => [row.user,row._id]));
  const pairs = new Set(assigned.map(row => `${owner.get(row.reviewer)}:${row.submission}`));
  const reciprocal = assigned.filter(row => pairs.has(`${row.submission}:${owner.get(row.reviewer)}`)).length;
  if (count > 10) expect(reciprocal).toBe(0);
  const first = stats([...byTarget.values()].map(items => items.length));
  const pool = texts.map(text => ({ id:text._id, valid:byTarget.get(text._id).length, reserved:0 }));
  // New readers take one text at a time. The model accounts for overlapping leases before completion.
  for (let batch = 0; batch < 25; batch++) {
    const reserved = [];
    const lookup = new Map(pool.map(row => [row.id,row]));
    for (let reader = 0; reader < count; reader++) {
      const choice = lookup.get(contestAssignmentChoice(pool,new Set(),random));
      choice.reserved++; reserved.push(choice);
    }
    for (const row of reserved) { row.reserved--; row.valid++; }
  }
  const final = stats(pool.map(row => row.valid));
  expect(final.max-final.min).toBeLessThanOrEqual(1);
  expect(final.average).toBe(target+25);
  process.stdout.write(`CONTEST-SIM ${JSON.stringify({ count, basic:assigned.length, first, combined:final, reciprocal })}\n`);
});

it('uses exact threshold, equally weighted human votes, and real ties', () => {
  expect(contestCategory(49,5,5)).toBe('D');
  expect(contestCategory(50,5,5)).toBe('C');
  expect(contestCategory(9999,1000,5)).toBe('D'); // 2.49975 displays as 2.50.
  expect(contestCategory(59,5,5)).toBe('C');
  expect(contestCategory(60,5,5)).toBe('B');
  expect(contestCategory(80,5,5)).toBe('A');
  expect(contestCategory(80,4,5)).toBe('E');
  expect(contestCategory(0,0,0)).toBe('E');
  const [one,two,three] = participants(3).map(row => ({ ...row, contestQualification:{ admitted:true } }));
  expect(contestStanding([{ text:one,count:15,sum:288 }, { text:two,count:30,sum:576 }, { text:three,count:15,sum:286 }],15,30).winners)
    .toEqual(new Set([one._id,two._id]));
  expect(compareContestScore({ sum:1920,count:100 },{ sum:1919,count:100 })).toBeLessThan(0);
  expect(contestStanding([{ text:one,count:14,sum:280 }, { text:two,count:30,sum:580 }],15,30).winners.size).toBe(0);
  expect(contestStanding([{ text:one,count:31,sum:620 }, { text:two,count:15,sum:280 }],15,30).winners.has(one._id)).toBe(true);
  const scores = scoringV1.criteria.map(({ id }) => ({ criterion:id, score:4 }));
  const recordedAt = new Date();
  const row = { submission:one._id, scores, recordedAt, status:'completed' };
  const results = contestScoreRows([one],[{ ...row, _id:'valid', reviewer:two.user }, { ...row, _id:'duplicate', reviewer:two.user, community:true },
    { ...row, _id:'self', reviewer:one.user }, { ...row, _id:'invalid', reviewer:three.user, invalidatedAt:recordedAt }]);
  expect(results[0]).toMatchObject({ sum:16, count:1, accepted:['valid'], communityCount:0 });
});

it('does not widen the spread when a reader has exhausted the least read texts', () => {
  const rows = [{ id:'A',valid:12,reserved:0 }, { id:'B',valid:13,reserved:0 }, { id:'C',valid:12,reserved:0 },
    { id:'D',valid:14,reserved:0 }, { id:'E',valid:12,reserved:0 }];
  expect(['A','C','E']).toContain(contestAssignmentChoice(rows,new Set(),seeded(10)));
  expect(contestAssignmentChoice(rows,new Set(['A','B','C','E']),seeded(10))).toBeNull();
  expect(contestAssignmentChoice([{ id:'A',valid:12,reserved:1 },{ id:'B',valid:13,reserved:0 }],new Set(),seeded(10))).toBe('A');
});

it('keeps every qualified text and marks unfinished reviews as incomplete before repair', () => {
  const texts = participants(200);
  const assignments = balancedContestAssignments(texts,seeded(620));
  const scores = scoringV1.criteria.map(({ id }) => ({ criterion:id,score:3 }));
  const recordedAt = new Date();
  const noReviews = new Set(assignments.slice(0,5).map(row => row.submission));
  const raw = assignments.map((row,index) => ({ ...row,_id:index,scores,
    ...(noReviews.has(row.submission) ? { status:'draft' } : { status:'completed',recordedAt }) }));
  const unfinished = contestScoreRows(texts,raw);
  expect(unfinished.filter(row => contestCategory(row.sum,row.count,5) === 'E')).toHaveLength(5);
  expect(stats(unfinished.map(row => row.count))).toEqual({ min:0,max:5,average:4.875 });
  const repaired = contestScoreRows(texts,raw.map(row => ({ ...row,status:'completed',recordedAt })));
  const qualified = repaired.map(row => ({ ...row,text:{ ...row.text,contestQualification:{ admitted:contestCategory(row.sum,row.count,5)==='B' } } }));
  expect(contestStanding(qualified,15,30)).toMatchObject({ sufficient:false,qualified:expect.any(Array) });
  expect(contestStanding(qualified,15,30).qualified).toHaveLength(200);
});
