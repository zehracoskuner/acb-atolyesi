import User from '../models/User.js';
import { minimumRankedReviewCount, reviewTarget } from '../config/liveWritingEvents.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review, LiveWritingResult as Result, LiveWritingResultVersion as Version,
  LiveWritingReviewSignal as Signal } from '../models/LiveWritingReview.js';
import { auditLiveWritingAccess } from './liveWritingAdminAccess.js';
import { fail, readParticipationSnapshot } from './liveWritingParticipation.js';
import { pooledTexts } from './liveWritingReviewPool.js';
import { pilotFeaturedCandidate, pilotReviewCoverage, reviewResultRows, reviewAdminActions } from './liveWritingReviewResults.js';
import { reviewDeadline } from './liveWritingReviews.js';
import { lateFeedbackText, regularFeedback, reviewScores, reviewStatus, scoreRules } from './liveWritingReviews.js';
import { liveEnabled, liveSetting, refreshLiveEvent } from './liveWritingTimeline.js';
import { readVisibility } from './liveWritingVisibility.js';
import { requireArchiveScope } from './liveWritingStaffAccess.js';
import { awardKinds } from './liveWritingAchievementRecords.js';
import { achievementDisplay } from '../config/liveWritingAchievements.js';
import { contestDashboard } from './liveWritingContest.js';

const key = value => String(value);
const pageSize = 15;
const views = ['groups', 'statistics', 'assignments', 'moderation', 'signals', 'preview'];
const paging = (items, page, more) => ({ items, page, nextPage: more ? page + 1 : null });
const slicePage = (rows, page) => paging(rows.slice((page - 1) * pageSize, page * pageSize), page, rows.length > page * pageSize);

function targetStats(texts, reviews, event) {
  const incoming = Map.groupBy(reviews, row => key(row.submission));
  const groups = Map.groupBy(texts, row => row.reviewGroup);
  return texts.map(row => {
    const assignments = incoming.get(key(row._id)) ?? [];
    const count = assignments.filter(item => item.recordedAt && !item.invalidatedAt).length;
    const groupSize = groups.get(row.reviewGroup).length;
    const target = Math.min(groupSize - 1, reviewTarget(event));
    return { code: row.anonymousCode, group: row.reviewGroup, target, count, missing: Math.max(0, target - count),
      extra: assignments.filter(item => item.extraReason).length,
      limited: !!scoreRules(event) && count < Math.max(minimumRankedReviewCount, liveSetting(event, 'minRankingReviews')) };
  });
}

export function reviewPatterns(reviews, texts, scoring) {
  const flags = [];
  const owners = new Map(texts.map(text => [key(text._id), key(text.user)]));
  const complete = reviews.filter(row => row.recordedAt);
  const directions = new Set(complete.map(row => `${row.reviewer}:${owners.get(key(row.submission))}`));
  for (const [actor, rows] of Map.groupBy(complete, row => key(row.reviewer))) {
    const add = (kind, count) => flags.push({ actor, kind, count });
    if (scoring && rows.length >= 3) {
      for (const [kind, value] of [['minimum', scoring.minScore], ['maximum', scoring.maxScore]]) {
        if (rows.every(row => row.scores?.length === scoring.criteria.length && row.scores.every(score => score.score === value))) add(kind, rows.length);
      }
    }
    const times = rows.map(row => +row.recordedAt).sort((left, right) => left - right);
    const fast = times.some((time, index) => index >= 2 && time - times[index - 2] <= 10_000);
    if (fast) add('rapid', rows.length);
    const mutual = rows.filter(row => directions.has(`${owners.get(key(row.submission))}:${actor}`)).length;
    if (mutual >= 2) add('reciprocal', mutual);
    const repeated = Map.groupBy(rows.filter(row => regularFeedback(row).trim()), row => regularFeedback(row).trim().normalize('NFKC').toLocaleLowerCase('tr').replace(/\s+/g, ' '));
    for (const matches of repeated.values()) {
      if (matches.length >= 2) add('repeated_feedback', matches.length);
    }
  }
  return flags;
}

async function names(ids, session) {
  const users = await User.find({ _id: { $in: ids } }).select('kullaniciAdi').session(session).lean();
  const byId = new Map(users.map(user => [key(user._id), user.kullaniciAdi]));
  return id => ({ id: key(id), username: byId.get(key(id)) ?? null });
}

async function assignmentPage(event, admin, view, page, group, session) {
  const filter = { event: event._id, ...(group && { group }) };
  if (view === 'moderation') filter.$or = [{ 'reports.0': { $exists: true } }, { 'moderation.0': { $exists: true } },
    { 'lateFeedback.recordedAt': { $type: 'date' } }];
  const all = await Review.find(filter).sort('_id').skip((page - 1) * pageSize).limit(pageSize + 1).session(session).lean();
  const rows = all.slice(0, pageSize);
  const texts = await LiveWritingText.find({ event: event._id, _id: { $in: rows.map(row => row.submission) } })
    .select('user anonymousCode reviewGroup').session(session).lean();
  const byText = new Map(texts.map(row => [key(row._id), row]));
  const ids = [...new Set([...rows.map(row => row.reviewer), ...texts.map(row => row.user)].map(key))];
  const accounts = await names(ids, session);
  const members = await Participant.find({ event: event._id, user: { $in: ids } }).select('user visibility').session(session).lean();
  const visibility = new Map(members.map(member => [key(member.user), readVisibility(member)]));
  const items = rows.map(row => {
    const text = byText.get(key(row.submission));
    const scores = row.recordedAt ? reviewScores(row) : [];
    return { assignment: row.assignment, code: text?.anonymousCode, group: row.group ?? text?.reviewGroup,
      author: text && accounts(text.user), reviewer: accounts(row.reviewer),
      authorVisibility: text && visibility.get(key(text.user))?.text, feedbackVisibility: visibility.get(key(row.reviewer))?.feedback,
      status: reviewStatus(row), assignedAt: row.assignedAt, recordedAt: row.recordedAt,
      extraReason: row.extraReason, scores, total: scores.length ? scores.reduce((sum, item) => sum + item.score, 0) : null,
      feedback: row.recordedAt ? regularFeedback(row) : undefined, feedbackParts: row.recordedAt ? row.feedbackParts : undefined,
      lateFeedback: lateFeedbackText(row) || undefined, lateFeedbackParts: row.lateFeedback?.parts, lateAt: row.lateFeedback?.recordedAt,
      hidden: !!row.hiddenAt, lateHidden: !!row.lateHiddenAt, invalid: !!row.invalidatedAt, reports: row.reports, moderation: row.moderation,
      reportDismissed: !!row.reportDismissedAt, lateReportDismissed: !!row.lateReportDismissedAt };
  });
  await auditLiveWritingAccess(event._id, admin, 'evaluation_records', page, ids, session);
  return paging(items, page, all.length > pageSize);
}

export async function readAdminLiveWritingEvaluation(id, admin, { view, page, group, version }) {
  if (!views.includes(view)) throw fail(400, 'Geçersiz değerlendirme görünümü.');
  if (liveEnabled()) await refreshLiveEvent(id);
  return readParticipationSnapshot(id, async (event, session, at) => {
    if (['assignments','moderation','signals'].includes(view)) await requireArchiveScope(event, admin, session);
    const filter = { event: event._id };
    const [forView, summary] = await (async () => {
      const totals = await Review.aggregate([{ $match: filter }, { $group: {
        _id: null, assigned: { $sum: 1 }, complete: { $sum: { $cond: [{ $ne: [{ $ifNull: ['$recordedAt', null] }, null] }, 1, 0] } },
        extra: { $sum: { $cond: [{ $ifNull: ['$extraReason', false] }, 1, 0] } },
        late: { $sum: { $cond: [{ $ifNull: ['$lateFeedback.recordedAt', false] }, 1, 0] } },
        invalid: { $sum: { $cond: [{ $ifNull: ['$invalidatedAt', false] }, 1, 0] } },
        reports: { $sum: { $add: [
          { $cond: [{ $and: [{ $in: ['regular', { $ifNull: ['$reports.kind', []] }] },
            { $not: [{ $or: ['$hiddenAt', '$invalidatedAt', '$reportDismissedAt'] }] }] }, 1, 0] },
          { $cond: [{ $and: [{ $in: ['late', { $ifNull: ['$reports.kind', []] }] },
            { $not: [{ $or: ['$lateHiddenAt', '$lateReportDismissedAt'] }] }] }, 1, 0] },
          { $cond: [{ $and: [{ $in: ['text', { $ifNull: ['$reports.kind', []] }] },
            { $not: [{ $ifNull: ['$textReportDismissedAt', false] }] }] }, 1, 0] },
        ] } },
      } }]).session(session);
      const validTexts = await LiveWritingText.countDocuments({ ...filter, ...pooledTexts }).session(session);
      const versions = version || event.reviewResultVersion ? await Version.find(filter).select('version approvedAt publishedAt reason rulesVersion scoringVersion minReviews')
        .sort({ version: -1 }).limit(15).session(session).lean() : [];
      let data;
      if (view === 'assignments' || view === 'moderation') data = await assignmentPage(event, admin, view, page, group, session);
      else if (view === 'preview') {
        const selected = version ?? event.reviewResultVersion;
        let rows, texts, hasMore;
        if (selected) {
          if (!await Version.exists({ ...filter, version: selected }).session(session)) throw fail(404, 'Sonuç sürümü bulunamadı.');
          rows = await Result.find({ ...filter, version: selected, ...(group && { group }) })
            .sort({ group: 1, orderRank: 1, submission: 1 }).skip((page - 1) * pageSize).limit(pageSize + 1).session(session).lean();
          texts = await LiveWritingText.find({ ...filter, _id: { $in: rows.map(row => row.submission) } })
            .select('anonymousCode').session(session).lean();
          hasMore = rows.length > pageSize;
        } else ({ rows, texts } = await reviewResultRows(event, session));
        const codes = new Map(texts.map(row => [key(row._id), row.anonymousCode]));
        const minimum = versions.find(row => row.version === selected)?.minReviews ?? liveSetting(event, 'minRankingReviews');
        const display = rows.filter(row => !group || row.group === group).sort((a, b) =>
          a.group - b.group || (a.rank ?? Infinity) - (b.rank ?? Infinity)).map(row => ({
          code: codes.get(key(row.submission)), group: row.group, rank: row.rank, averageScore: row.averageScore,
          reviewCount: row.reviewCount, limited: row.limited, criterionAverages: row.criterionAverages, achievements: row.achievements,
          ...(event.organizationKind === 'contest' && { awardCandidates: awardKinds(row, minimum, event)
            .map(kind => achievementDisplay(event, kind, row.group).title) }),
        }));
        data = selected ? paging(display.slice(0, pageSize), page, hasMore) : slicePage(display, page);
      } else {
        const texts = await LiveWritingText.find({ ...filter, ...pooledTexts }).select('user anonymousCode reviewGroup')
          .sort('reviewGroup anonymousCode').session(session).lean();
        const reviews = await Review.find(filter).select('submission reviewer recordedAt status invalidatedAt extraReason' +
          (view === 'signals' ? ' feedback feedbackParts scores' : '')).session(session).lean();
        const stats = targetStats(texts, reviews, event);
        if (view === 'groups') {
          data = slicePage([...Map.groupBy(stats, row => row.group)].map(([groupId, members]) => ({
            group: groupId, members: members.length, target: members[0].target,
            complete: members.reduce((sum, row) => sum + row.count, 0), missing: members.reduce((sum, row) => sum + row.missing, 0),
          })), page);
        } else if (view === 'statistics') data = slicePage(stats.filter(row => !group || row.group === group), page);
        else {
          const audit = await Signal.find(filter).sort('_id').session(session).lean();
          data = slicePage([...audit, ...reviewPatterns(reviews, texts, scoreRules(event))], page);
          const ids = data.items.map(row => key(row.actor));
          const accounts = await names(ids, session);
          data.items = data.items.map(row => ({ actor: accounts(row.actor), kind: row.kind, count: row.count, at: row.at }));
          await auditLiveWritingAccess(event._id, admin, 'evaluation_records', page, ids, session);
        }
      }
      const { _id, ...counts } = totals[0] ?? {};
      return [data, { validTexts, groupCount: event.reviewGroupCount ?? 0, ...counts, versions }];
    })();
    const pilotStats = event.pilotReview ? await readPilotStats(event, summary.validTexts, session) : undefined;
    let closing;
    let highlight;
    if (event.pilotReview && event.reviewPoolAt) {
      const computed = await reviewResultRows(event, session);
      closing = pilotReviewCoverage(computed);
      const validIds = computed.rows.flatMap(row => row.reviews);
      closing.volunteer = await Review.countDocuments({ ...filter, _id:{ $in:validIds }, extraReason:{ $type:'string' } }).session(session);
      closing.ongoing = await Review.countDocuments({ ...filter, status:{ $in:['pending','reading','draft'] }, invalidatedAt:null }).session(session);
      closing.inProgress = await Review.countDocuments({ ...filter, status:{ $in:['reading','draft'] }, invalidatedAt:null }).session(session);
      try {
        await requireArchiveScope(event, admin, session);
        highlight = await pilotFeaturedCandidate(event, computed, session);
      } catch (error) { if (error.status !== 403) throw error; }
      closing.coverage = closing.coverage.map(({ code,count,target }) => ({ code,count,target }));
    }
    let tournament;
    if (event.contestPolicy) {
      await requireArchiveScope(event,admin,session);
      tournament = await contestDashboard(event,session,at);
    }
    return { ...forView, ...summary, pilotStats, tournament, reviewHoldAt: event.reviewHoldAt, revision: event.revision, phase: event.status, serverTime: at,
      deadline: reviewDeadline(event), closing, highlight, pausedAt: event.reviewPausedAt, publishedVersion: event.resultsPublication?.version ?? null,
      actions: liveEnabled() ? reviewAdminActions(event, at) : [] };
  });
}

async function readPilotStats(event, validTexts, session) {
  const filter = { event: event._id };
  const [people] = await Participant.aggregate([{ $match: filter }, { $group: { _id: null,
    applied: { $sum: 1 }, confirmed: { $sum: { $cond: [{ $eq: ['$status','confirmed'] }, 1, 0] } },
    attended: { $sum: { $cond: [{ $eq: [{ $type: '$attendance.at' }, 'date'] }, 1, 0] } },
    returned: { $sum: { $cond: [{ $eq: [{ $type: '$reviewReturnedAt' }, 'date'] }, 1, 0] } },
  } }]).session(session);
  const byReviewer = await Review.aggregate([{ $match: { ...filter, extraReason: null, status: { $ne: 'cancelled' } } },
    { $group: { _id: '$reviewer', required: { $sum: 1 }, complete: { $sum: { $cond: [
      { $and: [{ $eq: ['$status','completed'] }, { $eq: [{ $type: '$recordedAt' },'date'] },
        { $ne: [{ $type: '$invalidatedAt' }, 'date'] }] }, 1, 0] } } } }]).session(session);
  return { capacity: event.settings.totalCapacity, applied: people?.applied ?? 0, confirmed: people?.confirmed ?? 0,
    attended: people?.attended ?? 0, returned: people?.returned ?? 0, validTexts,
    assigned: byReviewer.length, finished: byReviewer.filter(row => row.required === row.complete).length };
}
