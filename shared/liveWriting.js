import { liveWritingEventPath } from './liveWritingEvents.js';

export const liveAdminPath = '/live-writing-events';
export const livePollMilliseconds = 6_000;
export const liveSaveMilliseconds = 7_000;
export const liveTextByteLimit = 250_000;
export const liveWritingStages = ['gathering', 'writing', 'writing_paused', 'submission'];
export const liveCompletedStages = ['cancelled', 'postponed', 'completed'];
export const liveActionLabels = {
  announce: 'Duyur', approve: 'Etkinliği onayla', postpone: 'Ertele', cancel: 'Etkinliği iptal et',
  gather: 'Toplanmayı aç', start: 'Etkinliği başlat', pause: 'Yazmayı duraklat',
  resume: 'Yazmaya devam et', extend: 'Ortak süreyi uzat', unrank: 'Puanlamasız tamamla',
  start_mode: 'Başlangıç biçimini değiştir',
  reveal: 'Egzersizi açıkla',
};

export const liveStatLabels = {
  applications: 'Oturumdaki başvurular', assigned: 'Oturuma atanan', awaitingReconfirmation: 'Yeniden onay bekleyen',
  roomEntered: 'Bekleme odasına giriş', inWaitingRoom: 'Şu an bekleme odasında', writingEligible: 'Yazmaya geçmeye uygun',
  confirmed: 'Kesin katılım', attendance: 'Yoklama', enteredWriting: 'Yazmaya giriş',
  recentlyConnected: 'Son 30 sn içinde görülen', early: 'Erken teslim',
  drafts: 'Sunucuda taslağı olan', timelyDrafts: 'Zamanında geçerli taslak', eligible: 'Geçerli nihai teslim',
  invalid: 'Geçersiz metin', late: 'Gecikmiş teslim', recovery: 'Sunucudaki kurtarma kayıtları',
};

// Text is stored and rendered as plain text. Preserve paragraphs and canonicalize line endings.
export const normalizeLiveText = value => value.replace(/\r\n?/g, '\n');
export function countLiveWords(value) {
  return [...value.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu)].length;
}
export function validateLiveText(value, maxWords) {
  const words = countLiveWords(value);
  return { words, valid: words > 0 && words <= maxWords };
}

export function liveServerClock(serverTime, monotonicNow = () => performance.now()) {
  const epoch = Date.parse(serverTime);
  const anchor = monotonicNow();
  return () => epoch + Math.max(0, monotonicNow() - anchor);
}

export function isCurrentLiveSample(sample, previous) {
  return !previous || sample.revision > previous.revision ||
    (sample.revision === previous.revision && Date.parse(sample.serverTime) >= Date.parse(previous.serverTime));
}

export function liveRemaining(room, now) {
  if (['reviewing','review_paused'].includes(room.status) && room.reviewEndsAt) {
    const reference = room.status === 'review_paused' && room.pausedAt ? Date.parse(room.pausedAt) : now;
    return Math.max(0, Date.parse(room.reviewEndsAt) - reference);
  }
  const deadline = room.status === 'submission' ? room.submissionEndsAt : room.writingEndsAt;
  if (!deadline || room.finalizedAt || !['writing', 'writing_paused', 'submission'].includes(room.status)) return null;
  const reference = room.status === 'writing_paused' ? Date.parse(room.pausedAt) : now;
  return Math.max(0, Date.parse(deadline) - reference);
}

export function formatLiveRemaining(milliseconds) {
  if (milliseconds === null) return '—';
  const seconds = Math.ceil(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function pollLiveWriting(read, receive, failed, shouldContinue = () => true) {
  let timer;
  let generation = 0;
  let failures = 0;
  let pending;
  let pendingGeneration;
  const refresh = () => {
    clearTimeout(timer);
    const current = generation;
    if (pending) return pendingGeneration === current ? pending : pending.then(() => {
      if (current === generation) return refresh();
    });
    pendingGeneration = current;
    pending = (async () => {
      let result;
      try {
        result = await read();
        if (current !== generation) return;
        await receive(result);
        failures = 0;
      } catch (error) {
        if (current !== generation) return;
        failures++;
        failed(error);
      } finally {
        if (current === generation && shouldContinue(result)) {
          const delay = Math.min(60_000, livePollMilliseconds * 2 ** Math.min(failures, 4));
          timer = setTimeout(refresh, delay + Math.random() * 1_000);
        }
      }
    })().finally(() => { pending = undefined; });
    return pending;
  };
  return { refresh, pause() { generation++; clearTimeout(timer); } };
}

export function liveWritingApi(request) {
  return eventId => {
    const path = liveWritingEventPath(eventId);
    return {
      room: () => request(`${path}/room`, 'GET'),
      participation: () => request(`${path}/participation`, 'GET'),
      participationCommand: (action, data) => request(`${path}/participation/${action}`, 'POST', data),
      text: () => request(`${path}/text`, 'GET'),
      claim: (writerId, revision, preserveDraft) => request(`${path}/writer`, 'PUT', { writerId, revision, ...(preserveDraft && { preserveDraft:true }) }),
      save: data => request(`${path}/draft`, 'PUT', data),
      submit: data => request(`${path}/submission`, 'PUT', data),
      recover: data => request(`${path}/recovery`, 'PUT', data),
      withdraw: () => request(`${path}/submission`, 'DELETE'),
    };
  };
}
