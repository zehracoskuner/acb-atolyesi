import type { LiveWritingLeaderboardConsent, LiveWritingVisibility } from './liveWritingPrivacy.js';
import type { OrganizationKind } from './liveWritingOrganization.js';

export const liveWritingPath: '/live-writing-events';
export function workshopHasClosed(status: string): boolean;
export function isWorkshopFeedAnnouncement(item: { status: string; assignedSession?: { status: string } | null }): boolean;
export const eventTypes: Readonly<Record<'scored' | 'unscored', string>>;
export const eventStatusLabels: Readonly<Record<string, string>>;
export const eventBuckets: Readonly<Record<string, { label: string; statuses: string[] }>>;
export type ParticipationStatus = 'reserved' | 'waitlisted' | 'offered' | 'confirmed' | 'expired' | 'withdrawn';
export type ParticipationCommand = 'join' | 'withdraw' | 'confirm' | 'check-in' | 'decline-session';
export type ParticipationAction = 'join' | 'join_waitlist' | 'confirm' | 'accept_offer';
export type ParticipationAdminAction = 'announce' | 'approve' | 'postpone' | 'cancel' | 'capacity' | 'admit_waitlist' |
  'registration_deadline' | 'close_registration' | 'confirmation' | 'prepare_invitations';
export const participationLabels: Record<ParticipationStatus, string>;
export const participationActions: Record<ParticipationAction, string>;
export const participationCommands: readonly ParticipationCommand[];
export const participationAdminActions: Record<ParticipationAdminAction, string>;
export type Attendance = { at: string; kind: 'on_time' | 'late' };
export type AttendanceStatus = Attendance['kind'] | 'pending' | 'no_show' | 'ineligible';
export type ParticipationStats = {
  totalApplications: number; activeApplications: number; committed: number; capacity: number; reserved: number;
  offered: number; confirmed: number; waitlisted: number; withdrawn: number; expired: number;
  attendance: number; notCheckedIn: number | null; noShow: number | null; estimatedGroups: number[];
  recommendedMinimum: number; belowRecommendedMinimum: boolean;
};
export const participationStatLabels: Record<Exclude<keyof ParticipationStats,
  'estimatedGroups' | 'recommendedMinimum' | 'belowRecommendedMinimum' | 'committed'>, string>;
export type OwnParticipation = {
  visibility: LiveWritingVisibility;
  leaderboardConsent: LiveWritingLeaderboardConsent;
  status: ParticipationStatus; firstRequestedAt: string; firstQueueOrder: number; requestedAt: string;
  statusChangedAt: string; withdrawnAt: string | null; confirmedAt: string | null; attendance: Attendance | null; attendanceStatus: AttendanceStatus;
  waitlistPosition: number | null; joinCount: number; offer: { expiresAt: string; version: number } | null;
  canWithdraw: boolean; canConfirm: boolean; confirmationDeadline: string | null;
  requestedSession?: string | null;
};
export type WorkshopSlot = { id:string; number:number; startsAt:string; timeZone:string; status:string; writingMinutes:number; reviewMinutes:number };
export type RevealedExercise = { title:string; prompt:string; constraints?:string; hint?:string; examples?:string[] };
export type Announcement = {
  automaticFlow?: boolean;
  id: string; eventNumber: number; name: string; shortDescription: string; description: string; startsAt: string; timeZone: string;
  status: string; type: 'scored' | 'unscored'; category: string | null; level: string | null; pinned: true;
  scheduleVersion: number; estimatedMinutes: number; writingMinutes: number; reviewMinutes: number;
  activeApplications: number; totalApplications?: number; capacity?: number; committed?: number; confirmed?: number;
  waitlisted?: number; approved: boolean; organizationKind?: OrganizationKind; seriesNumber?:number; sessionNumber?:number;
  parentEvent?:string|null; beta?:boolean; exercise?:RevealedExercise|null; requiresPublicationConsent?:boolean; publicationNoticeVersion?:number;
  contestCommunityNoticeVersion?:number;
  constructiveNoticeVersion?:number;
  rankingEnabled?:boolean; trophyEnabled?:boolean; criterionAwardsEnabled?:boolean;
  registration: { open: boolean; opensAt: string; closesAt: string; closedAt: string | null; full?: boolean;
    priorityUntil: string | null; placement: 'first_come' };
  confirmation: { open: boolean; opensAt: string | null; closesAt: string | null; offerMinutes: number | null; offersEndBy: string };
  room: { open: boolean; opensAt: string; closesAt: string };
};
export type MemberAnnouncement = Announcement & {
  participation: OwnParticipation | null; action: ParticipationAction | null; priorityInvitation: boolean;
  assignedSession?: WorkshopSlot & { scheduleVersion:number; exercise?:RevealedExercise|null };
  sessions?: WorkshopSlot[];
};
export type ParticipationPayload = { participation: OwnParticipation | null; scheduleVersion: number };
export type ParticipationRequest = { requestId: string; scheduleVersion: number; offerVersion?: number;
  contestCommunityVersion?:number;
  visibility?: Partial<LiveWritingVisibility>; leaderboardConsent?: boolean; publicationNoticeVersion?:number; constructiveNoticeVersion?:number };
export type AdminParticipant = {
  userId: string; username?: string; status: ParticipationStatus; firstRequestedAt: string;
  firstQueueOrder: number; requestedAt: string; queueOrder: number; statusChangedAt: string;
  confirmedAt?: string; attendance?: Attendance; attendanceStatus: AttendanceStatus; offerExpiresAt?: string; withdrawnAt?: string; joinCount: number;
};
export type AdminParticipantPage = { items: AdminParticipant[]; page: number; pages: number; total: number };
export const liveWritingEventPath: (id: string) => string;
export function liveWritingParticipationApi(request: <T>(path: string, method: string, body?: unknown) => Promise<T>): {
  pinned(includeAnnouncements?:boolean): Promise<{item:MemberAnnouncement|null;announcements?:MemberAnnouncement[];
    contests?:{ id:string;name:string;number:number;sessionNumber:number;endsAt:string }[];
    contestResult?:{ _id:string;name:string;eventNumber:number;seriesNumber?:number;sessionNumber?:number;contestWithoutTrophy?:boolean }|null;
    reviews?:{ id:string; name:string; eventNumber:number; sessionNumber?:number; completed:number; assigned:number; deadline?:string }[];
    highlight?:{ id:string; name:string; eventNumber:number; text:string; username:string|null }|null;
    incident?:{ _id:string; name:string; eventNumber:number; technicalNotice:{ message:string } }|null;
    resultNotice?:{ _id:string; name:string; eventNumber:number; sessionNumber?:number; canOpen?:boolean }|null}>;
  list(page?: number): Promise<{ items: MemberAnnouncement[]; nextPage: number | null }>;
  read(id: string): Promise<{ item: MemberAnnouncement }>;
  participation(id: string): Promise<ParticipationPayload>;
  command(id: string, action: ParticipationCommand, body: ParticipationRequest): Promise<ParticipationPayload>;
  requestSession(id:string, target:string): Promise<{requestedSession:string}>;
  consent(id:string, allowed:boolean, publicationNoticeVersion?:number): Promise<LiveWritingLeaderboardConsent>;
};
export function balancedLiveWritingGroups(count: number, capacity?: number): number[];
export const liveWritingNotificationTypes: readonly string[];
export function liveWritingNotificationKey(input: {
  eventId: string; scheduleVersion: number; type: string; subject?: string; occurrence?: string;
}): string;
