import { liveWritingEventPath, liveWritingPath } from './liveWritingEvents.js';
import type { RevealedExercise } from './liveWritingEvents.js';
import type { LiveWritingAchievementDisplay } from './liveWritingPrivacy.js';
import type { ResultEvent } from './liveWritingPersonalResult';

type PublicationEvent = { id: string; name: string; title: string; startsAt: string; timeZone: string; number?: number; sessionNumber?: number; tournament?:boolean };
export type WorkshopProfileAward = Omit<LiveWritingAchievementDisplay, 'event'> & {
  event: PublicationEvent; pinned: boolean; trophy?: 'gold' | 'silver' | 'bronze';
};
export type PublishedTextSummary = { event: PublicationEvent; excerpt: string; hasMore: boolean; words?: number };
export type WorkshopPage<T> = { items: T[]; nextPage: number | null };
export type OfficialResults = { event: PublicationEvent; sessions: PublicationEvent[]; groups: { number: number; items: OfficialEntry[] }[]; withoutTrophy?:boolean;
  publishedAt?: string; version?: number };
export type OfficialEntry = { rank?: number; tied?: boolean; author?: { username: string } | null; message?: string;
  trophy?: 'gold' | 'silver' | 'bronze'; ref?: string };
export type PublishedWorkshopText = { event: PublicationEvent; text: string; author?: { username: string } | null };
export type WorkshopOrganizationFilter = 'all' | 'meetup' | 'contest';
export type WorkshopWork = ResultEvent & { original: boolean; result: 'ready' | 'pending' | 'recovery'; words?: number; noteId?: string };
export type WorkshopWorkDetail = { event: ResultEvent; manuscript: { text: string; words: number } | null;
  copies: { key: string; text: string; words: number; savedAt?: string }[]; exercise: RevealedExercise | null; ready: boolean;
  reason?:string; feedback?:string[]; technicalNotes?:{ id:string; title:string }[] };

export const workshopProfileApi = (id: string, view: 'awards' | 'texts', page = 1) =>
  `/public/profile/${encodeURIComponent(id)}/workshop-achievements?organization=contest&view=${view}&format=summary&page=${page}`;
export const profileTextApi = (profile: string, event: string) =>
  `/public/profile/${encodeURIComponent(profile)}/workshop-achievements/text/${encodeURIComponent(event)}`;
export const officialResultsApi = (id: string) => `${liveWritingEventPath(id)}/leaderboard?format=summary`;
export const officialTextApi = (id: string, ref: string) => `${liveWritingEventPath(id)}/leaderboard/text/${encodeURIComponent(ref)}`;
export const workshopWorksApi = (organization: WorkshopOrganizationFilter, page: number) =>
  `${liveWritingPath}/archive?view=works&organization=${organization}&page=${page}`;
export const workshopWorkApi = (id: string) => `${liveWritingEventPath(id)}/archive/work`;
export const recoveryNoteApi = (id: string) => `${liveWritingEventPath(id)}/archive/recovery-note`;
export const workshopArchiveFilters = [{ id: 'all', title: 'Tümü' }, { id: 'meetup', title: 'Birlikte Yazıyoruz' },
  { id: 'contest', title: 'Kalem Ustaları' }] as const;

export const officialWebPath = (id: string) => `/yazi-atolyesi/${encodeURIComponent(id)}/resmi-sonuclar`;
export const officialTextWebPath = (id: string, ref: string) => `${officialWebPath(id)}/${encodeURIComponent(ref)}`;
export const profileTextWebPath = (profile: string, id: string) => `/profile/${encodeURIComponent(profile)}/yarisma-metni/${encodeURIComponent(id)}`;
export const workshopWorkWebPath = (id: string) => `/yazi-atolyesi/${encodeURIComponent(id)}/arsiv`;
export const officialMobilePath = (id: string, ref?: string) => ({ pathname: '/workshop-public/[id]' as const, params: { id, ...(ref && { ref }) } });
export const profileTextMobilePath = (profile: string, id: string) => ({ pathname: '/workshop-public/[id]' as const, params: { id, profile } });
export const workshopWorkMobilePath = (id: string) => ({ pathname: '/workshop-archive/[id]' as const, params: { id } });
export const workshopProseParagraphs = (text: string) => text.split(/\r?\n\s*\r?\n/);

export function groupWorkshopRows<T extends { group?: number }>(items: T[]) {
  const groups = new Map<number | undefined, T[]>();
  for (const row of items) {
    const group = groups.get(row.group);
    if (group) group.push(row);
    else groups.set(row.group, [row]);
  }
  return [...groups];
}
