import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import User from '../../models/User.js';
import Event from '../../models/LiveWritingEvent.js';
import Text from '../../models/LiveWritingText.js';
import Award from '../../models/LiveWritingAchievement.js';
import { LiveWritingParticipant as Participant } from '../../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review, LiveWritingResult as Result, LiveWritingResultVersion as Version } from '../../models/LiveWritingReview.js';
import { newTermsAcceptance } from '../../config/terms.js';
import { scoringV1 } from '../../config/liveWritingEvents.js';

const ObjectId = mongoose.Types.ObjectId;
export const syntheticText = 'Pencerenin önünde yağmur dinmişti. Bir martı kıyıya döndü.\n\nİkinci paragraf aynı biçimde saklanır.';
export async function archiveAccounts() {
  return User.create([
    ['DenemeYöneticisi','admin'], ['DenemeModeratörü','moderator'], ['DenemeGrupModeratörü','moderator'],
    ['DenemeKatılımcıAdmini','admin'], ['DenemeOkuru','user'],
  ].map(([kullaniciAdi, role]) => ({
    kullaniciAdi, role, email: `${randomUUID()}@example.test`, birthYear: 1990, profileComplete: true, ...newTermsAcceptance(),
  })));
}

export async function seedArchive(admin, size, { scored = true, conflictMod, conflictAdmin, long = false, live = false } = {}) {
  const at = new Date('2026-12-12T14:00:00.000Z');
  const suffix = randomUUID().slice(0, 5);
  const member = { birthYear: 1990, profileComplete: true, ...newTermsAcceptance() };
  const [first, second] = await User.create([
    { ...member, kullaniciAdi: `=DenemeYazarı Şule ${suffix}`, email: `${randomUUID()}@example.test` },
    { ...member, kullaniciAdi: `DenemeDeğerlendiricisi Öykü ${suffix}`, email: `${randomUUID()}@example.test` },
  ]);
  // Most identities can be references only, but use real synthetic account rows
  // so the benchmark also measures projected username reads.
  const rest = await User.insertMany(Array.from({ length: size - 2 }, (_, index) => ({
    kullaniciAdi: `Deneme Yazarı ${index + 3} ${suffix}`, email: `${randomUUID()}@example.test`,
  })));
  const users = [first, second, ...rest];
  if (conflictMod) users[2] = conflictMod;
  if (conflictAdmin) users[3] = conflictAdmin;
  const groups = Math.ceil(size / 15);
  const event = await Event.create({ name: 'Kıyıdaki pencere', eventNumber: size, type: scored ? 'scored' : 'unscored', timeZone: 'Europe/Istanbul',
    status: live ? 'writing' : 'results_published', startsAt: at, announcedAt: at, writingStartedAt: at,
    writingEndsAt: live ? new Date(Date.now() + 3600000) : at, submissionEndsAt: live ? new Date(Date.now() + 3650000) : at,
    reviewPoolAt: at, reviewGroupCount: groups,
    ...(!live && { finalizedAt: at, reviewsFinalizedAt: at, reviewResultVersion: 1, resultsPublication: { version: 1, publishedAt: at, publishedBy: admin._id } }),
    ...(scored && { scoring: scoringV1 }), settings: { totalCapacity: Math.min(size, 150), minRankingReviews: 3 },
    exercise: { title: 'Pencere', prompt: 'İçeri bak. <img src=x onerror=alert(1)>', constraints: 'İki paragraf.' },
    history: [{ action: 'start', by: admin._id, at }, { action: 'extend', by: admin._id, at, minutes: 3 }],
    requestId: randomUUID(), requestHash: randomUUID() });
  const filter = { event: event._id };
  const members = users.map((user, index) => ({ ...filter, user: user._id, status: 'confirmed',
    firstRequestedAt: at, firstQueueOrder: index + 1, attendance: { at, kind: 'on_time' }, enteredWritingAt: at,
    leaderboardConsent: { allowed: index % 2 === 0, changedAt: at, noticeVersion: 1 }, ...(index === 1 && { reviewTechnicalAt: at }),
  }));
  const texts = users.map((user, index) => ({ ...filter, _id: new ObjectId(), user: user._id,
    anonymousCode: `Metin ${String(index + 1).padStart(4, '0')}`, reviewGroup: Math.floor(index * groups / size) + 1,
    submission: { kind: index === 1 ? 'technical' : 'early', words: 15,
      text: syntheticText + (long ? `\n${'A'.repeat(38_000)}` : ''), submittedAt: at },
  }));
  const savedScores = scored ? scoringV1.criteria.map(({ id }) => ({ criterion: id, score: 4 })) : [];
  const reviews = texts.flatMap((text, index) => Array.from({ length: 5 }, (_, offset) => {
    const start = Math.ceil((text.reviewGroup - 1) * size / groups), groupSize = Math.ceil(text.reviewGroup * size / groups) - start;
    const reviewer = users[start + ((index - start + offset + 1) % groupSize)];
    return { ...filter, _id: new ObjectId(), submission: text._id, group: text.reviewGroup,
      reviewer: reviewer._id, assignment: randomUUID(), status: 'completed', recordedAt: at, scores: savedScores,
      feedback: 'Geri bildirim · özgün sahne.\n\nİkinci satır.',
      ...(index === 0 && offset === 0 && { reports: [{ kind: 'regular', reason: 'irrelevant', at }], lateFeedback: { text: 'Geç yorum.', recordedAt: at } }),
      ...(index === 0 && offset === 4 && { invalidatedAt: at, moderation: [{ action: 'invalidate', by: admin._id, at, reason: 'Sentetik gerekçe' }] }),
    };
  }));
  const privateText = { ...filter, user: new ObjectId(), anonymousCode: 'Gizli taslak',
    draft: { text: 'SADECE_OZEL_TASLAK' }, recovery: [{ text: 'SADECE_KURTARMA', kind: 'device' }] };
  await Participant.insertMany(members);
  await Text.insertMany([...texts, privateText]);
  await Review.insertMany(reviews);
  if (!live) {
    const results = texts.map((text, index) => ({ ...filter, _id: new ObjectId(), submission: text._id,
      group: text.reviewGroup, rank: scored ? 1 : null, reviewCount: index ? 5 : 4, averageScore: scored ? 16 : null,
      criterionAverages: savedScores, version: 1, orderRank: 1, reviews: reviews.slice(index * 5, index * 5 + (index ? 5 : 4)).map(row => row._id),
    }));
    await Result.insertMany(results);
    await Version.create({ ...filter, version: 1, minReviews: scored ? 3 : null, approvedAt: at, approvedBy: admin._id, publishedAt: at });
    if (scored) await Award.insertMany(texts.slice(0, 2).map((text, i) => ({ ...filter, user: text.user, submission: text._id,
      group: 1, result: results[i]._id, version: 1, valid: true, earnedAt: at, kind: 'rank_1',
    })));
  }
  return { event, texts, reviews, users };
}
