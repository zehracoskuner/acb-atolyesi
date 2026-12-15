import { liveWritingDefaultVisibility, liveWritingVisibility, liveWritingLeaderboardNotice } from '../../shared/liveWritingPrivacy.js';
import { workshopPublicationNotice } from '../../shared/liveWritingOrganization.js';
import { contestTournamentEnabled } from '../config/liveWritingEvents.js';

export const publicationNoticeVersion = event => event?.organizationKind ? workshopPublicationNotice.version : liveWritingLeaderboardNotice.version;
export const leaderboardConsent = (allowed, changedAt, version = liveWritingLeaderboardNotice.version) => ({ allowed, changedAt, noticeVersion: version });

export function readLeaderboardConsent(row, event) {
  const consent = row?.leaderboardConsent;
  const current = event ? consent?.noticeVersion === publicationNoticeVersion(event) :
    [liveWritingLeaderboardNotice.version, workshopPublicationNotice.version].includes(consent?.noticeVersion);
  return { allowed: consent?.allowed === true && !!consent.changedAt && current,
    changedAt: consent?.changedAt ?? null, noticeVersion: consent?.noticeVersion ?? null };
}

export function readVisibility(row) {
  const visibility = row?.visibility;
  return {
    text: visibility?.text === 'username' ? 'username' : liveWritingDefaultVisibility.text,
    feedback: visibility?.feedback === 'username' ? 'username' : liveWritingDefaultVisibility.feedback,
  };
}

export function parseVisibility(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = Object.entries(value);
  if (!fields.length || fields.some(([key, mode]) => !Object.hasOwn(liveWritingDefaultVisibility, key) ||
      !liveWritingVisibility.includes(mode))) return null;
  return Object.fromEntries(fields);
}

export const sameVisibilityInput = (left, right) => left?.text === right?.text && left?.feedback === right?.feedback;

export const publishedResultsScope = {
  announcedAt: { $type: 'date' }, status: { $in: ['results_published', 'completed'] }, reviewsFinalizedAt: { $type: 'date' },
  'resultsPublication.publishedAt': { $type: 'date' },
  $and: [{ $or: [{ 'resultsPublication.publishedBy': { $type: 'objectId' } },
    { organizationKind: 'meetup', pilotReview: true, 'resultsPublication.automatic': true }] }],
};

export function resultsArePublished(event) {
  return (!event.contestPolicy || contestTournamentEnabled()) && ['results_published', 'completed'].includes(event.status) && !!event.reviewsFinalizedAt &&
    !!event.resultsPublication?.publishedAt && (!!event.resultsPublication?.publishedBy ||
      (event.resultsPublication.automatic === true && (event.automaticFlow === true ||
        (event.organizationKind === 'meetup' && event.pilotReview === true))));
}

export function currentOfficialPublication(event) {
  const publication = event.leaderboardPublication;
  return resultsArePublished(event) && publication?.version && publication.publishedAt && publication.publishedBy &&
    publication.version === event.reviewResultVersion && publication.version === event.resultsPublication.version ? publication : null;
}
