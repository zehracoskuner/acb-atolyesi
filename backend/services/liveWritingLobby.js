import Event from '../models/LiveWritingEvent.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import Text from '../models/LiveWritingText.js';
import { liveWritingResultExtrasEnabled, scoringV1 } from '../config/liveWritingEvents.js';
import { canCheckIn, fail, ownParticipation, publicEvents, readParticipationSnapshot, scheduleVersion, validId } from './liveWritingParticipation.js';
import { gatheringClosesAt, gatheringOpensAt } from './liveWritingSchedule.js';
import { liveSetting, refreshLiveEvent } from './liveWritingTimeline.js';
import { publicExercise } from './liveWritingCatalog.js';
import { currentOfficialPublication, readLeaderboardConsent, resultsArePublished } from './liveWritingVisibility.js';
import { defaultWorkshopWelcome, workshopPilotRules } from '../../shared/liveWritingOrganization.js';

const roomPhases = ['approved', 'gathering', 'writing', 'writing_paused'];
const writingAccessPhases = ['writing','writing_paused','submission','reviewing','review_paused','review_complete','results_review','results_published','completed'];
const missing = () => fail(404, 'Bu katılım kaydı bulunamadı veya artık erişilebilir değil.');
const participantScope = (event, user) => event.organizationKind && !event.parentEvent
  ? { user, seriesEvent: event._id } : { user, event: event._id };
const slotDetails = event => ({ id:String(event._id), number:event.sessionNumber ?? 1, startsAt:event.startsAt,
  timeZone:event.timeZone, writingMinutes:liveSetting(event,'writingMinutes'), reviewMinutes:liveSetting(event,'reviewMinutes') });

export const workshopWritingReady = (event, member, at) => event.status === 'writing' && event.writingEndsAt > at &&
  !!event.approvedAt && member.status === 'confirmed' && !!member.attendance?.at;

export async function readWorkshopLobby(id, user, visitRoom = false, now) {
  if (!validId(id)) throw missing();
  const requested = await Event.findOne({ _id:id, deletedAt:null, ...publicEvents }).select('organizationKind parentEvent').lean();
  if (!requested) throw missing();
  const own = await Participant.findOne(participantScope(requested, user)).select('event').lean();
  if (!own) throw missing();
  const targetId = String(own.event);
  await refreshLiveEvent(targetId, now);
  return readParticipationSnapshot(targetId, async (event, session, at) => {
    const row = await Participant.findOne({ event:event._id, user }).session(session).lean();
    if (!row) {
      if (requested.organizationKind && !requested.parentEvent) throw fail(409, 'Oturumun değişti. Güncel katılım bilgileri alınıyor.');
      throw missing();
    }
    const details = await ownParticipation(event, row, session, at, false);
    const eligible = row.status === 'confirmed' && !!event.approvedAt && roomPhases.includes(event.status);
    const attendance = row.attendance?.at ? row.attendance : null;
    const checkInOpen = canCheckIn(event, row, at);
    const admitted = eligible && !!attendance;
    if (visitRoom && admitted && (!row.roomEnteredAt || !(row.lastSeenAt > new Date(+at - 12_000)))) {
      await Participant.updateOne({ _id:row._id, event:event._id, status:'confirmed' }, {
        $max:{ lastSeenAt:at }, $min:{ roomEnteredAt:at },
      }, { session });
    }

    const root = event.parentEvent ?? event._id;
    const canSwitch = details.canWithdraw || (event.status === 'cancelled' && !event.writingStartedAt && row.status !== 'withdrawn');
    const options = event.organizationKind && canSwitch && !attendance ? await Event.find({
      $or:[{ _id:root }, { parentEvent:root }], _id:{ $ne:event._id }, approvedAt:{ $type:'date' },
      ...publicEvents, deletedAt:null, startsAt:{ $gt:at }, status:{ $in:['approved','gathering'] },
    }).select('sessionNumber startsAt timeZone settings.writingMinutes settings.reviewMinutes').sort('startsAt').limit(20).session(session).lean() : [];
    const previous = row.previousSession ?? (event.postponedFromStartsAt
      ? { startsAt:event.postponedFromStartsAt, timeZone:event.publicScheduleChange?.previousTimeZone ?? event.timeZone } : null);
    const reviewAccess = ['reviewing','review_paused'].includes(event.status) && row.status === 'confirmed' && !!attendance &&
      !!await Review.exists({ event:event._id, reviewer:user, status:{ $in:['pending','reading','draft','completed','expired'] } }).session(session);
    const hasPersonalResult = !!event.organizationKind && row.status === 'confirmed' && !!attendance && resultsArePublished(event) &&
      event.resultsPublication?.version === event.reviewResultVersion &&
      !!await Text.exists({ event:event._id, user, withdrawnAt:null, invalidAt:null, reviewGroup:{ $type:'number' }, 'submission.text':{ $type:'string' } }).session(session);
    return {
      id, rootId:String(root), name:event.name, eventNumber:event.eventNumber, organizationKind:event.organizationKind,
      seriesNumber:event.seriesNumber, beta:!!event.beta, type:event.type, status:event.status, approved:!!event.approvedAt,
      serverTime:at.toISOString(), revision:event.revision, scheduleVersion:scheduleVersion(event),
      schedule:slotDetails(event), assigned:!['waitlisted','withdrawn'].includes(row.status),
      ...(event.automaticFlow && { automaticFlow: true }),
      ...(event.organizationKind && eligible && event.status === 'gathering' && +at >= +event.startsAt - 5 * 60_000 && {
        exerciseTitle: event.exercise?.title,
      }),
      previousSchedule:previous ?? null, scheduleNote:event.publicScheduleChange?.reason || null,
      rankingEnabled:event.rankingEnabled === true, trophyEnabled:event.trophyEnabled === true, reviewAccess, hasPersonalResult,
      publicationAllowed: readLeaderboardConsent(row, event).allowed,
      ...(event.contestPolicy && { contestCommunityAllowed:!!row.contestCommunityConsent }),
      ...(event.organizationKind === 'contest' && liveWritingResultExtrasEnabled() && currentOfficialPublication(event) && { officialPublished: true }),
      criterionAwardsEnabled:event.criterionAwardsEnabled === true,
      criteria:event.organizationKind === 'contest' ? (event.scoring ?? scoringV1).criteria.map(({ label }) => label) : [],
      participation:{ status:row.status, attendance, canConfirm:details.canConfirm, canWithdraw:details.canWithdraw,
        confirmationDeadline:details.confirmationDeadline, offer:details.offer, canDecline:details.canDecline,
        declined:!!row.declinedSessionAt, requestedSession:details.requestedSession,
        recentlyApplied:+at - +row.requestedAt < 60_000 },
      options:options.map(slotDetails),
      room:{ opensAt:event.gatheringOpenedAt ?? gatheringOpensAt(event), closesAt:gatheringClosesAt(event),
        checkInOpen, admitted, writingReady:workshopWritingReady(event,row,at),
        writingAccess:row.status === 'confirmed' && !!(attendance && event.approvedAt && event.writingStartedAt) && writingAccessPhases.includes(event.status),
        writingEndsAt:event.writingEndsAt ?? null },
      exercise:eligible ? publicExercise(event) : null,
      ...(admitted && ['approved','gathering'].includes(event.status) && { lobbyAnnouncement:event.lobbyAnnouncement }),
      technicalNotice:event.technicalNotice?.message, ...(event.technicalEnd && { technicalEnd:'Oturum teknik bir aksaklık nedeniyle sonlandırıldı.' }),
      ...(eligible && event.organizationKind === 'meetup' && {
        welcomeMessage: event.welcomeMessage ?? defaultWorkshopWelcome, workshopRules: workshopPilotRules,
      }),
    };
  }, { scope:publicEvents, project:'-history', now });
}

export async function recentCancelledWorkshop(user, now = new Date()) {
  if (!validId(user)) return null;
  const since = new Date(+now - 48 * 60 * 60_000);
  const [latest] = await Participant.aggregate([
    { $match:{ user:Participant.schema.path('user').cast(user), status:{ $ne:'withdrawn' } } },
    { $lookup:{ from:Event.collection.name, localField:'event', foreignField:'_id', as:'slot',
      pipeline:[{ $match:{ ...publicEvents, deletedAt:null, status:'cancelled', updatedAt:{ $gte:since } } },
        { $project:{ updatedAt:1 } }] } },
    { $unwind:'$slot' }, { $sort:{ 'slot.updatedAt':-1 } }, { $limit:1 }, { $project:{ event:1 } },
  ]);
  return latest ? String(latest.event) : null;
}
