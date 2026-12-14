import mongoose from 'mongoose';
import Achievement from '../models/LiveWritingAchievement.js';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingResult as Result, LiveWritingResultVersion as Version } from '../models/LiveWritingReview.js';
import { criterionTitles } from '../config/liveWritingAchievements.js';
import { minimumRankedReviewCount } from '../config/liveWritingEvents.js';
import { canAward } from './liveWritingOrganization.js';

const bySubmission = rows => new Map(rows.map(row => [String(row.submission), row]));

export function awardKinds(row, minimum, event) {
  if (event?.contestPolicy) return !event.contestWithoutTrophy && row.rank === 1 && !row.limited && row.reviewCount >= minimum ? ['rank_1'] : [];
  if (!Number.isSafeInteger(minimum) || minimum < 1 || row.limited || !Number.isSafeInteger(row.reviewCount) ||
      row.reviewCount < Math.max(minimumRankedReviewCount, minimum) ||
      !Number.isSafeInteger(row.group) || row.group < 1) return [];
  const ranked = Number.isSafeInteger(row.rank) && row.rank >= 1;
  if (event?.organizationKind ? !canAward(event) : !ranked) return [];
  return [...(ranked && row.rank <= 3 && event?.trophyEnabled !== false ? [`rank_${row.rank}`] : []),
    ...(event?.criterionAwardsEnabled !== false ? (row.achievements ?? []).filter(criterion => Object.hasOwn(criterionTitles, criterion)) : [])];
}

export async function syncAchievementRecords(event, version, minimum, at, results, texts, session) {
  const records = await Achievement.find({ event: event._id }).session(session).lean();
  const existing = new Map(records.map(row => [`${row.submission}:${row.kind}`, row]));
  const byText = new Map(texts.map(row => [String(row._id), row]));
  const won = new Set();
  const writes = [];
  for (const result of results) {
    const text = byText.get(String(result.submission));
    if (!text) continue;
    for (const kind of awardKinds(result, minimum, event)) {
      const key = `${result.submission}:${kind}`;
      if (won.has(key)) continue;
      won.add(key);
      const record = existing.get(key);
      const evidence = { result: result._id, version, valid: true };
      if (record) {
        const validSinceVersion = record.valid ? record.validSinceVersion ?? record.version : version;
        if (record.version < version) writes.push({ updateOne: { filter: { _id: record._id },
          update: { $set: { ...evidence, validSinceVersion, group: result.group,
            ...(event.organizationKind === 'contest' && (!record.valid || record.group !== result.group) &&
              { showAward: false, pinned: false, shareText: false }),
          }, $push: { history: { ...evidence, at } } } } });
      } else {
        writes.push({ insertOne: { document: { user: text.user, event: event._id, submission: text._id,
          group: result.group, kind, earnedAt: at, validSinceVersion: version, ...evidence, history: [{ ...evidence, at }] } } });
      }
    }
  }
  const latest = bySubmission(results);
  for (const record of records) {
    if (!record.valid || record.version >= version || won.has(`${record.submission}:${record.kind}`)) continue;
    const evidence = { result: latest.get(String(record.submission))?._id ?? record.result, version, valid: false };
    writes.push({ updateOne: { filter: { _id: record._id }, update: { $set: evidence, $push: { history: { ...evidence, at } } } } });
  }
  if (writes.length) await Achievement.bulkWrite(writes, { session });
}

export async function prepareHistoricalAchievements() {
  const pending = { organizationKind: null, reviewResultVersion: { $gt: 0 }, $expr: { $ne: ['$reviewResultVersion', { $ifNull: ['$awardsVersion', 0] }] } };
  const events = Event.find(pending).select('_id').lean().cursor();
  for await (const { _id } of events) {
    await mongoose.connection.transaction(async session => {
      const event = await Event.findOneAndUpdate({ _id, ...pending }, { $inc: { participationVersion: 1 } },
        { session, timestamps: false }).lean();
      if (!event) return;
      const versions = await Version.find({ event: _id, version: { $gt: event.awardsVersion ?? 0, $lte: event.reviewResultVersion } })
        .sort('version').session(session).lean();
      const texts = await Text.find({ event: _id }).select('user').session(session).lean();
      for (const record of versions) {
        const results = await Result.find({ event: _id, version: record.version }).session(session).lean();
        await syncAchievementRecords(event, record.version, record.scoringVersion ? record.minReviews : null,
          record.approvedAt, results, texts, session);
      }
      await Event.updateOne({ _id }, { $set: { awardsVersion: event.reviewResultVersion } }, { session, timestamps: false });
    });
  }
}
