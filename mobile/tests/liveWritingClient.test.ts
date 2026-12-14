import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { countLiveWords, liveRemaining, liveServerClock, validateLiveText, type LiveEndpoint, type LiveRoom, type LiveText } from '../../shared/liveWriting.js';
import { createLiveWritingSession } from '../../shared/liveWritingClient';
import { localEventTime } from '../../shared/liveWritingAdmin';

const time = '2026-12-11T14:00:00.000Z';
const room: LiveRoom = { id: 'event', name: 'Canlı yazı', status: 'writing', startsAt: time, writingStartedAt: time,
  timeZone: 'Europe/Istanbul', revision: 3, serverTime: time, writingEndsAt: '2026-12-11T14:15:00.000Z',
  maxWords: 500, writingMinutes: 15, reviewMinutes: 20, extendedMinutes: 0, pausedMilliseconds: 0, checkedIn: 1,
  participant: { status: 'confirmed', attendance: { at: time, kind: 'on_time' } },
  exercise: { title: 'Kıyı', prompt: 'Yazmaya başla', constraints: '', gain: '', category: 'serbest', level: 'başlangıç' },
};
const writerId = 'writer';
const empty: LiveText = { revision: 1, writerId, draft: null, submission: null, withdrawnAt: null, recovery: [] };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(time)); });
afterEach(() => { vi.useRealTimers(); });

function fixture() {
  let owner = 'author';
  let disk: string | null = null;
  let available = true;
  let latest = room;
  let remote = empty;
  let failLocalWrite = false;
  const claim = vi.fn(async (next: string) => ({ text: remote = { ...remote, writerId: next, revision: remote.revision + 1 } }));
  const save = vi.fn(async ({ text }: { text: string }) => {
    const revision = remote.revision + 1;
    remote = { ...remote, revision, draft: { text, words: countLiveWords(text), revision, savedAt: time } };
    return { text: remote, outcome: 'saved' };
  });
  const recover = vi.fn(async ({ text }: { text: string }) => {
    remote = { ...remote, recovery: [{ text, key: 'recovered', words: countLiveWords(text), revision: remote.revision, savedAt: time }] };
    return { text: remote, outcome: 'recovery' };
  });
  const endpoint: LiveEndpoint = {
    room: async () => { if (!available) throw new Error('offline'); return { ...latest, writer:{ writerId:remote.writerId, revision:remote.revision } }; }, text: async () => remote,
    claim,
    save, recover, participation: async () => ({}), participationCommand: async () => ({}),
    submit: vi.fn(async () => ({ text: remote })), withdraw: async () => ({ text: remote }),
  };
  return { open: (id = writerId) => createLiveWritingSession({ account: 'author', eventId: 'event', writerId: id,
    endpoint, activeAccount: () => owner, storage: { read: async () => disk, write: raw => {
      if (failLocalWrite) throw Error('Yerel depolama dolu');
      disk = raw;
    } } }),
  offline: () => { available = false; }, online: () => { available = true; }, switchAccount: () => { owner = 'other'; },
  updateRoom: (value: LiveRoom) => { latest = value; }, disk: () => disk, save, recover, claim, endpoint,
  setRemote: (value: LiveText) => { remote = value; },
  fillStorage: () => { failLocalWrite = true; },
  replaceWriter: () => { remote = { ...remote, writerId: 'other-writer', revision: remote.revision + 1 }; } };
}

it('Türkçe kelime sınırlarını ve cihaz saatinden bağımsız görsel süreyi hesaplar', () => {
  expect(countLiveWords(' İstanbul’da\n\n  İğde,  üç! Çag\u0306daş ')).toBe(4);
  expect(validateLiveText('…   \t', 500)).toEqual({ words: 0, valid: false });
  expect(countLiveWords("İzmir'de\n\n🙂     uzun-birleşik; güneşışığındakigölgeler.")).toBe(4);
  expect(validateLiveText('İki kelime', 1).valid).toBe(false);
  let monotonic = 30;
  const clock = liveServerClock(time, () => monotonic);
  vi.setSystemTime(new Date('2040-01-01T00:00:00Z'));
  monotonic += 3_000;
  expect(liveRemaining(room, clock())).toBe(897_000);
  vi.setSystemTime(new Date('2020-01-01T00:00:00Z'));
  monotonic += 2_000;
  expect(liveRemaining(room, clock())).toBe(895_000);
  expect(liveRemaining({ ...room, status: 'writing_paused', pausedAt: time }, clock())).toBe(900_000);
  expect(localEventTime(time, 'Europe/Istanbul')).toBe('2026-12-11T17:00');
});

it('çevrimdışı yazıyı tutar, arka plan ve yeniden açılma sonrası yalnızca kendi hesabına yükler', async () => {
  const store = fixture();
  const first = store.open();
  await first.start();
  await first.refresh();
  store.offline();
  await first.refresh();
  expect(first.snapshot().connection).toBe('offline');
  expect(first.edit('Kıyıya\r\n\r\nulaştı.')).toBe(true);
  first.setActive(false);
  await first.flushLocal();
  await first.close();
  expect(store.disk()).toContain('Kıyıya');
  const resumed = store.open();
  await resumed.start();
  await resumed.refresh();
  expect(resumed.snapshot()).toMatchObject({ text: 'Kıyıya\n\nulaştı.', dirty: true, room: undefined, editable:false });
  expect(resumed.edit('Oturumun süresi doğrulanmadı')).toBe(false);
  expect(store.save).not.toHaveBeenCalled();
  store.online();
  await resumed.refresh();
  await vi.advanceTimersByTimeAsync(8_000);
  expect(store.save).toHaveBeenCalledTimes(1);
  expect(resumed.snapshot().dirty).toBe(false);
  store.switchAccount();
  expect(resumed.snapshot()).toMatchObject({ text: '', room: undefined, remote: null });
  await resumed.close();
});

it('teknik kapanıştan sonra cihaz kopyasını ancak Not Defteri makbuzuyla eşitlenmiş sayar', async () => {
  const store = fixture();
  const first = store.open();
  await first.start();
  await first.refresh();
  first.setConnected(false);
  const text = 'Bağlantı kesikken yazılmış yerel kopya.';
  expect(first.edit(text)).toBe(true);
  await first.close();
  store.updateRoom({ ...room, status:'cancelled', revision:4, technicalEnd:'Teknik kesinti' });
  const resumed = store.open();
  await resumed.start();
  await resumed.refresh();
  await expect(resumed.sync()).rejects.toThrow('Not Defteri kaydı doğrulanamadı');
  expect(resumed.snapshot()).toMatchObject({ dirty:true, text });
  store.recover.mockImplementationOnce(async () => ({ text:{ ...empty, technicalNoteId:'confirmed-note' }, outcome:'recovery' }));
  await resumed.refresh();
  await resumed.sync();
  expect(resumed.snapshot()).toMatchObject({ dirty:false, text, remote:{ technicalNoteId:'confirmed-note' } });
  await resumed.close();
});

it('gecikmiş oda verisini atar ve çakışan çevrimdışı kopyanın üzerine yazmaz', async () => {
  const store = fixture();
  const session = store.open();
  await session.start();
  await session.refresh();
  store.updateRoom({ ...room, revision: 2, status: 'gathering', exercise: null });
  await session.refresh();
  expect(session.snapshot().room?.status).toBe('writing');
  store.offline();
  await session.refresh();
  expect(session.edit('Ayrı metin')).toBe(true);
  store.replaceWriter();
  store.updateRoom({ ...room, revision: 4 });
  store.online();
  await session.refresh();
  expect(session.snapshot()).toMatchObject({ text: 'Ayrı metin', conflict: true });
  expect(store.save).not.toHaveBeenCalled();
  await session.recover();
  expect(store.recover).toHaveBeenCalledWith({ text: 'Ayrı metin' });
  await session.close();
});

it('claims an empty server session once and detects changes to its writer during the same phase', async () => {
  const store = fixture();
  store.setRemote({ ...empty, writerId:null, revision:0 });
  const session = store.open();
  await session.start();
  await session.refresh();
  expect(store.claim).toHaveBeenCalledExactlyOnceWith(writerId,0);
  expect(session.snapshot().editable).toBe(true);
  expect(session.edit('İlk taslak 🙂')).toBe(true);
  await vi.advanceTimersByTimeAsync(16_000);
  expect(store.save).toHaveBeenCalledTimes(1);
  expect(session.edit('Geri alınan ek')).toBe(true);
  expect(session.edit('İlk taslak 🙂')).toBe(true);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(store.save).toHaveBeenCalledTimes(1);
  store.replaceWriter();
  await session.refresh();
  expect(session.snapshot()).toMatchObject({ editable:false, conflict:true, writerRequired:true, text:'İlk taslak 🙂' });
  expect(session.edit('Eski sekme')).toBe(false);
  expect(store.claim).toHaveBeenCalledTimes(1);
  await session.close();
});

it('coalesces confirmed submissions and reads a lost receipt from the server', async () => {
  const store = fixture();
  const session = store.open();
  const text = 'Yağmurun ardından ışık';
  store.endpoint.submit = vi.fn(async () => {
    store.setRemote({ ...empty, revision:2, submission:{ text, revision:2, words:3, savedAt:time, submittedAt:time,
      kind:'early', eligible:true, anonymousCode:'receipt' } });
    throw new Error('Connection lost after commit');
  });
  await session.start();
  await session.refresh();
  session.edit(text);
  await session.submit(false);
  expect(store.endpoint.submit).not.toHaveBeenCalled();
  const first = session.submit(true);
  expect(session.submit(true)).toBe(first);
  await expect(first).rejects.toThrow('Connection lost');
  expect(session.snapshot().remote?.submission).toBeNull();
  await session.refresh();
  expect(session.snapshot()).toMatchObject({ editable:false, dirty:false, remote:{ submission:{ text, kind:'early' } } });
  await session.submit(true);
  expect(store.endpoint.submit).toHaveBeenCalledTimes(1);
  await session.close();
});

it('revalidates a draft rejected during a pause without handing it to another writer', async () => {
  const store = fixture();
  const originalSave = store.endpoint.save;
  store.endpoint.save = vi.fn(async () => { throw Object.assign(new Error('pause'), { status:409 }); });
  const session = store.open();
  await session.start();
  await session.refresh();
  session.edit('Ortak süre durdu.');
  await expect(session.sync()).rejects.toThrow('pause');
  store.updateRoom({ ...room, status:'writing_paused', revision:4, pausedAt:time });
  await session.refresh();
  expect(session.snapshot()).toMatchObject({ conflict:false, editable:false, text:'Ortak süre durdu.' });
  store.endpoint.save = originalSave;
  store.updateRoom({ ...room, revision:5, extendedMinutes:1 });
  await session.refresh();
  expect(session.snapshot().editable).toBe(true);
  await session.sync();
  expect(store.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text:'Ortak süre durdu.' }));
  await session.close();
});

it('leaves an unreadable local draft untouched while showing the storage failure', async () => {
  const store = fixture();
  const write = vi.fn();
  const session = createLiveWritingSession({ account:'author', eventId:'event', writerId, endpoint:store.endpoint,
    activeAccount:() => 'author', storage:{ read:async () => { throw new Error('private store unavailable'); }, write } });
  await session.start();
  await session.refresh();
  expect(session.edit('Yeni kişisel metin.')).toBe(true);
  await session.flushLocal();
  expect(session.snapshot()).toMatchObject({ text:'Yeni kişisel metin.', localCurrent:false, storageError:expect.any(Error) });
  expect(write).not.toHaveBeenCalled();
  await session.close();
});

it('recovers the offline copy after the deadline even when the local write fails', async () => {
  const store = fixture();
  const session = store.open();
  await session.start();
  await session.refresh();
  session.setConnected(false);
  store.fillStorage();
  expect(session.edit('Henüz doğrulanmamış metin')).toBe(true);
  await session.flushLocal();
  expect(session.snapshot()).toMatchObject({ dirty: true, storageError: expect.any(Error) });
  store.updateRoom({ ...room, status: 'submission', revision: 4, finalizedAt: '2026-12-11T14:17:00.000Z' });
  session.setConnected(true);
  await session.refresh();
  await vi.advanceTimersByTimeAsync(8_000);
  expect(store.save).not.toHaveBeenCalled();
  expect(store.recover).toHaveBeenCalledExactlyOnceWith({ text: 'Henüz doğrulanmamış metin' });
  expect(session.snapshot()).toMatchObject({ text: 'Henüz doğrulanmamış metin', dirty: false });
  await session.close();
});
