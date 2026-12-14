import Event from '../models/LiveWritingEvent.js';
import { workshopOrganizations } from '../../shared/liveWritingOrganization.js';
import { lockMeetupBetaChange } from './liveWritingMeetupBeta.js';

const invalid = message => Object.assign(new Error(message), { status: 400 });
export const completedMeetups = (session, betaOnly = false) => Event.countDocuments({ organizationKind: 'meetup', parentEvent: null,
  ...(betaOnly && { beta: true }),
  seriesCompletedAt: { $type: 'date' } }).session(session ?? null);

export function parseOrganization(body, previous) {
  const organizationKind = body.organizationKind ?? previous?.organizationKind;
  if (previous && organizationKind !== previous.organizationKind) throw invalid('Organizasyon türü seri numarası ayrıldıktan sonra değiştirilemez.');
  if (!organizationKind) return {};
  if (!Object.hasOwn(workshopOrganizations, organizationKind)) throw invalid('Organizasyon türü geçersiz.');
  const contest = organizationKind === 'contest';
  if (contest && body.type !== 'scored') throw invalid('Yazı yarışmalarında puanlama gereklidir.');
  const flags = Object.fromEntries(Object.entries({ rankingEnabled: contest, trophyEnabled: contest,
    criterionAwardsEnabled: contest, betaExtended: false }).map(([name, fallback]) => {
    if (body[name] !== undefined && typeof body[name] !== 'boolean') throw invalid('Etkinlik tercihleri geçersiz.');
    return [name, body[name] ?? previous?.[name] ?? fallback];
  }));
  if (!contest && (flags.rankingEnabled || flags.trophyEnabled || flags.criterionAwardsEnabled)) {
    throw invalid('Birlikte Yazıyoruz buluşmalarında sıralama ve yarışma ödülleri kapalıdır.');
  }
  if (flags.betaExtended && !previous?.betaExtended) throw invalid('Beta hedefini seri ayarlarından gerekçeli olarak artırın.');
  if ((contest && flags.betaExtended) || (body.type !== 'scored' && (flags.rankingEnabled || flags.trophyEnabled || flags.criterionAwardsEnabled)) ||
      (flags.trophyEnabled && !flags.rankingEnabled)) throw invalid('Puanlama ve ödül seçimlerini kontrol edin.');
  return { organizationKind, ...flags };
}

export function organizationInfo(event) {
  return { organizationKind: event.organizationKind, seriesNumber: event.seriesNumber, parentEvent: event.parentEvent,
    sessionNumber: event.sessionNumber, beta: event.beta, rankingEnabled: event.rankingEnabled, trophyEnabled: event.trophyEnabled,
    criterionAwardsEnabled: event.criterionAwardsEnabled, awardApproval: event.awardApproval, betaExtended: event.betaExtended };
}

export function canAward(event) {
  if (!event.organizationKind) return true;
  return event.organizationKind === 'contest' &&
    (event.trophyEnabled === true || event.criterionAwardsEnabled === true);
}

export async function markSeriesCompleted(event, session, at) {
  if (event.organizationKind !== 'meetup') return;
  await lockMeetupBetaChange(event, session);
  await Event.updateOne({ _id: event.parentEvent ?? event._id, seriesCompletedAt: null },
    { $set: { seriesCompletedAt: at } }, { session, timestamps: false });
}
