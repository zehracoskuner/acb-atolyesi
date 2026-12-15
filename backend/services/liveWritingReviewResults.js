import LiveWritingEvent from '../models/LiveWritingEvent.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { activeReviewStatuses, LiveWritingResult as Result, LiveWritingResultVersion as Version, LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import { fail, mutateEvent, publicEvents, readParticipationSnapshot, validRequestId } from './liveWritingParticipation.js';
import { adoptLegacyReviewPool, createReviewAssignments, freezeReviewPool, pooledTexts } from './liveWritingReviewPool.js';
import { canReview, lateFeedbackText, recordedReviews, regularFeedback, scoreRules } from './liveWritingReviews.js';
import { liveEnabled, liveSetting, minute, refreshLiveEvent, workshopWritersOpened } from './liveWritingTimeline.js';
import { workshopListDeadline } from './liveWritingSchedule.js';
import { ensureEventNumber } from './liveWritingNumbers.js';
import { awardKinds, syncAchievementRecords } from './liveWritingAchievementRecords.js';
import { writeLiveWritingResultNotices } from './liveWritingResultNotices.js';
import { contestTournamentEnabled, liveWritingResultExtrasEnabled, minimumRankedReviewCount, pilotReviewWindow, reviewTarget } from '../config/liveWritingEvents.js';
import { readLeaderboardConsent, readVisibility, resultsArePublished } from './liveWritingVisibility.js';
import { requireArchiveScope, requireIndependentReview } from './liveWritingStaffAccess.js';
import { canAward, markSeriesCompleted } from './liveWritingOrganization.js';
import { lockMeetupBetaChange } from './liveWritingMeetupBeta.js';
import { notifyWorkshopAdmins, writeWorkshopPhaseNotice } from './liveWritingSessionNotices.js';
import { contentHash } from './liveWritingCatalog.js';
import { liveWritingUsernames } from './liveWritingPrivacy.js';
import { classifyContest, contestSetting, tournamentResults } from './liveWritingContest.js';
import { contestDay } from './liveWritingContestPolicy.js';

const ruleVersion = 3;
const closeStates = ['results_review', 'review_complete', 'results_published', 'completed'];
const key = value => String(value);
const byMean = (leftSum, leftCount, rightSum, rightCount) => rightSum * leftCount - leftSum * rightCount;

export function calculateReviewResults(texts, reviews, rules, minimum, ranking = true, criteriaAwards = ranking) {
  const minReviews = Math.max(minimumRankedReviewCount, minimum);
  const byText = Map.groupBy(reviews.filter(row => row.recordedAt && !row.invalidatedAt), row => key(row.submission));
  const criteria = rules?.criteria.map(row => row.id) ?? [];
  const rows = texts.map(text => {
    const sums = criteria.map(() => 0);
    const distinct = new Set();
    const accepted = [];
    for (const review of byText.get(key(text._id)) ?? []) {
      const reviewer = key(review.reviewer);
      if (reviewer === key(text.user) || distinct.has(reviewer)) continue;
      const scores = new Map((review.scores ?? []).map(row => [row.criterion, row.score]));
      if (rules && (review.scores?.length !== criteria.length || criteria.some(id =>
        !Number.isInteger(scores.get(id)) || scores.get(id) < rules.minScore || scores.get(id) > rules.maxScore))) continue;
      if (!rules && scores.size) continue;
      distinct.add(reviewer);
      accepted.push(review._id);
      criteria.forEach((id, index) => { sums[index] += scores.get(id); });
    }
    const reviewCount = accepted.length;
    const total = sums.reduce((sum, value) => sum + value, 0);
    return { submission: text._id, group: text.reviewGroup, reviewCount, averageScore: rules && reviewCount ? total / reviewCount : null,
      criterionAverages: criteria.map((criterion, index) => ({ criterion, score: reviewCount ? sums[index] / reviewCount : null })),
      limited: !!rules && reviewCount < minReviews, rank: null, achievements: [], reviews: accepted, sums, total };
  });
  if (rules && (ranking || criteriaAwards)) for (const group of Map.groupBy(rows, row => row.group).values()) {
    const ranked = group.filter(row => !row.limited && row.reviewCount > 0)
      .sort((a, b) => byMean(a.total, a.reviewCount, b.total, b.reviewCount));
    if (ranking) ranked.forEach((row, index) => {
      const prev = ranked[index - 1];
      row.rank = prev && !byMean(prev.total, prev.reviewCount, row.total, row.reviewCount) ? prev.rank : index + 1;
    });
    if (criteriaAwards) criteria.forEach((id, index) => {
      let best;
      for (const row of ranked) {
        if (!best || byMean(best.sums[index], best.reviewCount, row.sums[index], row.reviewCount) > 0) best = row;
      }
      if (!best) return;
      for (const row of ranked) if (!byMean(best.sums[index], best.reviewCount, row.sums[index], row.reviewCount)) row.achievements.push(id);
    });
  }
  return rows.map(({ sums: _sums, total: _total, ...row }) => row);
}

export async function reviewResultRows(event, session) {
  if (event.contestPolicy) return tournamentResults(event, session);
  const filter = { event: event._id };
  const texts = await LiveWritingText.find({ ...filter, ...pooledTexts }).select('user anonymousCode reviewGroup').session(session).lean();
  const reviews = await Review.find({ ...filter, ...recordedReviews, status: 'completed' }).select('submission reviewer recordedAt invalidatedAt scores')
    .session(session).lean();
  const ranking = event.organizationKind !== 'meetup' && event.rankingEnabled !== false;
  const rows = calculateReviewResults(texts, reviews, scoreRules(event), liveSetting(event, 'minRankingReviews'),
    ranking, event.organizationKind ? canAward(event) && event.criterionAwardsEnabled : ranking);
  if (event.pilotReview) {
    const groups = Map.groupBy(rows, row => row.group);
    for (const row of rows) row.limited = row.reviewCount < Math.min(reviewTarget(event), groups.get(row.group).length - 1) || row.reviewCount === 0;
  }
  return { texts, rows };
}

export function pilotReviewCoverage({ texts, rows }) {
  const sizes = Map.groupBy(rows, row => row.group);
  const byId = new Map(texts.map(text => [key(text._id), text.anonymousCode]));
  const coverage = rows.map(row => ({ submission: row.submission, code: byId.get(key(row.submission)),
    count: row.reviewCount, target: Math.min(5, sizes.get(row.group).length - 1) }));
  const valid = coverage.reduce((sum, row) => sum + row.count, 0);
  const missing = coverage.filter(row => row.count < row.target || row.count === 0).length;
  return { valid, missing, unopened: coverage.filter(row => row.count === 0).length,
    average: coverage.length ? valid / coverage.length : null, sufficient: valid > 0 && missing === 0, coverage };
}

async function comparablePilot(event, session) {
  const root = event.parentEvent ?? event._id;
  return event.reviewGroupCount <= 1 && !await LiveWritingEvent.exists({ _id:{ $ne:event._id }, deletedAt:null,
    announcedAt:{$type:'date'}, status:{$nin:['draft','cancelled']}, $or:[{ _id:root }, { parentEvent:root }] }).session(session);
}

export async function pilotFeaturedCandidate(event, computed, session) {
  if (event.type !== 'scored') return { reason: 'Bu buluşmada puanlama yapılmadı.' };
  if (!await comparablePilot(event,session)) {
    return { reason: 'Bağımsız değerlendirme grupları veya oturumlar genel bir karşılaştırma için yeterli değil.' };
  }
  if (!pilotReviewCoverage(computed).sufficient) return { reason: 'Güvenilir bir öneri için metinlerin değerlendirme kapsamı yetersiz.' };
  const ordered = [...computed.rows].sort((a, b) => b.averageScore - a.averageScore);
  const first = ordered[0];
  if (ordered[1]?.averageScore === first.averageScore) return { reason: 'En yüksek ortalama birden fazla metinde eşit.' };
  const text = await LiveWritingText.findById(first.submission).select('user submission.text anonymousCode').session(session).lean();
  const member = text && await Participant.findOne({ event:event._id, user:text.user }).session(session).lean();
  const allowed = !!(text?.submission?.text && readLeaderboardConsent(member,event).allowed);
  return { key: contentHash([key(first.submission), first.averageScore, first.reviews.map(key).sort()]), submission:first.submission,
    code:text?.anonymousCode, text:text?.submission?.text, averageScore:first.averageScore, reviewCount:first.reviewCount, publicationAllowed:allowed };
}

export function readPilotHighlight(id) {
  return readParticipationSnapshot(id, async (event, session) => {
    const missing = () => fail(404, 'Öne çıkan metin yayında değil.');
    if (!event.pilotHighlight?.at || event.closedWithoutResults || event.status === 'cancelled' || !await comparablePilot(event,session)) throw missing();
    const text = await LiveWritingText.findOne({ event:event._id, _id:event.pilotHighlight.submission, ...pooledTexts })
      .select('user submission.text').session(session).lean();
    const member = text && await Participant.findOne({ event:event._id, user:text.user }).session(session).lean();
    if (!text?.submission?.text || !readLeaderboardConsent(member,event).allowed) throw missing();
    const username = readVisibility(member).text === 'username' ? (await liveWritingUsernames([text.user],session)).get(key(text.user)) : null;
    return { id, name:event.name, eventNumber:event.eventNumber, text:text.submission.text, username:username ?? null, at:event.pilotHighlight.at };
  }, { scope:{ ...publicEvents, organizationKind:'meetup', pilotReview:true } });
}

async function freezeResults(event, admin, at, reason, session, computed) {
  const version = Math.max(event.reviewResultVersion ?? 0, event.resultsPublication?.version ?? 0) + 1;
  const { texts, rows } = computed ?? await reviewResultRows(event, session);
  const results = rows.length ? await Result.insertMany(rows.map(row => ({ ...row, event: event._id, version, orderRank: row.rank ?? 16 })), { session }) : [];
  const minReviews = event.contestPolicy ? contestSetting(event,'minimum') :
    scoreRules(event) ? Math.max(minimumRankedReviewCount, liveSetting(event, 'minRankingReviews')) : null;
  await ensureEventNumber(event, session);
  if (liveWritingResultExtrasEnabled() && !event.organizationKind) await syncAchievementRecords(event, version, minReviews, at, results, texts, session);
  await Version.create([{ event: event._id, version, rulesVersion: ruleVersion, scoringVersion: scoreRules(event)?.version,
    minReviews, approvedAt: at, approvedBy: admin, automatic: !admin, reason }], { session });
  return version;
}

async function openReviewFields(event, at, session) {
  const pool = event.reviewPoolAt ? {} : await freezeReviewPool(event, at, session);
  await createReviewAssignments(event, at, session);
  await writeWorkshopPhaseNotice(event, 'review_open', at, session);
  const liveEndsAt = new Date(+at + liveSetting(event, 'reviewMinutes') * minute);
  return { ...pool, status: 'reviewing', reviewStartedAt: at,
    ...(event.pilotReview && { reviewLiveEndsAt: liveEndsAt }),
    reviewEndsAt: event.pilotReview ? new Date(+at + pilotReviewWindow) : liveEndsAt,
    nextLiveActionAt: liveEndsAt };
}

export async function openPilotReview(event, at, session) {
  const fields = { reviewPoolAt: event.reviewPoolAt, reviewGroupCount: event.reviewGroupCount,
    ...await openReviewFields(event, at, session) };
  await LiveWritingEvent.updateOne({ _id: event._id }, { $set: fields, $inc: { revision: 1 },
    $push: { history: { action: 'reviews_open', at, from: event.status, to: fields.status } } }, { session });
}

export async function evaluatePilotClosure(id, now) {
  return mutateEvent(id, async (event, session, at) => {
    if (!liveEnabled() || !event.pilotReview || event.organizationKind !== 'meetup' ||
        !(event.status === 'reviewing' || (event.status === 'review_paused' && event.reviewAsyncAt && at >= event.reviewEndsAt)) ||
        event.reviewResultVersion || !event.reviewLiveEndsAt) return;
    const fields = {};
    if (!event.reviewLiveNotifiedAt && at >= event.reviewLiveEndsAt) {
      await notifyWorkshopAdmins(event, 'live_finished', at, session);
      fields.reviewLiveNotifiedAt = at;
    }
    if (!event.reviewCoverageNotifiedAt && pilotReviewCoverage(await reviewResultRows(event, session)).sufficient) {
      await notifyWorkshopAdmins(event, 'review_target', at, session);
      fields.reviewCoverageNotifiedAt = at;
    }
    if (event.reviewAsyncAt && at >= event.reviewEndsAt) {
      await expireOpenReviews(event, session);
      await notifyWorkshopAdmins(event, 'review_time_up', at, session);
      Object.assign(fields, { status:'results_review', reviewClosedAt:event.reviewEndsAt });
    }
    const next = at < event.reviewLiveEndsAt ? event.reviewLiveEndsAt :
      event.reviewAsyncAt && at < event.reviewEndsAt ? event.reviewEndsAt : null;
    await LiveWritingEvent.updateOne({ _id:event._id }, { $set:{ ...fields, nextLiveActionAt:next },
      ...(fields.status && { $inc:{ revision:1 } }) }, { session });
  }, { now, scope: publicEvents });
}

const expireOpenReviews = (event, session) => Review.updateMany({ event:event._id, status:{ $in:activeReviewStatuses } }, { $set:{ status:'expired' } }, { session });

export async function finishAutomaticReviews(id, now) {
  return mutateEvent(id, async (event, session, at) => {
    if (!event.automaticFlow || event.status !== 'reviewing' || event.reviewHoldAt || event.resultsPublication ||
        !event.nextLiveActionAt || event.nextLiveActionAt > at) return;
    if (event.pilotReview && !event.reviewAsyncAt && event.reviewLiveEndsAt > at) {
      await LiveWritingEvent.updateOne({ _id: event._id }, { $set: { nextLiveActionAt: event.reviewLiveEndsAt } }, { session });
      return;
    }
    if (!event.emptySessionCheckedAt && !await workshopWritersOpened(event, session)) {
      await LiveWritingEvent.updateOne({ _id:event._id }, { $set:{ nextLiveActionAt:workshopListDeadline(event) } }, { session, timestamps:false });
      return;
    }
    const fields = {};
    if (event.contestPolicy && !event.contestCommunityAt) {
      const entries = await classifyContest(event, session);
      if (entries.some(row => row.admitted) && entries.every(row => row.category !== 'E')) {
        await expireOpenReviews(event, session);
        await classifyContest(event, session, true);
        const deadline = new Date(+at + contestSetting(event, 'communityDays') * contestDay);
        await LiveWritingEvent.updateOne({ _id: event._id }, {
          $set: { contestCommunityAt: at, reviewEndsAt: deadline, nextLiveActionAt: deadline },
          $inc: { revision: 1 }, $push: { history: { action: 'reviews_contest_open_community', at } },
        }, { session });
        return;
      }
    } else if (event.pilotReview && !event.reviewAsyncAt && event.reviewEndsAt > at &&
        !pilotReviewCoverage(await reviewResultRows(event, session)).sufficient) {
      await LiveWritingEvent.updateOne({ _id: event._id }, {
        $set: { reviewAsyncAt: at, nextLiveActionAt: event.reviewEndsAt },
        $inc: { revision: 1 }, $push: { history: { action: 'reviews_finish_async', at } },
      }, { session });
      return;
    }
    await expireOpenReviews(event, session);
    const finished = { ...event, status: 'completed' };
    let computed;
    if (event.contestPolicy) {
      computed = await tournamentResults(finished, session);
      if (!event.contestCommunityAt || !computed.standing.sufficient || !computed.rows.some(row => row.rank === 1)) {
        finished.contestWithoutTrophy = true;
        fields.contestWithoutTrophy = true;
        computed = await tournamentResults(finished, session);
      }
    }
    const version = await freezeResults(finished, undefined, at, undefined, session, computed);
    if (canAward(finished) && !finished.contestWithoutTrophy) {
      const results = await Result.find({ event: event._id, version }).session(session).lean();
      const texts = await LiveWritingText.find({ event: event._id, ...pooledTexts }).select('user').session(session).lean();
      const source = await Version.findOne({ event: event._id, version }).select('minReviews').session(session).lean();
      await syncAchievementRecords(finished, version, source?.minReviews, at, results, texts, session);
      Object.assign(fields, { awardApproval: { version, at }, awardsVersion: version });
    }
    await Version.updateOne({ event: event._id, version }, { $set: { publishedAt: at,
      publicationKey: `live-writing:${event._id}:results-published:${version}` } }, { session });
    await writeLiveWritingResultNotices(event, version, at, session);
    await markSeriesCompleted(event, session, at);
    await LiveWritingEvent.updateOne({ _id: event._id }, {
      $set: { ...fields, status: 'completed', reviewClosedAt: at, reviewsFinalizedAt: at, reviewResultVersion: version,
        resultsPublication: { version, publishedAt: at, automatic: true } },
      $unset: { nextLiveActionAt: 1 }, $inc: { revision: 1 },
      $push: { history: { action: 'reviews_finish_publish', at, from: 'reviewing', to: 'completed' } },
    }, { session });
  }, { now, scope: publicEvents });
}

export function reviewAdminActions(event, at) {
  const actions = [];
  if (event.contestPolicy && !contestTournamentEnabled()) return actions;
  if (event.status === 'submission' && event.finalizedAt) actions.push('open');
  if (canReview(event, at)) actions.push('pause', 'cancel');
  if (event.status === 'review_paused') actions.push('resume', 'cancel');
  if (event.pilotReview && event.reviewHoldAt && ['reviewing','review_paused'].includes(event.status)) actions.push('release_technical');
  if (!event.contestCommunityAt && (!event.pilotReview || !event.reviewAsyncAt) && (canReview(event, at) || event.status === 'review_paused') && (event.reviewExtendedMinutes ?? 0) < 180) actions.push('extend');
  if (event.contestPolicy) {
    const correction = resultsArePublished(event) && event.reviewResultVersion > event.resultsPublication.version;
    if (!event.reviewsFinalizedAt && event.status === 'results_review') {
      if (!event.contestCommunityAt) actions.push('contest_reopen_first','contest_open_community');
      else actions.push('finalize');
      actions.push('contest_no_trophy');
    }
    if (event.contestCommunityAt && (event.status === 'reviewing' || event.status === 'results_review' ||
        (event.status === 'review_complete' && !event.resultsPublication) || correction)) actions.push('contest_extend');
    if (correction) actions.push('contest_no_trophy');
  }
  if (event.pilotReview && event.status === 'reviewing' && event.reviewHoldAt && !canReview(event, at)) actions.push('cancel');
  if (event.pilotReview && !event.closedWithoutResults && ['reviewing','review_paused','results_review'].includes(event.status)) {
    if (!event.reviewHoldAt && event.status !== 'review_paused') actions.push('finish_publish');
    if (!event.reviewAsyncAt && event.status === 'reviewing') actions.push('finish_async');
    actions.push('finish_private');
  }
  if (event.pilotReview && !event.closedWithoutResults && !event.reviewHoldAt && event.type === 'scored' &&
      (['results_review','completed','results_published'].includes(event.status) ||
      (event.status === 'reviewing' && !canReview(event, at)))) actions.push('publish_highlight');
  if (event.pilotHighlight?.at) actions.push('withdraw_highlight');
  if (event.pilotReview && resultsArePublished(event) && event.resultsPublication.version === event.reviewResultVersion && !event.pilotResultNoticeAt) actions.push('announce_results');
  if (event.pilotReview && event.pilotResultNoticeAt) actions.push('withdraw_result_notice');
  if (!event.contestPolicy && !event.pilotReview && event.status === 'results_review' && !event.reviewsFinalizedAt) actions.push('finalize');
  if (!event.contestPolicy && !event.pilotReview && event.status === 'review_complete' && !event.reviewResultVersion && !event.resultsPublication?.publishedAt) actions.push('finalize');
  if (closeStates.includes(event.status) && event.reviewResultVersion > (event.resultsPublication?.version ?? 0) &&
      (!event.contestPolicy || (event.status !== 'results_review' && event.reviewsFinalizedAt &&
        (event.contestWithoutTrophy || event.awardApproval?.version === event.reviewResultVersion)))) actions.push('publish');
  if (event.status === 'results_published' && resultsArePublished(event) &&
      (!event.reviewResultVersion || event.resultsPublication.version === event.reviewResultVersion)) actions.push('complete');
  return actions;
}

export function approveLiveWritingAwards(id, admin, body) {
  const reason = reasonInput(body?.reason);
  if (!Number.isSafeInteger(body.revision)) throw fail(400, 'Etkinlik sürümü gerekli.');
  return mutateEvent(id, async (event, session, at) => {
    const version = event.reviewResultVersion;
    if (event.contestPolicy && (!contestTournamentEnabled() || event.contestWithoutTrophy || !event.contestCommunityAt ||
        at < event.reviewEndsAt || !['review_complete','results_published','completed'].includes(event.status))) {
      throw fail(409,'Kupa onayı için topluluk turu ve yeterlilik kontrolü tamamlanmalı.');
    }
    if (!event.organizationKind || !canAward(event) || !version || !event.reviewsFinalizedAt) throw fail(409, 'Bu sonuçta onaylanabilir ödül yok.');
    await requireArchiveScope(event, admin, session);
    if (event.awardApproval?.version === version) return { version };
    if (event.revision !== body.revision) throw conflict();
    const results = await Result.find({ event: event._id, version }).session(session).lean();
    if (event.contestPolicy && !results.some(row => row.rank === 1)) throw fail(409,'Bütün uygun metinler asgari değerlendirme eşiğine ulaşmalı.');
    const texts = await LiveWritingText.find({ event: event._id, ...pooledTexts }).select('user').session(session).lean();
    const source = await Version.findOne({ event: event._id, version }).select('minReviews').session(session).lean();
    await syncAchievementRecords(event, version, source?.minReviews, at, results, texts, session);
    await LiveWritingEvent.updateOne({ _id: event._id }, { $set: { awardApproval: { version, at, by: admin }, awardsVersion: version },
      $inc: { revision: 1 }, $push: { history: { action: 'awards_approve', by: admin, at, reason } } }, { session });
    if (resultsArePublished(event) && event.resultsPublication.version === version) {
      await writeLiveWritingResultNotices(event, version, at, session,
        results.filter(row => awardKinds(row, source?.minReviews, event).length).map(row => row.submission));
    }
    return { version };
  }, { scope: publicEvents });
}

const knownActions = ['open', 'pause', 'resume', 'extend', 'cancel', 'finalize', 'publish', 'complete', 'release_technical', 'announce_results','withdraw_result_notice',
  'finish_publish','finish_async','finish_private','publish_highlight','withdraw_highlight','contest_reopen_first','contest_open_community','contest_extend','contest_no_trophy'];
const conflict = () => fail(409, 'Etkinliğin aşaması veya sürümü değişti.');
function reasonInput(reason) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw fail(400, 'En fazla 500 karakterlik bir işlem gerekçesi girin.');
  return reason.trim();
}

export async function advanceLiveWritingReviews(id, by, body, now, authorize) {
  if (!liveEnabled()) throw fail(404, 'Etkinlik bulunamadı.');
  const { action, revision, minutes } = body ?? {};
  if (!knownActions.includes(action) || !Number.isSafeInteger(revision) || revision < 0) {
    throw fail(400, 'Geçerli bir değerlendirme işlemi ve kayıt sürümü gerekli.');
  }
  await refreshLiveEvent(id, now);
  return mutateEvent(id, async (event, session, at) => {
    const reason = (event.automaticFlow || ['open', 'finalize', 'publish'].includes(action)) && !body.reason ? undefined : reasonInput(body.reason);
    if (authorize) await authorize(event, session);
    if (action === 'complete' && event.status === 'completed') return { status: event.status, revision: event.revision };
    const previous = event.history.find(entry => entry.action === `reviews_${action}` && entry.sourceRevision === revision);
    if (previous && key(previous.by) === key(by) && previous.reason === reason && previous.minutes === minutes) {
      return { status: event.status, revision: event.revision };
    }
    if (event.revision !== revision || !reviewAdminActions(event, at).includes(action)) throw conflict();
    if (event.contestPolicy && (action.startsWith('contest_') || ['finalize','publish'].includes(action))) await requireArchiveScope(event, by, session);
    const fields = {};
    let deadline = event.pilotReview ? event.nextLiveActionAt ?? at : event.reviewEndsAt;
    if (action === 'open') {
      Object.assign(fields, await openReviewFields(event, at, session));
      deadline = fields.nextLiveActionAt;
    } else if (action === 'pause') {
      Object.assign(fields, { status: 'review_paused', reviewPausedAt: at });
    } else if (action === 'resume') {
      if (event.pilotReview) {
        const live = new Date(+event.reviewLiveEndsAt + (event.reviewAsyncAt ? 0 : Math.max(0, +at - +event.reviewPausedAt)));
        deadline = at;
        Object.assign(fields, { status:'reviewing', reviewPausedAt:null, reviewLiveEndsAt:live });
      } else {
        deadline = new Date(+deadline + Math.max(0, +at - +event.reviewPausedAt));
        Object.assign(fields, { status: 'reviewing', reviewPausedAt: null, reviewEndsAt: deadline });
      }
    } else if (action === 'release_technical') {
      fields.reviewHoldAt = null;
      deadline = at;
    } else if (action === 'contest_reopen_first') {
      await Review.updateMany({ event:event._id, recordedAt:null, status:'expired' }, { $set:{ status:'pending' } }, { session });
      deadline = new Date(+at + liveSetting(event,'reviewMinutes')*minute);
      Object.assign(fields, { status:'reviewing', reviewEndsAt:deadline, reviewClosedAt:null });
    } else if (action === 'contest_open_community') {
      await classifyContest(event,session,true);
      deadline = new Date(+at + contestSetting(event,'communityDays')*contestDay);
      Object.assign(fields, { status:'reviewing', contestCommunityAt:at, reviewEndsAt:deadline, reviewClosedAt:null });
    } else if (action === 'contest_extend') {
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 30) throw fail(400,'Bir ile otuz arasında ek gün girin.');
      deadline = new Date(Math.max(+at,+event.reviewEndsAt) + minutes*contestDay);
      Object.assign(fields, { status:'reviewing', reviewEndsAt:deadline, reviewClosedAt:null,
        reviewsFinalizedAt:null, contestWithoutTrophy:false });
    } else if (action === 'contest_no_trophy') {
      const version = await freezeResults({ ...event, contestWithoutTrophy:true },by,at,reason,session);
      Object.assign(fields,{ status:'review_complete', contestWithoutTrophy:true, reviewsFinalizedAt:at, reviewResultVersion:version });
    } else if (action === 'finish_async') {
      deadline = at;
      Object.assign(fields, { reviewAsyncAt:at, reviewLiveEndsAt:at, reviewEndsAt:new Date(+at + pilotReviewWindow), pilotHighlight:null });
    } else if (action === 'finish_publish' || action === 'finish_private') {
      await expireOpenReviews(event, session);
      Object.assign(fields, { status:'completed', reviewClosedAt:event.reviewClosedAt ?? at, reviewPausedAt:null });
      if (action === 'finish_publish') {
        const version = await freezeResults(event, by, at, reason, session);
        await Version.updateOne({ event:event._id, version }, { $set:{ publishedAt:at, publishedBy:by,
          publicationKey:`live-writing:${id}:results-published:${version}` } }, { session });
        await writeLiveWritingResultNotices(event, version, at, session);
        Object.assign(fields, { reviewsFinalizedAt:at, reviewResultVersion:version, resultsPublication:{ version, publishedAt:at, publishedBy:by } });
      } else {
        fields.closedWithoutResults = { at, reason };
        fields.pilotHighlight = null;
        await writeWorkshopPhaseNotice({ ...event, ...fields }, 'without_results', at, session);
      }
      await markSeriesCompleted(event, session, at);
    } else if (action === 'publish_highlight') {
      await requireArchiveScope(event, by, session);
      const candidate = await pilotFeaturedCandidate(event, await reviewResultRows(event, session), session);
      if (!candidate.publicationAllowed || candidate.key !== body.candidateKey) throw fail(409, 'Öneri veya metin yayım izni değişti. Güncel öneriyi inceleyin.');
      if (key(event.pilotHighlight?.submission) === key(candidate.submission)) return { status:event.status, revision:event.revision };
      fields.pilotHighlight = { submission:candidate.submission, at, averageScore:candidate.averageScore, reviewCount:candidate.reviewCount };
      if (key(event.pilotHighlightDelivery?.submission) !== key(candidate.submission)) {
        fields.pilotHighlightDelivery = { at, done:false, submission:candidate.submission };
      }
    } else if (action === 'withdraw_highlight') {
      fields.pilotHighlight = null;
    } else if (action === 'announce_results') {
      fields.pilotResultNoticeAt = at;
    } else if (action === 'withdraw_result_notice') {
      fields.pilotResultNoticeAt = null;
    } else if (action === 'extend') {
      const total = (event.reviewExtendedMinutes ?? 0) + minutes;
      if (!Number.isInteger(minutes) || minutes < 1 || total > 180) throw fail(400, 'Toplam teknik uzatma en fazla 180 dakika olabilir.');
      deadline = new Date(+(event.pilotReview ? event.reviewLiveEndsAt : deadline) + minutes * minute);
      Object.assign(fields, { reviewExtendedMinutes: total, ...(event.pilotReview ? { reviewLiveEndsAt:deadline } : { reviewEndsAt:deadline }) });
    } else if (action === 'cancel') {
      await lockMeetupBetaChange(event, session);
      await Review.updateMany({ event: event._id, status: { $in: [...activeReviewStatuses, 'reassign'] } }, { $set: { status: 'cancelled' } }, { session });
      await writeWorkshopPhaseNotice(event,'cancelled',at,session);
      Object.assign(fields, { status: 'cancelled', reviewClosedAt: at, reviewPausedAt: null, reconcileAt: null, registrationClosedAt: at });
    } else if (action === 'finalize') {
      if (!event.reviewPoolAt) Object.assign(fields, await adoptLegacyReviewPool(event, at, session));
      const computed = event.contestPolicy ? await tournamentResults(event, session) : undefined;
      if (event.contestPolicy && (at < event.reviewEndsAt || !computed.standing.sufficient)) throw fail(409,'Bütün uygun metinler asgari değerlendirmeye ulaşmadı. Süreyi uzatın veya kupasız tamamlayın.');
      const version = await freezeResults(event, by, at, reason, session, computed);
      Object.assign(fields, { status: 'review_complete', reviewsFinalizedAt: at, reviewResultVersion: version,
        ...(liveWritingResultExtrasEnabled() && !event.organizationKind && { awardsVersion: version }) });
    } else if (action === 'complete') {
      fields.status = 'completed';
      await markSeriesCompleted(event, session, at);
    } else {
      const version = event.reviewResultVersion;
      const published = await Version.updateOne({ event: event._id, version, publishedAt: null }, {
        $set: { publishedAt: at, publishedBy: by, publicationKey: `live-writing:${id}:results-published:${version}` },
      }, { session });
      if (!published.modifiedCount) throw conflict();
      if (event.organizationKind || liveWritingResultExtrasEnabled()) await writeLiveWritingResultNotices(event, version, at, session);
      Object.assign(fields, { status: event.status === 'completed' ? 'completed' : 'results_published',
        resultsPublication: { version, publishedAt: at, publishedBy: by } });
    }
    const status = fields.status ?? event.status;
    await LiveWritingEvent.updateOne({ _id: event._id }, {
      $set: { ...fields, ...(status === 'reviewing' && { nextLiveActionAt: deadline }),
        ...(status === 'review_paused' && event.reviewAsyncAt && { nextLiveActionAt:event.reviewEndsAt }) },
      ...(status !== 'reviewing' && !(status === 'review_paused' && event.reviewAsyncAt) && { $unset: { nextLiveActionAt: 1 } }), $inc: { revision: 1 },
      $push: { history: { action: `reviews_${action}`, by, at, from: event.status, to: status, reason, minutes, sourceRevision: revision } },
    }, { session });
    return { status, revision: revision + 1 };
  }, { now, scope: publicEvents });
}

const moderationActions = {
  hide: 'hiddenAt', hide_late: 'lateHiddenAt', invalidate: 'invalidatedAt',
  dismiss: 'reportDismissedAt', dismiss_late: 'lateReportDismissedAt',
};
export async function applyReviewModeration(event, row, by, action, reason, session, at) {
  await requireIndependentReview(event, row, by, session);
  const field = moderationActions[action];
  if (row[field]) return { version: event.reviewResultVersion ?? null };
  if (action === 'invalidate' && event.reviewsFinalizedAt && !event.reviewPoolAt) {
    throw fail(409, 'Bu eski sonuçta grup ve kaynak sürümü kaydı bulunmuyor.');
  }
  await Review.updateOne({ _id: row._id }, { $set: { [field]: at },
    $push: { moderation: { action, by, at, reason } } }, { session });
  let version = event.reviewResultVersion ?? null;
  if (action === 'invalidate' && event.reviewsFinalizedAt) {
    version = await freezeResults(event, by, at, reason, session);
    await LiveWritingEvent.updateOne({ _id: event._id }, {
      $set: { reviewResultVersion: version, ...(event.pilotReview && { pilotResultNoticeAt:null, pilotHighlight:null }),
        ...(liveWritingResultExtrasEnabled() && !event.organizationKind && { awardsVersion: version }) }, $inc: { revision: 1 },
    }, { session });
  }
  return { version };
}
export async function moderateLiveWritingReview(id, assignment, by, body) {
  if (!liveEnabled()) throw fail(404, 'Etkinlik bulunamadı.');
  const { action } = body ?? {};
  if (!validRequestId(assignment) || !Object.hasOwn(moderationActions, action)) throw fail(400, 'Geçersiz moderasyon işlemi.');
  const reason = reasonInput(body.reason);
  return mutateEvent(id, async (event, session, at) => {
    const row = await Review.findOne({ event: event._id, assignment }).session(session).lean();
    const hasContent = row && (action === 'hide_late' ? lateFeedbackText(row) : row.recordedAt && (action === 'invalidate' || regularFeedback(row)));
    const dismiss = action === 'dismiss' || action === 'dismiss_late';
    const hasReport = row?.reports?.some(report => report.kind === (action === 'dismiss_late' ? 'late' : 'regular'));
    if (dismiss ? !hasReport : !hasContent) {
      throw fail(404, 'Değerlendirme bulunamadı.');
    }
    return applyReviewModeration(event, row, by, action, reason, session, at);
  }, { scope: publicEvents });
}
