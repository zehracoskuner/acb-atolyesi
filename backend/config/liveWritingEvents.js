import { eventBuckets } from '../../shared/liveWritingEvents.js';
export { eventBuckets, eventStatusLabels, eventTypes } from '../../shared/liveWritingEvents.js';

export const isolatedLiveWritingTest = () => process.env.NODE_ENV === 'test' && !process.env.MONGO_URI && !process.env.RAILWAY_ENVIRONMENT_ID;
const productionWorkshop = () => process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT_ID);
const unavailable = res => res.status(404).json({ message: 'İstenen kaynak bulunamadı.' });

export const liveWritingEventsEnabled = () => (isolatedLiveWritingTest() || productionWorkshop()) &&
  process.env.LIVE_WRITING_EVENTS_ENABLED === 'true';
export const liveWritingAdministrationEnabled = () => isolatedLiveWritingTest() || liveWritingEventsEnabled();
export function requireLiveWritingAdministration(_req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  return liveWritingAdministrationEnabled() ? next() : unavailable(res);
}
export function requireLiveWritingEventsEnabled(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  return liveWritingEventsEnabled() ? next() : unavailable(res);
}

export const liveWritingResultExtrasEnabled = () => isolatedLiveWritingTest()
  ? process.env.LIVE_WRITING_RESULT_EXTRAS_ENABLED === 'true'
  : liveWritingEventsEnabled() && process.env.LIVE_WRITING_RESULT_EXTRAS_ENABLED !== 'false';
export const meetupPilotEnabled = () => isolatedLiveWritingTest()
  ? process.env.LIVE_WRITING_MEETUP_PILOT_ENABLED === 'true'
  : liveWritingEventsEnabled() && process.env.LIVE_WRITING_MEETUP_PILOT_ENABLED !== 'false';
export const liveWritingContestEnabled = () => (isolatedLiveWritingTest() || liveWritingEventsEnabled()) &&
  process.env.LIVE_WRITING_CONTEST_ENABLED !== 'false';
export const contestTournamentEnabled = () => liveWritingContestEnabled() &&
  (isolatedLiveWritingTest() ? process.env.LIVE_WRITING_CONTEST_TOURNAMENT_ENABLED === 'true'
    : process.env.LIVE_WRITING_CONTEST_TOURNAMENT_ENABLED !== 'false');
export const activeOrganizationScope = () => !liveWritingContestEnabled() ? { organizationKind: { $ne:'contest' } } :
  contestTournamentEnabled() ? {} : { contestPolicy: { $ne:true } };
export const contestLimits = {
  communityDays: { min:7, max:30, default:7 }, minimum: { min:1, max:100, default:15 }, ideal: { min:1, max:200, default:30 },
};
export const contestCapacity = 200;
export const pilotReviewWindow = 24 * 60 * 60_000;
export const reviewTarget = event => event.pilotReview || event.contestPolicy ? 5 : event.settings?.targetReviews ?? numberSettings.targetReviews.default;

export function requireLiveWritingResultExtras(req, res, next) {
  return requireLiveWritingEventsEnabled(req, res, () => liveWritingResultExtrasEnabled()
    ? next() : unavailable(res));
}

const beforeWriting = ['draft', ...eventBuckets.planned.statuses, 'gathering', 'postponed'];
const transitions = {
  draft: ['announced', 'approved', 'postponed', 'cancelled'],
  announced: ['registration_open', 'approved', 'postponed', 'cancelled'],
  registration_open: ['approval_pending', 'approved', 'postponed', 'cancelled'],
  approval_pending: ['approved', 'postponed', 'cancelled'],
  approved: ['gathering', 'postponed', 'cancelled'],
  gathering: ['writing', 'postponed', 'cancelled'],
  writing: ['writing_paused', 'submission', 'cancelled'],
  writing_paused: ['writing', 'submission', 'cancelled'],
  submission: ['reviewing', 'cancelled'],
  reviewing: ['review_paused', 'review_complete', 'cancelled'],
  review_paused: ['reviewing', 'review_complete', 'cancelled'],
  review_complete: ['results_review', 'results_published', 'cancelled'],
  results_review: ['results_published', 'cancelled'],
  results_published: ['completed'],
  completed: [], postponed: ['announced', 'approved', 'postponed', 'cancelled'], cancelled: [],
};

export const adminTransitions = { announce: 'announced', approve: 'approved', postpone: 'postponed', cancel: 'cancelled' };

export function canTransition(event, next, { adminPublish = false } = {}) {
  return Boolean(transitions[event.status]?.includes(next)) && (next !== 'results_published' || adminPublish);
}

export function canEditEvent(event) {
  return !event.writingStartedAt && beforeWriting.includes(event.status);
}

export const defaultTimeZone = 'Europe/Istanbul';
export const initialTotalCapacity = 150;
export const recommendedAttendance = 6;
export const minimumRankedReviewCount = 3;
export const numberSettings = {
  writingMinutes: { label: 'Yazma süresi (dk)', min: 1, max: 180, default: 15 },
  gatheringMinutes: { label: 'Toplanma süresi (dk)', min: 1, max: 60, default: 5 },
  lateJoinMinutes: { label: 'Geç giriş toleransı (dk)', min: 0, max: 30, default: 2 },
  submissionGraceMinutes: { label: 'Teknik teslim toleransı (dk)', min: 0, max: 30, default: 2 },
  reviewMinutes: { label: 'Değerlendirme süresi (dk)', min: 1, max: 180, default: 20 },
  feedbackLimit: { label: 'Geri bildirim sınırı (karakter)', min: 100, max: 2000, default: 500 },
  maxWords: { label: 'Maksimum metin uzunluğu (kelime)', min: 1, max: 5000, default: 500 },
  recommendedMinimumParticipants: { label: 'Önerilen minimum katılımcı', min: 1, max: initialTotalCapacity, default: recommendedAttendance },
  totalCapacity: { label: 'Toplam etkinlik kapasitesi', min: 1, max: initialTotalCapacity, default: initialTotalCapacity },
  groupCapacity: { label: 'Maksimum değerlendirme grubu', min: 2, max: 15, default: 15 },
  targetReviews: { label: 'Kişi başına hedef değerlendirme', min: 1, max: 14, default: 5 },
  minRankingReviews: { label: 'Sıralama için minimum değerlendirme', min: minimumRankedReviewCount, max: 14, default: 3, scoredOnly: true },
};

export const booleanSettings = {
  allowHint: 'İpucu kullanımına izin ver',
  allowExamples: 'Örnek fikir kullanımına izin ver',
};

export const scoringV1 = {
  version: 1,
  criteria: [
    { id: 'exercise_fit', label: 'Egzersize uygunluk', question: 'Metin egzersizin amacını ne ölçüde karşılıyor?' },
    { id: 'originality', label: 'Özgünlük ve yaratıcılık', question: 'Metin kendine özgü bir fikir veya yaklaşım sunuyor mu?' },
    { id: 'style', label: 'Anlatım ve üslup', question: 'Dil ve anlatım metnin amacına hizmet ediyor mu?' },
    { id: 'reader_impact', label: 'Okur üzerindeki etki', question: 'Metin okurda nasıl bir iz bırakıyor?' },
  ],
  minScore: 1, maxScore: 5, minTotal: 4, maxTotal: 20,
};
