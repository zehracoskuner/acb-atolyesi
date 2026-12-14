import { createHmac } from 'node:crypto';
import Event from '../models/LiveWritingEvent.js';
import Achievement from '../models/LiveWritingAchievement.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingResult as Result } from '../models/LiveWritingReview.js';
import { minimumRankedReviewCount } from '../config/liveWritingEvents.js';
import { auditLiveWritingAccess } from './liveWritingAdminAccess.js';
import { requireArchiveScope } from './liveWritingStaffAccess.js';
import { eventSelect, fail, missing, mutateEvent, publicEvents, readParticipationSnapshot } from './liveWritingParticipation.js';
import { liveWritingEventLabel } from './liveWritingNumbers.js';
import { liveWritingUsernames } from './liveWritingPrivacy.js';
import { currentOfficialPublication, leaderboardConsent, publicationNoticeVersion, publishedResultsScope,
  readLeaderboardConsent, readVisibility, resultsArePublished } from './liveWritingVisibility.js';
import { contestTournamentEnabled } from '../config/liveWritingEvents.js';
import { achievementDisplay } from '../config/liveWritingAchievements.js';

export async function changeLeaderboardConsent(id, user, body) {
  if (typeof body?.allowed !== 'boolean' || Object.keys(body).some(key => !['allowed','publicationNoticeVersion'].includes(key))) throw fail(400, 'Etkinlik yayım izni geçersiz.');
  return mutateEvent(id, async (event, session, at) => {
    const filter = { event: event._id, user };
    const member = await Participant.findOne(filter).select('leaderboardConsent').session(session).lean();
    if (!member) throw missing();
    const current = readLeaderboardConsent(member, event);
    if (body.allowed && event.organizationKind && body.publicationNoticeVersion !== publicationNoticeVersion(event)) {
      throw fail(400, 'Güncel etkinlik yayım iznini onaylayın.');
    }
    if (current.allowed === body.allowed && current.changedAt) return current;
    if (body.allowed && event.leaderboardPublication?.publishedAt) throw fail(409, 'Lider tablosu yayımlandıktan sonra paylaşımı yalnızca kaldırabilirsiniz.');
    const consent = leaderboardConsent(body.allowed, at, publicationNoticeVersion(event));
    await Participant.updateOne(filter, { $set: { leaderboardConsent: consent } }, { session });
    if (!body.allowed && event.pilotHighlight?.submission && await Text.exists({ _id:event.pilotHighlight.submission, ...filter }).session(session)) {
      await Event.updateOne({ _id:event._id }, { $unset:{ pilotHighlight:1 } }, { session });
    }
    return consent;
  }, { scope: publicEvents, user });
}

const rankRows = (event, version, session, preview) => Result.find({ event: event._id, version,
  ...(!(event.organizationKind === 'meetup' || (event.organizationKind && event.rankingEnabled === false)) && {
    ...(event.contestPolicy ? { rank:1 } : { reviewCount:{ $gte:minimumRankedReviewCount }, rank:{ $gte:1, ...(!preview && { $lte:3 }) } }),
  }) })
  .select('submission group rank averageScore criterionAverages reviewCount').sort('group rank _id').session(session).lean();

async function entries(event, version, session, preview = false) {
  const rows = await rankRows(event, version, session, preview);
  const texts = await Text.find({ event: event._id, _id: { $in: rows.map(row => row.submission) } })
    .select('user anonymousCode submission.text withdrawnAt').session(session).lean();
  const subjects = texts.map(text => text.user);
  const people = await Participant.find({ event: event._id, user: { $in: subjects } }).select('user visibility leaderboardConsent').session(session).lean();
  const memberByUser = new Map(people.map(row => [String(row.user), row]));
  const textById = new Map(texts.map(row => [String(row._id), row]));
  const usernames = await liveWritingUsernames(subjects, session);
  const items = rows.map(row => {
    const text = textById.get(String(row.submission));
    const member = memberByUser.get(String(text?.user));
    const username = usernames.get(String(text?.user));
    const consent = readLeaderboardConsent(member, event);
    const author = readVisibility(member).text === 'username' && username ? { username } : null;
    const placement = event.organizationKind === 'meetup' ? {} : { group: row.group, rank: row.rank };
    const scores = { averageScore: row.averageScore, criterionAverages: row.criterionAverages, reviewCount: row.reviewCount };
    const share = consent.allowed && !!username && !!text?.submission?.text && !text.withdrawnAt;
    const entry = share ? { ...placement, ...(!event.organizationKind && scores), text: text.submission.text, author }
      : { ...placement, message: 'Yazar paylaşım yapmayı tercih etmedi.' };
    return { rowId: row._id, code: text?.anonymousCode, entry: !share && (event.organizationKind === 'meetup' || event.rankingEnabled === false) ? null : entry,
      preview: { ...placement, ...scores, consent, author, publishedEntry: row.rank == null ? (share ? entry : null) : row.rank <= 3 ? entry : null } };
  });
  return { items, subjects };
}

const officialEventDetails = event => ({ id: String(event._id), eventNumber: event.eventNumber, name: event.name,
  title: liveWritingEventLabel(event), startsAt: event.startsAt, timeZone: event.timeZone, number: event.sessionNumber ?? 1,
  ...(event.contestPolicy && { tournament:true }) });
const officialRef = (event, version, code) => createHmac('sha256', process.env.JWT_SECRET)
  .update(`workshop-official:${event._id}:${version}:${code}`).digest('hex');

async function officialSessions(event, session) {
  const root = event.parentEvent ?? event._id;
  const events = await Event.find({ ...publishedResultsScope, deletedAt: null, organizationKind: 'contest',
    $or: [{ _id: root }, { parentEvent: root }], 'leaderboardPublication.publishedAt': { $type: 'date' },
  }).select('name eventNumber seriesNumber startsAt timeZone sessionNumber parentEvent status reviewsFinalizedAt resultsPublication reviewResultVersion leaderboardPublication contestPolicy')
    .sort('sessionNumber startsAt').session(session).lean();
  return events.filter(row => (!row.contestPolicy || contestTournamentEnabled()) && currentOfficialPublication(row)).map(officialEventDetails);
}

export async function readLeaderboard(id, summary = false) {
  return readParticipationSnapshot(id, async (event, session) => {
    if (event.organizationKind === 'meetup' && event.beta !== false) throw missing();
    if (summary && event.organizationKind !== 'contest') throw missing();
    const publication = currentOfficialPublication(event);
    if (!publication) {
      if (!summary) throw missing();
      const sessions = await officialSessions(event, session);
      if (!sessions.length) throw missing();
      return { event: officialEventDetails(event), sessions, groups: [] };
    }
    const { items } = await entries(event, publication.version, session);
    if (summary) {
      const eligible = items.filter(item => item.entry?.text);
      const trophies = event.awardApproval?.version === publication.version ? await Achievement.find({
        event: event._id, version: publication.version, valid: true, kind: { $in: ['rank_1', 'rank_2', 'rank_3'] },
        result: { $in: eligible.map(item => item.rowId) },
      }).select('result group kind').session(session).lean() : [];
      const awards = new Map(trophies.map(row => [String(row.result), achievementDisplay(event, row.kind, row.group).trophy]));
      const groups = Map.groupBy(items.filter(item => item.entry), item => item.entry.group);
      return { event: officialEventDetails(event), sessions: await officialSessions(event, session),
        version: publication.version, publishedAt: publication.publishedAt,
        ...(event.contestPolicy && event.contestWithoutTrophy && { withoutTrophy:true }),
        groups: [...groups].map(([number, rows]) => {
          const places = Map.groupBy(rows, row => row.entry.rank);
          return { number, items: rows.map(({ entry, rowId, code }) => {
            const tied = entry.rank != null && places.get(entry.rank).length > 1;
            const placement = entry.rank == null ? {} : { rank: entry.rank, ...(tied && { tied }) };
            if (!entry.text || !code) return { ...placement, message: 'Yazar paylaşım yapmayı tercih etmedi.' };
            const trophy = awards.get(String(rowId));
            return { ...placement, author: entry.author, ...(trophy && { trophy }), ref: officialRef(event, publication.version, code) };
          }) };
        }),
      };
    }
    return { event: { id, eventNumber: event.eventNumber, name: event.name, title: liveWritingEventLabel(event),
      exerciseTitle: event.exercise?.title ?? null, groupCount: event.reviewGroupCount ?? 0 },
    publishedAt: publication.publishedAt, version: publication.version, items: items.map(row => row.entry).filter(Boolean) };
  }, { scope: summary ? { ...publicEvents, organizationKind: 'contest' } : publishedResultsScope });
}

export function readOfficialWorkshopText(id, ref) {
  if (!/^[a-f\d]{64}$/.test(ref)) throw missing();
  return readParticipationSnapshot(id, async (event, session) => {
    const publication = currentOfficialPublication(event);
    if (!publication || event.organizationKind !== 'contest') throw missing();
    const { items } = await entries(event, publication.version, session);
    const match = items.find(item => item.entry?.text && item.code && officialRef(event, publication.version, item.code) === ref);
    if (!match) throw missing();
    return { event: officialEventDetails(event), text: match.entry.text, author: match.entry.author };
  }, { scope: publishedResultsScope });
}

export async function previewLeaderboard(id, admin) {
  return readParticipationSnapshot(id, async (event, session) => {
    await requireArchiveScope(event, admin, session);
    if (event.organizationKind === 'meetup' && event.beta !== false) throw missing();
    if (!event.reviewResultVersion) throw missing();
    const { items, subjects } = await entries(event, event.reviewResultVersion, session, true);
    await auditLiveWritingAccess(event._id, admin, 'evaluation_records', 1, subjects, session);
    return { revision: event.revision, version: event.reviewResultVersion,
      publishedVersion: event.leaderboardPublication?.version ?? null, items: items.map(row => row.preview) };
  }, { scope: publicEvents });
}

export async function publishLeaderboard(id, admin, body) {
  if (!Number.isSafeInteger(body?.revision) || body.revision < 0) throw fail(400, 'Geçerli bir kayıt sürümü gerekli.');
  return mutateEvent(id, async (event, session, at) => {
    if (event.organizationKind === 'meetup' && event.beta !== false) throw fail(409, 'Beta buluşmalarında resmî sonuç yayımı kapalıdır.');
    if (event.contestPolicy && !contestTournamentEnabled()) throw missing();
    if (event.organizationKind) await requireArchiveScope(event, admin, session);
    const version = event.reviewResultVersion;
    if (!version || !resultsArePublished(event) || event.resultsPublication.version !== version) throw fail(409, 'Önce güncel kişisel sonuçları açıklayın.');
    if (event.leaderboardPublication?.version === version) return { version, publishedAt: event.leaderboardPublication.publishedAt };
    if (event.revision !== body.revision) throw fail(409, 'Etkinliğin kayıt sürümü değişti.');
    const { items, subjects } = await entries(event, version, session);
    if (!items.some(row => row.entry) && !(event.contestPolicy && event.contestWithoutTrophy)) throw fail(409, 'Yayımlanabilir bir etkinlik kaydı bulunamadı.');
    await auditLiveWritingAccess(event._id, admin, 'publish_leaderboard', 1, subjects, session);
    await Event.updateOne({ _id: event._id }, { $set: { leaderboardPublication: { version, publishedAt: at, publishedBy: admin },
      ...(event.contestPolicy && { contestResultDelivery:{ at, done:false, version } }) },
      $inc: { revision: 1 } }, { session });
    return { version, publishedAt: at };
  }, { scope: publicEvents, project: eventSelect });
}
