import mongoose from 'mongoose';
import Policy from '../models/LiveWritingBetaPolicy.js';
import Event from '../models/LiveWritingEvent.js';
import { fail, prepareLiveWritingIndexes } from './liveWritingParticipation.js';
import { requireLiveWritingRole } from './liveWritingStaffAccess.js';

const meetupPolicy = { _id: 'meetup' };
const defaultTarget = 10;
const initialPolicy = { target: defaultTarget, revision: 0, serial: 0, history: [] };
const transactionOptions = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' };

export async function prepareMeetupBetaPolicy() {
  // Different processes can start against the same database before the first policy exists.
  await Policy.updateOne(meetupPolicy, { $setOnInsert: initialPolicy }, { upsert: true }).catch(error => {
    if (error.code !== 11000) throw error;
  });
}

async function lockPolicy(session) {
  // All writes that change the classified pool serialize here. A stale snapshot
  // causes a write conflict and the MongoDB driver retries the entire transaction.
  const policy = await Policy.findOneAndUpdate(meetupPolicy, { $inc: { serial: 1 } },
    { new: true, session }).select('target revision').lean();
  if (!policy) throw new Error('Birlikte Yazıyoruz beta politikası bulunamadı.');
  return policy;
}

export function lockMeetupBetaChange(event, session) {
  if (event.organizationKind === 'meetup' && event.announcedAt) return lockPolicy(session);
}

async function betaProgress(session, { target, revision }) {
  const [counts] = await Event.aggregate([
    { $match: { organizationKind: 'meetup', parentEvent: null, deletedAt: null, beta: true, announcedAt: { $type: 'date' } } },
    { $set: { fulfilled: { $or: [{ $eq: [{ $type: '$seriesCompletedAt' }, 'date'] }, { $eq: ['$status', 'completed'] }] } } },
    { $lookup: {
      from: Event.collection.name, localField: '_id', foreignField: 'parentEvent', as: 'remainingSessions',
      let: { needsSession: { $and: [{ $eq: ['$status', 'cancelled'] }, { $not: ['$fulfilled'] }] } },
      pipeline: [{ $match: { deletedAt: null, status: { $ne: 'cancelled' }, $expr: '$$needsSession' } },
        { $limit: 1 }, { $project: { _id: 1 } }],
    } },
    { $group: { _id: null,
      completed: { $sum: { $cond: ['$fulfilled', 1, 0] } },
      planned: { $sum: { $cond: [{ $and: [{ $not: ['$fulfilled'] }, {
        $or: [{ $ne: ['$status', 'cancelled'] }, { $gt: [{ $size: '$remainingSessions' }, 0] }],
      }] }, 1, 0] } },
    } },
  ]).session(session);
  const { completed = 0, planned = 0 } = counts ?? {};
  return { target, revision, completed, planned, remaining: Math.max(0, target - completed - planned) };
}

export async function readMeetupBetaProgress(session) {
  const policy = await Policy.findById(meetupPolicy._id).select('target revision').session(session).lean();
  return betaProgress(session, policy ?? initialPolicy);
}

export async function classifyMeetupAnnouncement(session) {
  const progress = await betaProgress(session, await lockPolicy(session));
  if (progress.completed >= progress.target) return false;
  if (progress.remaining === 0) {
    throw fail(409, 'Beta hakları planlanmış buluşmalara ayrıldı. Bu buluşma beta durumu kesinleşene kadar duyurulamaz.');
  }
  return true;
}

export function readMeetupBetaPolicy() {
  return mongoose.connection.transaction(async session => {
    const policy = await Policy.findById(meetupPolicy._id).select({ target: 1, revision: 1, history: { $slice: -20 } })
      .session(session).lean() ?? initialPolicy;
    return { ...await betaProgress(session, policy), history: [...(policy.history ?? [])].reverse() };
  }, transactionOptions);
}

export async function extendMeetupBetaTarget(admin, body) {
  const { target, revision } = body ?? {};
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!Number.isSafeInteger(target) || !Number.isSafeInteger(revision) || revision < 0 || !reason || reason.length > 500) {
    throw fail(400, 'Geçerli bir beta hedefi, sürüm ve en fazla 500 karakterlik gerekçe girin.');
  }
  await prepareLiveWritingIndexes();
  return mongoose.connection.transaction(async session => {
    await requireLiveWritingRole(admin, 'admin', session);
    const policy = await lockPolicy(session);
    if (revision !== policy.revision) throw fail(409, 'Beta hedefi değişti. Güncel hedefi açıp yeniden deneyin.');
    if (target <= policy.target) throw fail(400, 'Yeni beta hedefi mevcut hedeften büyük olmalı.');
    const at = new Date();
    await Policy.updateOne(meetupPolicy, {
      $set: { target }, $inc: { revision: 1 }, $push: { history: { previousTarget: policy.target, target, by: admin, at, reason } },
    }, { session });
    return betaProgress(session, { target, revision: revision + 1 });
  }, transactionOptions);
}
