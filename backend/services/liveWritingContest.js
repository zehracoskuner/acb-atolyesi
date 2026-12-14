import { randomUUID } from 'node:crypto';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import User from '../models/User.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { activeReviewStatuses, LiveWritingReview as Review, reportReasons } from '../models/LiveWritingReview.js';
import { contestLimits, contestTournamentEnabled, scoringV1 } from '../config/liveWritingEvents.js';
import { humanAccounts } from '../config/accountTypes.js';
import { constructiveReviewNotice } from '../../shared/liveWritingOrganization.js';
import { contestAssignmentChoice, contestCategory, contestScoreRows, contestStanding, validContestReview } from './liveWritingContestPolicy.js';
import { fail, mutateEvent, publicEvents, readParticipationSnapshot, validId, validRequestId } from './liveWritingParticipation.js';
import { pooledTexts } from './liveWritingReviewPool.js';
import { readLeaderboardConsent } from './liveWritingVisibility.js';
import { contentHash } from './liveWritingCatalog.js';
import { reviewContent } from './liveWritingReviews.js';

const key = value => String(value);
const scope = () => ({ ...publicEvents, organizationKind:'contest', contestPolicy:true });
const closed = () => fail(404, 'Topluluk değerlendirmesi mevcut değil.');
const activeCommunity = (event, at) => event.status === 'reviewing' && event.contestCommunityAt && event.reviewEndsAt > at;
const leaseDuration = 20 * 60_000;
export const contestSetting = (event, name) => event.contestSettings?.[name] ?? contestLimits[name].default;

async function contestRows(event, session) {
  const filter = { event:event._id };
  const texts = await Text.find({ ...filter, ...pooledTexts }).select('user anonymousCode reviewGroup contestQualification').session(session).lean();
  const reviews = await Review.find(filter).select('submission reviewer status recordedAt invalidatedAt scores community firstAssignedAt').session(session).lean();
  return { texts, reviews, rows:contestScoreRows(texts,reviews) };
}

export async function classifyContest(event, session, freeze = false) {
  const { rows } = await contestRows(event,session);
  const target = Math.min(5, rows.length-1);
  const members = await Participant.find({ event:event._id, contestCommunityConsent:{ $type:'date' } })
    .select('user leaderboardConsent').session(session).lean();
  const allowed = new Set(members.filter(member => readLeaderboardConsent(member,event).allowed).map(member => key(member.user)));
  const entries = rows.map(({ text,sum,count }) => {
    const category = contestCategory(sum,count,target);
    return { text, category, sum, count, admitted:['A','B','C'].includes(category) && allowed.has(key(text.user)) };
  });
  if (freeze) {
    if (entries.some(row => row.category === 'E')) throw fail(409, 'Bazı metinlerde ilk tur değerlendirmesi eksik. İlk turu yeniden açın veya kupasız bitirin.');
    if (!entries.some(row => row.admitted)) throw fail(409, 'Topluluk turuna uygun ve izinli metin yok. Yarışmayı kupasız tamamlayabilirsiniz.');
    await Text.bulkWrite(entries.map(({ text, ...values }) => ({ updateOne:{ filter:{ _id:text._id }, update:{ $set:{ contestQualification:values } } } })), { session });
  }
  return entries;
}

export async function tournamentResults(event, session) {
  const { texts, rows } = await contestRows(event,session);
  const standing = contestStanding(rows, contestSetting(event,'minimum'),contestSetting(event,'ideal'));
  return { texts, standing, rows:rows.map(row => ({ submission:row.text._id, group:1, reviewCount:row.count,
    scoreMax:5, averageScore:row.count ? row.sum / (4*row.count) : null, achievements:[], reviews:row.accepted,
    limited:row.count < (row.text.contestQualification?.admitted ? standing.minimum : Math.max(1,Math.min(5,texts.length-1))),
    rank:!event.contestWithoutTrophy && event.contestCommunityAt && !['reviewing','review_paused'].includes(event.status) &&
      standing.winners.has(key(row.text._id)) ? 1 : null,
    criterionAverages:scoringV1.criteria.map(({ id },index) => ({ criterion:id, score:row.count ? row.sums[index]/row.count : null })),
  })) };
}

export async function contestDashboard(event, session, at) {
  const { rows, texts, reviews } = await contestRows(event, session);
  const standing = contestStanding(rows,contestSetting(event,'minimum'),contestSetting(event,'ideal'));
  const initial = event.contestCommunityAt ? texts.map(text => ({ text, ...text.contestQualification })) : await classifyContest(event,session);
  const byInitial = new Map(initial.map(row => [key(row.text._id),row]));
  const counts = (event.contestCommunityAt ? standing.qualified : rows).map(row => row.count);
  const initialAssignments = new Map();
  for (const review of reviews) {
    if (review.community && !review.firstAssignedAt) continue;
    const id = key(review.submission);
    initialAssignments.set(id,(initialAssignments.get(id) ?? 0)+1);
  }
  const samples = rows.map(row => ({ code:row.text.anonymousCode, category:byInitial.get(key(row.text._id))?.category,
    assigned:initialAssignments.get(key(row.text._id)) ?? 0, first:byInitial.get(key(row.text._id))?.count ?? 0,
    total:row.count, community:row.communityCount,
    admitted:!!row.text.contestQualification?.admitted, average:row.count ? row.sum/(4*row.count) : null }));
  const standings = standing.qualified.map(row => ({ code:row.text.anonymousCode, count:row.count, average:row.count ? row.sum/(4*row.count) : null,
    winner:event.reviewEndsAt <= at && !['reviewing','review_paused'].includes(event.status) && standing.winners.has(key(row.text._id)) && !event.contestWithoutTrophy }));
  const competitors = await Participant.countDocuments({ event:event._id, status:'confirmed' }).session(session);
  return { competitors, phase:event.contestCommunityAt ? (['reviewing','review_paused'].includes(event.status) ? 'community' : 'final') :
    event.status === 'results_review' ? 'preliminary' : 'initial',
  categories:Object.fromEntries([... 'ABCDE'].map(category => [category,initial.filter(row => row.category === category).length])),
  admitted:initial.filter(row => row.admitted).length, submissions:texts.length,
  minimum:standing.minimum, ideal:standing.ideal, sufficient:standing.sufficient, withoutTrophy:!!event.contestWithoutTrophy,
  distribution:{ min:counts.length ? Math.min(...counts) : null, max:counts.length ? Math.max(...counts) : null,
    average:counts.length ? counts.reduce((sum,count) => sum+count,0)/counts.length : null },
  community:rows.reduce((sum,row) => sum+row.communityCount,0), reachMinimum:standings.filter(row => row.count>=standing.minimum).length,
  reachIdeal:standings.filter(row => row.count>=standing.ideal).length, samples, standings };
}

export async function activeContestNotices(now) {
  if (!contestTournamentEnabled()) return [];
  const events = await Event.find({ ...scope(), deletedAt:null, status:'reviewing', contestCommunityAt:{ $type:'date' }, reviewEndsAt:{ $gt:now } })
    .sort('reviewEndsAt _id').limit(25).select('name seriesNumber eventNumber sessionNumber reviewEndsAt').lean();
  return events.map(event => ({ id:key(event._id), name:event.name, number:event.seriesNumber ?? event.eventNumber,
    sessionNumber:event.sessionNumber ?? 1, endsAt:event.reviewEndsAt }));
}

async function allowedCommunityTexts(event, session) {
  const members = await Participant.find({ event:event._id, contestCommunityConsent:{ $type:'date' } })
    .select('user leaderboardConsent').session(session).lean();
  return Text.find({ event:event._id, 'contestQualification.admitted':true, withdrawnAt:null,
    user:{ $in:members.filter(member => readLeaderboardConsent(member,event).allowed).map(member => member.user) } })
    .select('user').session(session).lean();
}

async function communityTextAllowed(event, submission, reviewer, session) {
  const text = await Text.findOne({ _id:submission, event:event._id, user:{ $ne:reviewer }, 'contestQualification.admitted':true, withdrawnAt:null })
    .select('user').session(session).lean();
  if (!text) return false;
  const member = await Participant.findOne({ event:event._id, user:text.user, contestCommunityConsent:{ $type:'date' } })
    .select('leaderboardConsent').session(session).lean();
  return readLeaderboardConsent(member,event).allowed;
}

function withCommunity(id,user,now,task,readOnly = false) {
  if (!contestTournamentEnabled() || !validId(id)) throw closed();
  const operation = readOnly ? readParticipationSnapshot : mutateEvent;
  return operation(id, async (event,session,at) => {
    if (!activeCommunity(event,at) || !await User.exists({ _id:user, ...humanAccounts, role:{ $ne:'banned' } }).session(session)) throw closed();
    return task(event,session,at);
  }, { scope:scope(), user, now });
}

export function readContestReading(id,user,assignment,now) {
  if (!validRequestId(assignment)) throw closed();
  return withCommunity(id,user,now,async (event,session,at) => {
    const row = await Review.findOne({ event:event._id, reviewer:user, assignment, communityOpen:true,
      communityExpiresAt:{ $gt:at } }).session(session).lean();
    if (!row || !await communityTextAllowed(event,row.submission,user,session)) throw closed();
    return { active:true };
  },true);
}

export function requestContestReading(id,user,body,now) {
  if (body?.noticeVersion !== constructiveReviewNotice.version) throw fail(400,'Yapıcı değerlendirme ilkelerini onaylayın.');
  return withCommunity(id,user,now,async (event,session,at) => {
    const texts = await allowedCommunityTexts(event,session);
    const byId = new Map(texts.map(text => [key(text._id),text]));
    const filter = { event:event._id };
    await Review.updateMany({ ...filter, communityOpen:true, $or:[{ communityExpiresAt:{ $lte:at } },
      { status:{ $nin:activeReviewStatuses } }, { submission:{ $nin:texts.map(text => text._id) } }] },
    { $set:{ communityOpen:false, status:'expired' } },{ session });
    const active = await Review.findOne({ ...filter, reviewer:user, communityOpen:true }).session(session).lean();
    const view = async (row,submission) => {
      const text = await Text.findById(submission).select('submission.text').session(session).lean();
      return { item:{ assignment:row.assignment, text:text.submission.text, expiresAt:row.communityExpiresAt,
        endsAt:event.reviewEndsAt, criteria:scoringV1.criteria.map(({ id,label }) => ({ id,label })) } };
    };
    if (active) return view(active,active.submission);
    const reviews = await Review.find(filter).select('submission reviewer status recordedAt invalidatedAt scores communityOpen').session(session).lean();
    const excluded = new Set(texts.filter(text => key(text.user) === key(user)).map(text => key(text._id)));
    const totals = new Map(texts.map(text => [key(text._id),{ id:text._id, valid:0, reserved:0 }]));
    for (const row of reviews) {
      const current = totals.get(key(row.submission));
      if (!current) continue;
      if (row.recordedAt && key(row.reviewer) === key(user)) excluded.add(key(row.submission));
      if (key(row.reviewer) === key(byId.get(key(row.submission)).user)) continue;
      if (validContestReview(row)) current.valid++;
      if (row.communityOpen) current.reserved++;
    }
    const submission = contestAssignmentChoice([...totals.values()],excluded);
    if (!submission) return { item:null };
    const prior = await Review.findOne({ ...filter, reviewer:user, submission }).session(session).lean();
    const firstAssignedAt = prior?.firstAssignedAt ?? (prior && !prior.community ? prior.assignedAt : null);
    const row = { assignment:randomUUID(), group:1, status:'pending', assignedAt:at, revision:0, community:true, communityOpen:true,
      communityExpiresAt:new Date(Math.min(+event.reviewEndsAt,+at+leaseDuration)), ...(firstAssignedAt && { firstAssignedAt }) };
    await Review.updateOne({ ...filter, reviewer:user, submission }, { $set:row, $unset:{ requestId:1, commandHash:1, scores:1, feedback:1, feedbackParts:1, readingAt:1, invalidatedAt:1 } }, { upsert:true, session });
    return view(row,submission);
  });
}

export function submitContestReading(id,user,assignment,body,now) {
  if (!validRequestId(assignment) || !validRequestId(body?.requestId)) throw fail(400,'Değerlendirme kimliği geçersiz.');
  const content = reviewContent(body,scoringV1,500);
  const hash = contentHash(content);
  return withCommunity(id,user,now,async (event,session,at) => {
    const row = await Review.findOne({ event:event._id, reviewer:user, assignment, community:true }).session(session).lean();
    if (row?.status === 'completed' && row.requestId === body.requestId && row.commandHash === hash) return { saved:true };
    if (!row?.communityOpen || row.communityExpiresAt <= at || !await communityTextAllowed(event,row.submission,user,session)) throw closed();
    await Review.updateOne({ _id:row._id }, { $set:{ ...content, status:'completed', recordedAt:at, communityOpen:false,
      requestId:body.requestId, commandHash:hash }, $inc:{ revision:1 } }, { session });
    return { saved:true };
  });
}

export function reportContestReading(id,user,assignment,body,now) {
  if (!validRequestId(assignment) || !reportReasons.includes(body?.reason)) throw fail(400,'Geçerli bir bildirim nedeni seçin.');
  return withCommunity(id,user,now,async (event,session,at) => {
    const row = await Review.findOne({ event:event._id, reviewer:user, assignment, community:true, communityOpen:true,
      communityExpiresAt:{ $gt:at } }).session(session).lean();
    if (!row || !await communityTextAllowed(event,row.submission,user,session)) throw closed();
    await Review.updateOne({ _id:row._id, 'reports.kind':{ $ne:'text' } }, { $push:{ reports:{ kind:'text', reason:body.reason, at } } }, { session });
    return { reported:true };
  });
}

export function withdrawContestReadingConsent(id,user) {
  return mutateEvent(id,async (event,session) => {
    const result = await Participant.updateOne({ event:event._id, user }, { $unset:{ contestCommunityConsent:1 } }, { session });
    if (!result.matchedCount) throw closed();
    return { allowed:false };
  }, { user, scope:scope() });
}
