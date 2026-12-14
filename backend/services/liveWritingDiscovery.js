import mongoose from 'mongoose';
import Achievement from '../models/LiveWritingAchievement.js';
import User from '../models/User.js';
import Work from '../models/Work.js';
import { humanAccounts } from '../config/accountTypes.js';
import { publishedWorkStages } from './discovery.js';
import { releasedAchievementStages } from './liveWritingAchievements.js';
import { fail, prepareLiveWritingIndexes, validId } from './liveWritingParticipation.js';

const day = 86_400_000;
const weights = { rank_1: 10, rank_2: 7, rank_3: 5, criterion: 3, completion: 1 };
const bounded = (value, fallback, min, max) => {
  const parsed = Number(value);
  return value && Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
};

export function discoveryShadowPolicy(env = process.env) {
  return { enabled: env.LIVE_WRITING_DISCOVERY_SHADOW_ENABLED === 'true',
    days: bounded(env.LIVE_WRITING_DISCOVERY_DAYS, 30, 1, 90),
    cap: bounded(env.LIVE_WRITING_DISCOVERY_CAP, 0.02, 0, 0.05),
    weights: Object.fromEntries(Object.entries(weights).map(([key, fallback]) => [key,
      bounded(env[`LIVE_WRITING_DISCOVERY_WEIGHT_${key.toUpperCase()}`], fallback, 0, 10)])) };
}

export function discoveryShadowContribution(rows, { eligible, now = Date.now(), policy = discoveryShadowPolicy() } = {}) {
  if (!policy.enabled || !eligible) return 0;
  const perEvent = new Map();
  for (const row of rows) {
    if (!row.valid || !row.showAward) continue;
    const age = now - +new Date(row.earnedAt);
    if (!Number.isFinite(age) || age < 0 || age >= policy.days * day) continue;
    const weight = policy.weights[row.kind] ?? policy.weights.criterion;
    const contribution = weight / 10 * policy.cap * (1 - age / (policy.days * day));
    const event = String(row.event);
    perEvent.set(event, Math.max(perEvent.get(event) ?? 0, contribution));
  }
  return Math.min(policy.cap, [...perEvent.values()].reduce((sum, value) => sum + value, 0));
}

export async function previewDiscoveryContribution(body) {
  const { workId, baseline } = body ?? {};
  if (!validId(workId) || !Number.isFinite(baseline) || baseline < 0 || baseline > 1) {
    throw fail(400, 'Geçerli bir eser ve 0 ile 1 arasında bir temel puan gerekli.');
  }
  const policy = discoveryShadowPolicy();
  if (!policy.enabled) return { enabled: false, baseline, contribution: 0, shadowScore: baseline };
  await prepareLiveWritingIndexes();
  const [work] = await Work.aggregate([...publishedWorkStages({ _id: new mongoose.Types.ObjectId(workId),
    isAnonymous: { $ne: true }, contentWarning: { $ne: true } }), { $project: { user: 1 } }]);
  const eligible = !!work && !!await User.exists({ _id: work.user, ...humanAccounts, role: { $ne: 'banned' } });
  const now = Date.now();
  const rows = eligible ? await Achievement.aggregate([
    { $match: { user: work.user, valid: true, showAward: true, earnedAt: { $gt: new Date(now - policy.days * day) } } },
    ...releasedAchievementStages(),
  ]) : [];
  const contribution = Math.min(1 - baseline, discoveryShadowContribution(rows, { eligible, policy, now }));
  return { enabled: true, eligible, baseline, contribution, shadowScore: baseline + contribution, policy };
}
