import { randomInt } from 'node:crypto';
import { scoringV1 } from '../config/liveWritingEvents.js';

export const contestDay = 24 * 60 * 60_000;
const criteria = scoringV1.criteria.map(row => row.id);
const key = value => String(value);

export function balancedContestAssignments(entries, random = randomInt) {
  const shuffled = [...entries];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = random(index + 1);
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  const size = shuffled.length;
  const target = Math.min(5, size - 1);
  const offsets = [], reverse = [];
  for (let step = 1; step < size - step; step++) {
    const direction = random(2) ? step : size - step;
    offsets.push(direction);
    reverse.push(size - direction);
  }
  for (let index = offsets.length - 1; index > 0; index--) {
    const other = random(index + 1);
    [offsets[index], offsets[other]] = [offsets[other], offsets[index]];
  }
  if (size && size % 2 === 0) offsets.push(size / 2);
  offsets.push(...reverse);
  return shuffled.flatMap((entry,index) => offsets.slice(0,target).map(step => ({ group:1, reviewer:entry.user, submission:shuffled[(index+step)%size]._id })));
}

export function validContestReview(row) {
  if (row.status !== 'completed' || !row.recordedAt || row.invalidatedAt || row.scores?.length !== criteria.length) return null;
  const byCriterion = new Map(row.scores.map(score => [score.criterion,score.score]));
  const scores = criteria.map(id => byCriterion.get(id));
  return scores.every(score => Number.isInteger(score) && score >= 1 && score <= 5) ? scores : null;
}

export function contestScoreRows(texts, reviews) {
  const byText = Map.groupBy(reviews,row => key(row.submission));
  return texts.map(text => {
    const reviewers = new Set(), accepted = [], sums = criteria.map(() => 0);
    let communityCount = 0;
    for (const review of byText.get(key(text._id)) ?? []) {
      const reviewer = key(review.reviewer);
      if (reviewer === key(text.user) || reviewers.has(reviewer)) continue;
      const scores = validContestReview(review);
      if (!scores) continue;
      reviewers.add(reviewer);
      accepted.push(review._id);
      if (review.community) communityCount++;
      scores.forEach((score,index) => { sums[index] += score; });
    }
    return { text, accepted, communityCount, sums, sum:sums.reduce((total,score) => total+score,0), count:accepted.length };
  });
}

export function contestCategory(sum, count, target) {
  if (!count || count < target) return 'E';
  if (sum >= 16 * count) return 'A';
  if (sum >= 12 * count) return 'B';
  return sum >= 10 * count ? 'C' : 'D';
}

export function compareContestScore(a,b) {
  if (!a.count || !b.count) return Number(b.count > 0) - Number(a.count > 0);
  return b.sum*a.count - a.sum*b.count;
}

export function contestStanding(rows, minimum, ideal) {
  const qualified = rows.filter(row => row.text.contestQualification?.admitted).sort(compareContestScore);
  const sufficient = qualified.length > 0 && qualified.every(row => row.count >= minimum);
  const winners = new Set(sufficient ? qualified.filter(row => !compareContestScore(row,qualified[0])).map(row => key(row.text._id)) : []);
  return { sufficient, winners, qualified, minimum, ideal };
}

export function contestAssignmentChoice(entries, excluded, random = randomInt) {
  if (!entries.length) return null;
  const least = entries.reduce((minimum,row) => Math.min(minimum,row.valid+row.reserved),Infinity);
  const allowed = entries.filter(row => !excluded.has(key(row.id)) && row.valid+row.reserved <= least+1);
  if (!allowed.length) return null;
  const best = allowed.reduce((minimum,row) => Math.min(minimum,row.valid+row.reserved),Infinity);
  const lowestLoad = allowed.filter(row => row.valid+row.reserved === best);
  const leastCompleted = Math.min(...lowestLoad.map(row => row.valid));
  const tied = lowestLoad.filter(row => row.valid === leastCompleted);
  return tied[random(tied.length)].id;
}
