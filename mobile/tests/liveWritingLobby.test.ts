import { afterEach, expect, it, vi } from 'vitest';
import { createWorkshopLobby, lobbyCountdown, workshopLobbyView, workshopNoticeEvent, type WorkshopLobby } from '../../shared/liveWritingLobby';
import { workshopFeedAction, workshopFeedSchedule } from '../../shared/liveWritingAnnouncement';
import type { MemberAnnouncement } from '../../shared/liveWritingEvents.js';

const at = new Date('2030-03-02T18:00:00Z');
const startsAt = new Date(+at + 10_000).toISOString();
const item:WorkshopLobby = {
  id:'series', rootId:'series', name:'Birlikte Yazıyoruz', eventNumber:1, seriesNumber:1, organizationKind:'meetup', beta:true, type:'unscored',
  status:'gathering', approved:true, serverTime:at.toISOString(), revision:1, scheduleVersion:1, assigned:true,
  schedule:{ id:'slot', startsAt, timeZone:'Europe/Istanbul', writingMinutes:10, reviewMinutes:10, number:1 },
  previousSchedule:null, scheduleNote:null, criteria:[], rankingEnabled:false, trophyEnabled:false, criterionAwardsEnabled:false,
  participation:{ status:'confirmed', attendance:{ kind:'on_time', at:at.toISOString() }, canConfirm:false, canWithdraw:false,
    canDecline:false, confirmationDeadline:null, offer:null, declined:false, requestedSession:null, recentlyApplied:false },
  options:[], room:{ opensAt:at.toISOString(), closesAt:startsAt, checkInOpen:true, admitted:true, writingReady:false, writingEndsAt:null },
  exercise:null,
};

afterEach(() => vi.useRealTimers());

it('uses monotonic time, stops background requests and needs a fresh server response for writing', async () => {
  vi.useFakeTimers();
  let monotonic = 500;
  let current = item;
  const read = vi.fn(async (_visit:boolean) => current);
  const lobby = createWorkshopLobby(read,() => monotonic);
  try {
    lobby.setVisit(true);
    lobby.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(lobby.snapshot()).toMatchObject({ connection:'ready', visited:true });
    expect(lobbyCountdown(lobby.snapshot().time,startsAt)).toBe('0:10');
    expect(read).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('1980-01-01T00:00:00Z'));
    monotonic += 4000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(lobbyCountdown(lobby.snapshot().time,startsAt)).toBe('0:06');
    lobby.setConnected(false);
    monotonic += 8000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(lobbyCountdown(lobby.snapshot().time,startsAt)).toBe('0:00');
    expect(lobby.snapshot().connection).toBe('offline');
    expect(lobby.snapshot().sample?.room.writingReady).toBe(false);
    lobby.setActive(false);
    lobby.setConnected(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(1);
    current = { ...item, status:'writing', revision:2, room:{ ...item.room, writingReady:true, writingEndsAt:'2030-03-02T18:10:00Z' } };
    lobby.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(lobby.snapshot()).toMatchObject({ connection:'ready', sample:{ status:'writing', room:{ writingReady:true } } });
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRejectedValueOnce(Object.assign(new Error('Unavailable session'),{ status:404 }));
    await lobby.refresh();
    expect(lobby.snapshot()).toMatchObject({ connection:'denied', sample:null, time:null });
  } finally { lobby.close(); }
});

it('keeps queued, offered, expired and postponed states distinct and validates old notification targets', () => {
  const withMember = (status:WorkshopLobby['participation']['status'], fields:Partial<WorkshopLobby> = {}) => ({
    ...item, participation:{ ...item.participation, status }, ...fields,
  });
  expect(workshopLobbyView(withMember('waitlisted',{ approved:false }),+at).title).toBe('Oturum planlaması bekleniyor');
  expect(workshopLobbyView(withMember('waitlisted'),+at).title).toBe('Yedek listeye alındın');
  expect(workshopLobbyView(withMember('offered'),+at).title).toBe('Yeni oturum teklifi');
  expect(workshopLobbyView(withMember('expired'),+at).title).toBe('Katılım teklifi sona erdi');
  expect(workshopLobbyView(withMember('reserved',{status:'postponed'}),+at).title).toBe('Etkinlik ertelendi');
  expect(workshopNoticeEvent({ type:'live_writing_session', liveWritingEventId:'not-an-id' })).toBeUndefined();
  expect(workshopNoticeEvent({ type:'live_writing_session', liveWritingEventId:'000000000000000000000001' })).toBe('000000000000000000000001');
});

it('uses the authorized feed action and the times of the assigned session', () => {
  const announced:MemberAnnouncement = {
    id:'series', name:'Birlikte Yazıyoruz', shortDescription:'', description:'', eventNumber:1, startsAt, timeZone:'Europe/Istanbul',
    status:'registration_open', type:'unscored', category:null, level:null, pinned:true, scheduleVersion:1, estimatedMinutes:25,
    writingMinutes:10, reviewMinutes:10, activeApplications:0, approved:false,
    registration:{ open:true, opensAt:at.toISOString(), closesAt:startsAt, closedAt:null, priorityUntil:null, placement:'first_come' },
    confirmation:{ open:false, opensAt:null, closesAt:null, offerMinutes:null, offersEndBy:startsAt },
    room:{ open:false, opensAt:at.toISOString(), closesAt:startsAt }, participation:null, action:'join', priorityInvitation:false,
  };
  const member:NonNullable<MemberAnnouncement['participation']> = { ...item.participation, status:'confirmed',
    firstRequestedAt:at.toISOString(), firstQueueOrder:1, requestedAt:at.toISOString(), statusChangedAt:at.toISOString(),
    withdrawnAt:null, confirmedAt:at.toISOString(), attendanceStatus:'on_time', waitlistPosition:null, joinCount:1,
    visibility:{text:'anonymous', feedback:'anonymous'}, leaderboardConsent:{ allowed:false, noticeVersion:2, changedAt:null } };
  expect(workshopFeedAction(announced)).toBe('Katılmak istiyorum');
  expect(workshopFeedAction({ ...announced, action:'confirm', participation:{ ...member, status:'reserved' } })).toBe('Katılımı onayla');
  expect(workshopFeedAction({ ...announced, action:null, participation:member, status:'approved', room:{ ...announced.room, open:true } })).toBe('Bekleme odasını aç');
  const assignedSession = { ...item.schedule, status:'writing', reviewMinutes:25, scheduleVersion:2 };
  expect(workshopFeedAction({ ...announced, action:null, participation:member, assignedSession })).toBe('Yazma oturumunu aç');
  expect(workshopFeedSchedule({ ...announced, assignedSession })).toMatch(/21:00 · Yaklaşık 40 dk$/);
});
