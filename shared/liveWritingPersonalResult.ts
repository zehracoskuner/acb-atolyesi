import { liveWritingEventPath, liveWritingPath } from './liveWritingEvents.js';
import { workshopOrganizations } from './liveWritingOrganization.js';
import { reviewReportReasons } from './liveWritingEvaluationScreen';
import type { RevealedExercise } from './liveWritingEvents.js';
import type { LiveWritingAchievement, LiveWritingAchievementPreferences, LiveWritingCriterion, LiveWritingDevelopment, LiveWritingFeedbackParts,
  LiveWritingLeaderboardConsent, LiveWritingShareFields, LiveWritingShareSelection } from './liveWritingPrivacy.js';

export type ResultEvent = {
  id: string; name: string; organizationKind: 'meetup' | 'contest'; eventNumber: number; seriesNumber?: number;
  sessionNumber?: number; startsAt: string; timeZone: string; beta: boolean;
  resultThemeId?: string;
};
export type ResultFeedback = { id: string; kind: 'regular' | 'late'; reviewer: { username: string } | null;
  text: string; feedbackParts?: LiveWritingFeedbackParts; reported: boolean };
type ResultIdentity = { event: ResultEvent; participated: boolean; hasSubmission: boolean; hasRecovery: boolean };
export type ReadyPersonalResult = ResultIdentity & { state: 'ready'; version: number; publishedAt: string; updated: boolean;
  exercise: RevealedExercise | null; text: string; feedback: ResultFeedback[]; development: LiveWritingDevelopment;
  evaluation: { reviewCount: number; averageScore: number | null; scoreMax?:number }; activity: { read: number; feedbackGiven: number; lateReceived: number };
  competition?: CompetitionResult };
type Placement = NonNullable<LiveWritingShareFields['rank']>;
export type CompetitionResult = {
  placement: Placement | null; awardState: 'approved' | 'pending' | 'unavailable'; awards: LiveWritingAchievement[];
  awardsChanged: boolean; identityLinkNotice?: string; maxPinned?: number; publicPublished: boolean; publicationAllowed: boolean; anonymous: boolean;
};
type Waiting = 'reviewing' | 'preparing' | 'awaiting_approval' | 'no_submission' | 'cancelled' | 'withdrawn' | 'without_results';
type WaitingResult = ResultIdentity & { state: Waiting; reason?:string; submissionIssue?: 'unverified' | 'invalid' };
export type PersonalResult = ReadyPersonalResult | WaitingResult;
export type SharePreview = { version: number; selection: LiveWritingShareSelection; fields: LiveWritingShareFields };
type Request = <T>(path: string, method: string, body?: unknown) => Promise<T>;
export type ResultArchivePage = { items: ResultEvent[]; nextPage: number | null };
export const resultArchivePage = (request: Request, page = 1, organization: 'all' | 'contest' = 'all') =>
  request<ResultArchivePage>(`${liveWritingPath}/archive?organization=${organization}&page=${page}`, 'GET');
export const archiveResultLabel = (event: ResultEvent) =>
  `${event.name} · ${resultNumber(event)}${(event.sessionNumber ?? 1) > 1 ? ` · Oturum ${event.sessionNumber}` : ''}`;
export const contestProfilePath = (user: string, view: 'awards' | 'texts') =>
  `/public/profile/${encodeURIComponent(user)}/workshop-achievements?organization=contest&view=${view}`;

export const personalResultWebPath = (id: string) => `/yazi-atolyesi/${encodeURIComponent(id)}/sonuc`;
export const personalResultMobilePath = (id: string) => ({ pathname: '/workshop-result/[id]' as const, params: { id } });
export const resultNoticeEvent = (notice: { type: string; liveWritingEventId?: string; liveWritingOrganizationKind?: string }) =>
  notice.type === 'live_writing_feedback' && hasPersonalResult(notice.liveWritingOrganizationKind) &&
    /^[a-f\d]{24}$/i.test(notice.liveWritingEventId ?? '') ? notice.liveWritingEventId : undefined;
const hasPersonalResult = (kind?: string) => kind === 'meetup' || kind === 'contest';
export const workshopHasResultLink = (event: { organizationKind?: string; status: string }) =>
  hasPersonalResult(event.organizationKind) && ['reviewing', 'review_paused', 'results_review', 'review_complete',
    'results_published', 'completed'].includes(event.status);

export function personalResultApi(request: Request, id: string) {
  const path = liveWritingEventPath(id);
  return {
    read: () => request<PersonalResult>(`${path}/personal-result`, 'GET'),
    report: (feedback: ResultFeedback, reason: keyof typeof reviewReportReasons) =>
      request<{ reported: boolean }>(`${path}/reviews/${encodeURIComponent(feedback.id)}/report`, 'POST', { kind: feedback.kind, reason }),
    note: () => request<{ noteId: string; created: boolean }>(`${path}/archive/note`, 'POST'),
    preview: (version: number, selection: Partial<LiveWritingShareSelection>, excerpt: string) =>
      request<SharePreview>(`${path}/archive/share-preview`, 'POST', { version, selection, purpose: 'png', ...(selection.excerpt && { excerpt }) }),
    updateAward: (id: string, version: number, changes: Partial<LiveWritingAchievementPreferences>, acknowledgeIdentityLink: boolean) =>
      request<{ item: LiveWritingAchievement }>(`${path}/achievements/${encodeURIComponent(id)}`, 'PATCH', { ...changes, version, acknowledgeIdentityLink }),
    withdrawPublication: () => request<LiveWritingLeaderboardConsent>(`${path}/leaderboard-consent`, 'PATCH', { allowed: false }),
    betaFeedback: (message: string, event: ResultEvent, workshopAnswers: import('./liveWritingOrganization.js').MeetupBetaAnswers) => request<{ id: string }>('/feedback', 'POST',
      { kind: 'suggestion', subject: `Birlikte Yazıyoruz Beta · ${resultNumber(event)}`, message: message.trim(), workshopEvent: event.id, workshopAnswers }),
  };
}
export type PersonalResultApi = ReturnType<typeof personalResultApi>;
export type ResultLoad = { loading: true } | { result: PersonalResult } | { error: string };
export const resultRefreshMs = 20_000;
export function createResultLoader(read: PersonalResultApi['read'], id: string, permitted: () => boolean, change: (state: ResultLoad) => void) {
  let generation = 0;
  let pending = false;
  return {
    dispose() { generation++; pending = false; },
    clear() { generation++; pending = false; change({ loading: true }); },
    async refresh(replace = false) {
      if ((pending && !replace) || !permitted()) return;
      const current = ++generation;
      pending = true;
      try {
        const result = await read();
        if (current !== generation || !permitted()) return;
        if (result.event.id !== id || !hasPersonalResult(result.event.organizationKind)) throw { status: 404 };
        change({ result });
      } catch (error) {
        if (current !== generation || !permitted()) return;
        const status = (error as { status?: number })?.status;
        change({ error: [401, 403, 404].includes(status ?? 0) ? 'Bu oturumun kişisel sonucu erişilebilir değil.' :
          'Sonuç doğrulanamadı. Bağlantını kontrol edip tekrar deneyebilirsin.' });
      } finally {
        if (current === generation) pending = false;
      }
    },
  };
}

export const resultNumber = (event: ResultEvent) =>
  `${String(event.seriesNumber ?? event.eventNumber).padStart(2, '0')}. ${event.organizationKind === 'meetup' ? 'Buluşma' : 'Yarışma'}`;
export const resultName = (event: ResultEvent) => workshopOrganizations[event.organizationKind].name;
export const competitionNumber = (event: ResultEvent) => `#${String(event.seriesNumber ?? event.eventNumber).padStart(2, '0')}`;
export const resultDate = (date: string, timeZone = 'Europe/Istanbul') =>
  new Intl.DateTimeFormat('tr-TR', { dateStyle: 'long', timeZone }).format(new Date(date));
export const resultValue = (value: number) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(value);
const waitingCopy: Record<Waiting, [string, string]> = {
  reviewing: ['Değerlendirmeler devam ediyor', 'Okuma ve değerlendirme süreci tamamlandıktan sonra kişisel sonuçlar hazırlanacak.'],
  preparing: ['Sonuçlar hazırlanıyor', 'Yazma ve okuma kayıtları gözden geçiriliyor. Kişisel sonuçlar yönetici onayıyla açılacak.'],
  awaiting_approval: ['Yönetici onayı bekleniyor', 'Kişisel sonuçlar onaylandığında bu sayfada açılacak.'],
  no_submission: ['Geçerli teslim kaydı bulunmuyor', 'Bu buluşmada sonuçlara eklenebilecek bir metin teslimi bulunmuyor.'],
  cancelled: ['Bu oturum iptal edildi', 'Bu oturum için kişisel sonuç yayımlanmayacak.'],
  without_results: ['Buluşma sonuç açıklanmadan tamamlandı', 'Metnine ve mevcut geri bildirimlerine Atölye Çalışmalarım’dan ulaşabilirsin.'],
  withdrawn: ['Yarışmadan çekildin', 'Bu oturum için yarışma derecesi hesaplanmayacak.'],
};
export function resultWaitingCopy(result: WaitingResult) {
  if (result.state === 'without_results' && result.reason) return [waitingCopy.without_results[0], result.reason];
  if (result.event.organizationKind === 'contest') {
    if (result.state === 'preparing') return ['Yarışma sonuçları hesaplanıyor', 'Bu oturumun değerlendirmeleri kişisel sonuç yayımına hazırlanıyor.'];
    if (result.state === 'cancelled') return ['Yarışma oturumu iptal edildi', waitingCopy.cancelled[1]];
    if (result.state === 'no_submission') {
      if (result.submissionIssue === 'unverified') return ['Teslim zamanında doğrulanamadı', 'Metnin varsa kişisel kurtarma kopyasından açabilirsin.'];
      if (result.submissionIssue === 'invalid') return ['Teslim değerlendirmeye alınamadı', 'Teslim kaydı yarışma koşullarını karşılamadığı için sonuç hesaplanmadı.'];
      return [waitingCopy.no_submission[0], 'Bu yarışmada geçerli bir metin teslimi bulunmuyor.'];
    }
  }
  return waitingCopy[result.state];
}
export function resultGreeting(result: PersonalResult) {
  if (result.event.organizationKind === 'contest') {
    if (result.hasSubmission && result.state !== 'cancelled') return 'Bu yarışmada bir metin yazdın.';
    return result.participated ? 'Bu yarışmaya katıldın.' : 'Yarışma kaydın';
  }
  if (result.hasSubmission && result.state !== 'cancelled') return 'Bu buluşmada bir metin yazdın.';
  if (result.participated) return 'Bu buluşmaya katıldın.';
  return 'Buluşma kaydına buradan ulaşabilirsin.';
}

export const resultCriteria = [
  { id: 'exercise_fit', label: 'Egzersize uygunluk', short: 'Egzersiz' },
  { id: 'originality', label: 'Özgünlük ve yaratıcılık', short: 'Özgünlük' },
  { id: 'style', label: 'Anlatım ve üslup', short: 'Anlatım' },
  { id: 'reader_impact', label: 'Okur üzerindeki etki', short: 'Etki' },
] as const satisfies ReadonlyArray<{ id: LiveWritingCriterion; label: string; short: string }>;
export function radarAxes(radar: LiveWritingDevelopment['radar']) {
  return resultCriteria.flatMap(criterion => {
    const score = radar.axes.find(axis => axis.criterion === criterion.id)?.score;
    return typeof score === 'number' && score >= 1 && score <= 5 ? [{ ...criterion, score }] : [];
  });
}
export const radarLevels = [1, 2, 3, 4, 5];
export function radarPoint(index: number, value: number) {
  const radius = value * 15;
  const angle = index * Math.PI / 2 - Math.PI / 2;
  return [Math.round(142 + radius * Math.cos(angle)), Math.round(104 + radius * Math.sin(angle))] as const;
}
export const radarShape = (values: number[]) => values.map((value, index) => radarPoint(index, value).join(',')).join(' ');
export const feedbackGroups = [
  { id: 'liked', label: 'Okurlarının metninde beğendiği noktalar' },
  { id: 'improve', label: 'Metnini geliştirmek için öneriler' },
  { id: 'general', label: 'Genel okur yorumları' },
] as const;
export function feedbackIn(result: ReadyPersonalResult, group: typeof feedbackGroups[number]['id']) {
  return result.feedback.flatMap(row => {
    const text = group === 'general' ? (!row.feedbackParts && row.text) : row.feedbackParts?.[group];
    return text ? [{ ...row, text }] : [];
  });
}
export function resultStats(result: ReadyPersonalResult) {
  const { words, readers, feedbackCount } = result.development;
  return [...(words == null ? [] : [{ label: 'Kelime', value: words }]),
    { label: 'Değerlendiren okur', value: readers }, { label: 'Yazılı geri bildirim', value: feedbackCount }];
}
export function resultCompactStats(result: ReadyPersonalResult) {
  const { words, readers, feedbackCount } = result.development;
  return [words != null && `${resultValue(words)} kelime`, `${resultValue(readers)} değerlendiren okur`,
    `${resultValue(feedbackCount)} yazılı yorum`].filter(Boolean).join(' · ');
}
export const readerScoreNote = (event: ResultEvent) =>
  `Dört ölçüt eşit ağırlıktadır. Puanlar bu ${event.organizationKind === 'contest' ? 'yarışmadaki' : 'buluşmadaki'} okur görüşlerini yansıtır.`;
export const resultScoreMax = 20;
export const limitedScoreNote = (count: number) => count ?
  `Bu oturumda ${count} geçerli değerlendirme var. Ortalamalar sınırlı sayıda okurun görüşünü yansıtıyor.` :
  'Bu oturumda puan hesabı için geçerli bir değerlendirme bulunmuyor.';
export const limitedFeedbackNote = (count:number) => `${count} geçerli değerlendirme alındı. Bu metin için değerlendirme verisi sınırlı.`;
export function strengthNote(result: ReadyPersonalResult) {
  const labels = resultCriteria.filter(row => result.development.relativeStrengths.includes(row.id)).map(row => row.label.toLocaleLowerCase('tr-TR'));
  if (!labels.length) return '';
  const setting = result.competition ? 'Bu yarışmada' : 'Bu buluşmada';
  return labels.length === 1 ? `${setting} en yüksek ortalamayı alan ölçütün ${labels[0]} oldu.` :
    `${setting} en yüksek ortalamayı ${labels.join(' ve ')} eşit olarak aldı.`;
}

export const shareDefaults = { event: true, date: true, words: true, readers: true, feedbackCount: true,
  username: false, score: false, radar: false, excerpt: false } as const;
export type ResultShareField = keyof typeof shareDefaults | 'beta' | 'rank' | 'award' | 'criterionAwards';
export const resultShareDefaults = (result: ReadyPersonalResult): Partial<Record<ResultShareField, boolean>> =>
  ({ ...shareDefaults, ...(result.event.beta && { beta: true }), ...(result.competition && { rank: false, award: false, criterionAwards: false }) });
export const resultShareLabels: Record<ResultShareField, string> = { event: 'Etkinlik adı ve numarası', beta: 'Beta ibaresi', date: 'Etkinlik tarihi',
  words: 'Kelime sayısı', readers: 'Okur sayısı', feedbackCount: 'Geri bildirim sayısı', username: 'Kullanıcı adım',
  score: 'Kendi puanım', radar: 'Kendi radar grafiğim', excerpt: 'Metnimden kısa alıntı',
  rank: 'Grup derecem', award: 'Onaylı kupam', criterionAwards: 'Ölçüt başarılarım' };
export function availableShareFields(result: ReadyPersonalResult) {
  const competition = result.competition;
  return (Object.keys(resultShareDefaults(result)) as ResultShareField[]).filter(key => {
    if (key === 'score') return result.development.scored && result.evaluation.averageScore != null;
    if (key === 'radar') return result.development.scored && radarAxes(result.development.radar).length === 4;
    if (key === 'rank') return !!competition?.placement;
    if (key === 'award' || key === 'criterionAwards') return competition?.awardState === 'approved' && competition.awards.some(row =>
      row.valid && (key === 'award' ? 'trophy' in row : 'criterion' in row));
    return true;
  });
}
export const shareSelection = (result: ReadyPersonalResult, selection: Partial<Record<ResultShareField, boolean>>) =>
  Object.fromEntries(availableShareFields(result).map(field => [field, selection[field] === true]));
export const resultShareKey = (result: ReadyPersonalResult) => [result.development.feedbackCount,
  result.competition?.awardState, ...(result.competition?.awards ?? []).filter(row => row.valid).map(row => row.id)].join(':');
export const trophyLabel = { gold: 'Altın kupa', silver: 'Gümüş kupa', bronze: 'Bronz kupa' };
export function placementLabel(rank: Placement) {
  if (rank.overall) return `${rank.sessionNumber ? `Oturum ${rank.sessionNumber} · ` : ''}${rank.tied ? 'Ortak birincilik' : 'Birincilik'}`;
  const context = [rank.sessionNumber && `${rank.sessionNumber}. Oturum`, rank.showGroup !== false && `Grup ${rank.group}`].filter(Boolean);
  return [...context, `${rank.place}. sıra${rank.tied ? ' (ortak derece)' : ''}`].join(' · ');
}
export const placementTitle = (competition: CompetitionResult) => competition.placement ? placementLabel(competition.placement) : '';
export const competitionAwardStatus = {
  pending: 'Ödül onayı bekleniyor', approved: 'Ödüller onaylandı', unavailable: 'Kişisel sonuçlar yayımlandı',
};
export function shareLines(fields: LiveWritingShareFields) {
  return [fields.username, fields.event && `${fields.event.name} · ${String(fields.event.number).padStart(2, '0')}.${
    fields.event.kind === 'contest' ? ' Yarışma' : ' Buluşma'}${fields.event.beta ? ' · Beta' : ''}`,
    fields.date && resultDate(fields.date, fields.timeZone),
    fields.words != null && `${resultValue(fields.words)} kelime`,
    fields.readers != null && `${resultValue(fields.readers)} okur`,
    fields.feedbackCount != null && `${resultValue(fields.feedbackCount)} yazılı geri bildirim`,
    fields.score != null && `${resultValue(fields.score)} / ${fields.scoreMax ?? resultScoreMax} · Kişisel ortalama`,
    fields.rank && placementLabel(fields.rank), ...(fields.criterionAwards ?? []).map(row => row.title)].filter((line): line is string => Boolean(line));
}
export function validResultExcerpt(text: string, excerpt: string) {
  return !!excerpt.trim() && [...excerpt].length <= 180 && text.includes(excerpt);
}
