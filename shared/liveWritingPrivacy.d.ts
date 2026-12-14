export type LiveWritingVisibilityMode = 'anonymous' | 'username';
export type LiveWritingVisibility = Record<'text' | 'feedback', LiveWritingVisibilityMode>;
export type LiveWritingShowcaseMode = 'private' | LiveWritingVisibilityMode;
export type LiveWritingReviewAction = 'open' | 'finalize' | 'publish';
export type LiveWritingIdentity = { username: string } | null;
export type LiveWritingScore = { criterion: string; score: number };
export type LiveWritingCriterion = 'exercise_fit' | 'originality' | 'style' | 'reader_impact';
export type LiveWritingFeedbackParts = Partial<Record<'liked' | 'improve', string>>;
export type LiveWritingDevelopment = { words:number|null; readers:number; feedbackCount:number; scored:boolean; insufficient:boolean;
  radar:{min:1; max:5; axes:LiveWritingScore[]}; relativeStrengths:string[] };
export type LiveWritingShareSelection = Record<'username'|'event'|'date'|'words'|'readers'|'feedbackCount'|'score'|'radar'|'award'|'rank'|'excerpt', boolean> &
  { criterionAwards?: boolean; beta?: boolean };
export type LiveWritingShareFields = { username?:string; beta?:true; event?:{name:string;number:number;kind?:'meetup'|'contest';sessionNumber?:number;beta?:boolean};
  date?:string; timeZone?:string; words?:number; readers?:number; feedbackCount?:number; score?:number; scoreMax?:number;
  radar?:LiveWritingDevelopment['radar']; awards?:{title:string;trophy:'gold'|'silver'|'bronze'}[];
  criterionAwards?:{title:string;criterion:LiveWritingCriterion}[];
  awardContext?:{group:number;showGroup?:boolean;sessionNumber?:number};
  rank?:{group:number;place:number;showGroup?:boolean;sessionNumber?:number;tied?:boolean;overall?:boolean}; excerpt?:string };
export type LiveWritingResult = { rank: number | null; reviewCount: number; averageScore: number | null;
  group: number | null; limited: boolean; criterionAverages: { criterion: LiveWritingCriterion; score: number | null }[];
  achievements: LiveWritingCriterion[] };
export type LiveWritingLeaderboardConsent = { allowed: boolean; changedAt: string | null; noticeVersion: number | null };
export type LiveWritingLeaderboard = {
  event: { id: string; name: string; eventNumber: number; title: string; exerciseTitle: string | null; groupCount: number };
  publishedAt: string; version: number;
  items: ({ group: number; rank: number } & ({ message: string } |
    { text: string; author: LiveWritingIdentity; averageScore: number; reviewCount: number; criterionAverages: LiveWritingResult['criterionAverages'] }))[];
};
export type LiveWritingAchievementPreferences = { showAward: boolean; shareText: boolean; pinned: boolean };
export type LiveWritingAchievementDisplay = { title: string; groupLabel: string | null; group: number; earnedAt: string;
  event: { id: string; eventNumber: number; name: string; title: string; startsAt: string; exerciseTitle: string | null } } & (
    { rank: 1 | 2 | 3; trophy: 'gold' | 'silver' | 'bronze'; trophyLabel: string } | { criterion: LiveWritingCriterion });
export type LiveWritingAchievement = LiveWritingAchievementDisplay & { id: string; kind: `rank_${1 | 2 | 3}` | LiveWritingCriterion;
  version: number; valid: boolean; preferences: LiveWritingAchievementPreferences };
export type LiveWritingArchiveItem = { id: string; name: string; eventNumber: number; publishedAt: string };
export type LiveWritingArchive = {
  event: { id: string; name: string; eventNumber: number; seriesNumber?:number; sessionNumber?:number; organizationKind?:'meetup'|'contest';
    beta:boolean; startsAt:string; timeZone:string }; publishedAt: string;
  submission: { code: string; text: string; author: LiveWritingIdentity; showcase: LiveWritingShowcaseMode };
  result: LiveWritingResult;
  feedback: { reviewer: LiveWritingIdentity; text: string | null; scores: LiveWritingScore[]; feedbackParts?:LiveWritingFeedbackParts }[];
  development: LiveWritingDevelopment;
};
export type LiveWritingAdminAccount = { id: string; username: string | null };
export type LiveWritingAdminPrivacyPage = {
  page: number;
  nextPage: number | null;
  items: {
    owner: LiveWritingAdminAccount;
    visibility: LiveWritingVisibility;
    leaderboardConsent: LiveWritingLeaderboardConsent;
    showcase: LiveWritingShowcaseMode;
    submission: { code: string; text: string; group?: number } | null;
    reviews: { reviewer: LiveWritingAdminAccount; visibility: LiveWritingVisibilityMode; scores: LiveWritingScore[]; feedback: string }[];
  }[];
};
export const liveWritingVisibility: readonly LiveWritingVisibilityMode[];
export const liveWritingShowcaseModes: readonly LiveWritingShowcaseMode[];
export const liveWritingDefaultVisibility: Readonly<LiveWritingVisibility>;
export const liveWritingPrivacyNotice: string;
export const liveWritingLeaderboardNotice: Readonly<{ version: number; label: string; detail: string }>;
export const liveWritingVisibilityQuestions: Record<keyof LiveWritingVisibility, string>;
export const liveWritingVisibilityLabels: Record<LiveWritingVisibilityMode, string>;
export const liveWritingShowcaseQuestion: string;
export const liveWritingShowcaseLabels: Record<LiveWritingShowcaseMode, string>;
export const liveWritingReviewActions: Partial<Record<string, { action: LiveWritingReviewAction; label: string }>>;
export function liveWritingPrivacyApi(request: <T>(path: string, method: string, body?: unknown) => Promise<T>): {
  archive(page?: number): Promise<{ items: LiveWritingArchiveItem[]; nextPage: number | null }>;
  event(id: string): {
    setVisibility(visibility: Partial<LiveWritingVisibility>): Promise<{ visibility: LiveWritingVisibility }>;
    assignments(): Promise<{ reviewEndsAt?: string; scoring?: { criteria: { id: string; label: string }[]; minScore: number; maxScore: number } | null;
      items: { assignment: string; text: string; review: { scores: LiveWritingScore[]; feedback: string } | null }[] }>;
    review(assignment: string, data: { scores?: Record<string, number>; feedback?: string }): Promise<{ review: { scores: LiveWritingScore[]; feedback: string } }>;
    results(): Promise<{ publishedAt: string; version: number; items: (LiveWritingResult & { code?: string; author?: LiveWritingIdentity })[] }>;
    leaderboard(): Promise<LiveWritingLeaderboard>;
    setLeaderboardConsent(allowed: boolean): Promise<LiveWritingLeaderboardConsent>;
    achievements(): Promise<{ items: LiveWritingAchievement[]; identityLinkNotice: string; maxPinned: number }>;
    setAchievement(id: string, preferences: Partial<LiveWritingAchievementPreferences> & { acknowledgeIdentityLink?: boolean }): Promise<{ item: LiveWritingAchievement }>;
    archive(): Promise<LiveWritingArchive>;
    sharePreview(data: {selection?:Partial<LiveWritingShareSelection>;excerpt?:string;version?:number}): Promise<{version:number;selection:LiveWritingShareSelection;fields:LiveWritingShareFields}>;
    copyToNote(): Promise<{ noteId: string; created: boolean }>;
    showcase(page?: number): Promise<{ items: { code: string; text: string; author: LiveWritingIdentity }[]; nextPage: number | null }>;
    setShowcase(mode: LiveWritingShowcaseMode): Promise<{ mode: LiveWritingShowcaseMode }>;
  };
};
