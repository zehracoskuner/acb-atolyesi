import { formatLiveRemaining, liveServerClock, pollLiveWriting } from './liveWriting.js';
import { liveWritingEventPath, type Attendance, type ParticipationStatus, type RevealedExercise } from './liveWritingEvents.js';
import type { OrganizationKind } from './liveWritingOrganization.js';

export type LobbyTime = { startsAt:string; timeZone:string; number?:number };
export type LobbySlot = LobbyTime & { id:string; number:number; writingMinutes:number; reviewMinutes:number };
export type WorkshopLobby = {
  id:string; rootId:string; name:string; eventNumber:number; seriesNumber?:number; organizationKind?:OrganizationKind;
  beta:boolean; type:'scored'|'unscored'; status:string; approved:boolean; serverTime:string; revision:number; scheduleVersion:number;
  automaticFlow?: boolean; exerciseTitle?: string;
  schedule:LobbySlot; assigned:boolean; previousSchedule:LobbyTime|null; scheduleNote:string|null; criteria:string[];
  rankingEnabled:boolean; trophyEnabled:boolean; criterionAwardsEnabled:boolean; officialPublished?:boolean;
  participation:{ status:ParticipationStatus; attendance:Attendance|null; canConfirm:boolean; canWithdraw:boolean; canDecline:boolean;
    confirmationDeadline:string|null; offer:{ expiresAt:string;version:number }|null; declined:boolean; requestedSession:string|null;
    recentlyApplied:boolean };
  options:LobbySlot[];
  room:{ opensAt:string; closesAt:string; checkInOpen:boolean; admitted:boolean; writingReady:boolean; writingAccess?:boolean; writingEndsAt:string|null };
  exercise:RevealedExercise|null;
  welcomeMessage?:string;
  workshopRules?:string;
  publicationAllowed?:boolean;
  contestCommunityAllowed?:boolean;
  technicalNotice?:string;
  technicalEnd?:string;
};
type Connection = 'checking'|'ready'|'offline'|'reconnecting'|'unavailable'|'denied';
export type LobbySnapshot = { sample:WorkshopLobby|null; connection:Connection; error:unknown; time:number|null; visited:boolean };

export const workshopLobbyPath = (id:string) => `${liveWritingEventPath(id)}/lobby`;
export const workshopWebPath = (id:string) => `/yazi-atolyesi/${encodeURIComponent(id)}`;
export const workshopMobilePath = (id:string) => ({ pathname:'/workshop/[id]' as const, params:{ id } });
export const workshopNoticeEvent = (notice:{type:string;liveWritingEventId?:string}) =>
  notice.type === 'live_writing_session' && /^[a-f\d]{24}$/i.test(notice.liveWritingEventId ?? '') ? notice.liveWritingEventId : undefined;
export const lobbyConnectionText:Record<Connection,string> = {
  checking:'Etkinlik durumu doğrulanıyor', ready:'Bağlantı normal', offline:'Bağlantı kesildi',
  reconnecting:'Yeniden bağlanılıyor', unavailable:'Sunucu geçici olarak yanıt vermiyor', denied:'Katılım kaydı erişilebilir değil',
};

export function lobbyCountdown(time:number|null, deadline?:string|null) {
  return time === null || !deadline ? null : formatLiveRemaining(Math.max(0, Date.parse(deadline) - time));
}

export function workshopLobbyView(sample: WorkshopLobby, time: number | null) {
  const member = sample.participation;
  if (sample.status === 'cancelled') return { title:'Oturum iptal edildi', detail:'Bu oturum için beklemene gerek yok.' };
  if (sample.status === 'postponed') return { title:'Etkinlik ertelendi', detail:'Yeni takvim geçerli. Katılım açıldığında yeniden onay vermen gerekebilir.' };
  if (member.status === 'withdrawn') return { title:'Katılım geri çekildi', detail:'Bu oturumda aktif katılımın bulunmuyor.' };
  if (member.status === 'expired') return member.declined
    ? { title:'Yeni saat reddedildi', detail:'Uygun bir oturum varsa yeni saat talep edebilirsin.' }
    : { title:'Katılım teklifi sona erdi', detail:'Onay süresi doldu. Uygun bir oturum varsa yeni saat talep edebilirsin.' };
  if (member.status === 'offered') return { title:'Yeni oturum teklifi', detail:'Katılımını kesinleştirmek için teklifi süresi içinde kabul et.' };
  if (member.status === 'reserved' && member.canConfirm) return {
    title:'Katılım onayı bekleniyor', detail:sample.previousSchedule ? 'Yeni saati kabul ederek katılımını yeniden onayla.' : 'Oturum için ayrılan yeri onayla.',
  };
  if (member.status === 'reserved' && sample.previousSchedule) return { title:'Yeni saatin belli', detail:'Saat sana uyuyorsa katılımını daha sonra buradan onaylayabilirsin.' };
  if (member.status === 'confirmed') {
    if (sample.room.writingAccess) {
      if (sample.status === 'writing') return { title:'Ortak yazma sürüyor', detail:'Yazma ekranından kalan süreyi ve taslağını görebilirsin.' };
      if (sample.status === 'writing_paused') return { title:'Yazmaya ara verildi', detail:'Ortak süre duraklatıldı. Yazma durumunu kendi ekranından izleyebilirsin.' };
      if (sample.status === 'reviewing') return { title:'Değerlendirme başladı', detail:'Kendi metninin teslim durumuna yazma ekranından ulaşabilirsin.' };
      return { title:'Ortak yazma sona erdi', detail:'Kendi metninin teslim durumuna yazma ekranından ulaşabilirsin.' };
    }
    if (sample.room.admitted || sample.room.checkInOpen) return { title:'Bekleme odası açıldı', detail:sample.automaticFlow ? 'Hazırsan bekleme odasına gir.' : 'Katılımın kesinleşti.' };
    if (!member.attendance && time !== null && time > Date.parse(sample.room.closesAt)) {
      return { title:'Geç katılım süresi doldu', detail:'Bu oturumun yoklama süresi sona erdi.' };
    }
    return { title:sample.automaticFlow ? 'Yerin hazır' : 'Katılım kesinleşti', detail:'Bekleme odası açıldığında giriş yapabilirsin.' };
  }
  if (member.recentlyApplied || member.status === 'reserved') {
    return { title:'Başvuru alındı', detail:'Katılımın onay adımından sonra kesinleşir.' };
  }
  if (sample.approved) return { title:'Yedek listeye alındın', detail:'Oturum açılırsa katılım teklifi alabilirsin.' };
  return { title:'Oturum planlaması bekleniyor', detail:'Atama yapıldığında oturum saatin burada görünecek.' };
}

export function createWorkshopLobby(read:(visit:boolean) => Promise<WorkshopLobby>, monotonic = () => performance.now()) {
  let snapshot:LobbySnapshot = { sample:null, connection:'checking', error:null, time:null, visited:false };
  let connected = true, active = false, closed = false, visit = false;
  let clock:(() => number)|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  const listeners = new Set<(value:LobbySnapshot) => void>();
  function publish(patch:Partial<LobbySnapshot>) {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener(snapshot);
  }
  const poll = pollLiveWriting(() => read(visit), sample => {
    clock = liveServerClock(sample.serverTime, monotonic);
    publish({ sample, time:clock(), connection:'ready', error:null, visited:visit });
  }, error => {
    const denied = [401,403,404].includes((error as { status?:number })?.status ?? 0);
    if (denied) clock = undefined;
    publish({ connection:denied ? 'denied' : 'unavailable', error, ...(denied && { sample:null, time:null }) });
  }, () => active && connected && !closed && snapshot.connection !== 'denied');
  function refresh() {
    return active && connected && !closed ? poll.refresh() : Promise.resolve();
  }
  function verify() {
    poll.pause();
    if (connected && active && !closed) {
      publish({ connection:snapshot.sample ? 'reconnecting' : 'checking', error:null });
      return refresh();
    }
  }
  return {
    snapshot:() => snapshot, refresh:verify,
    subscribe(listener:(value:LobbySnapshot) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setActive(next:boolean) {
      if (next === active) return;
      active = next;
      if (next) {
        timer = setInterval(() => { if (clock) publish({ time:clock() }); }, 1000);
        void verify();
      } else { poll.pause(); clearInterval(timer); }
    },
    setConnected(next:boolean) {
      if (next === connected) return;
      connected = next;
      if (next) verify();
      else { poll.pause(); publish({ connection:'offline', error:null }); }
    },
    setVisit(next:boolean) { if (next !== visit) { visit = next; verify(); } },
    close() { closed = true; poll.pause(); clearInterval(timer); listeners.clear(); },
  };
}
