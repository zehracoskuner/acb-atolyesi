import { countLiveWords, isCurrentLiveSample, liveCompletedStages, liveRemaining, liveSaveMilliseconds, liveServerClock, normalizeLiveText,
  pollLiveWriting, validateLiveText, type LiveEndpoint, type LiveRoom, type LiveText, type LiveTextResult } from './liveWriting.js';

type StoredDraft = { account: string; eventId: string; text: string; dirty: boolean; writerId: string; baseRevision: number | null;
  savedAt: number; recoveryCopy?: boolean };
type Storage = { read(): Promise<string | null>; write(value: string): void | Promise<void> };
type Options = { account: string; eventId: string; writerId: string; endpoint: LiveEndpoint; storage: Storage; activeAccount: () => string | null };

const statusOf = (error: unknown) => (error as { status?: number } | null)?.status;
const denied = (error: unknown) => [401, 403, 404].includes(statusOf(error) ?? 0);
const unavailable = (error: unknown) => !statusOf(error) || (statusOf(error) ?? 0) >= 500;

export function createLiveWritingSession(options: Options) {
  const { account, eventId, writerId, endpoint, storage, activeAccount } = options;
  let local: StoredDraft = { account, eventId, writerId, text: '', dirty: false, savedAt: 0, baseRevision: null };
  let remote: LiveText | null = null;
  let sample: LiveRoom | undefined;
  let clock = Date.now;
  let verified = false;
  let connection: 'connecting' | 'online' | 'offline' | 'denied' = 'connecting';
  let error: unknown;
  let storageError: unknown;
  let conflict = false;
  let rejected: { draft: number; timeline: number } | undefined;
  let closing = false;
  let leaving = false;
  let ready = false;
  let storageReadFailed = false;
  let active = true;
  let connected = true;
  let localTimer: ReturnType<typeof setTimeout> | undefined;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<LiveTextResult | undefined> | undefined;
  let submitting: Promise<LiveTextResult | undefined> | undefined;
  let writingLocal: Promise<void> | undefined;
  let written = '';
  let persistedAt: number | null = null;
  let persistedText: string | undefined;
  let restoredLocally = false;
  let syncFailures = 0;
  let needsRemoteRead = true;
  let countedText: string | undefined;
  let countedWords = 0;
  const listeners = new Set<() => void>();
  const allowed = () => !closing && activeAccount() === account;
  const notify = () => { for (const listener of listeners) listener(); };
  const room = () => allowed() && connection !== 'denied' ? sample : undefined;
  const hasWriter = () => remote?.writerId === writerId;
  const canEdit = () => ready && verified && !leaving && active && room()?.status === 'writing' &&
    (liveRemaining(sample!, clock()) ?? 0) > 0 && hasWriter() && !conflict && !remote?.submission && !remote?.withdrawnAt;
  const canSubmit = () => {
    const current = room();
    if (!current || !verified || connection !== 'online' || !connected || leaving || !active || conflict ||
        !hasWriter() || remote?.submission || remote?.withdrawnAt || !validateLiveText(local.text, current.maxWords).valid) return false;
    if (canEdit()) return true;
    return current.status === 'submission' && !current.finalizedAt && (liveRemaining(current, clock()) ?? 0) > 0 &&
      !!remote?.timely && remote.draft?.revision === remote.timely.revision && remote.draft.text === local.text;
  };

  function snapshot() {
    const current = room();
    if (countedText !== local.text) { countedText = local.text; countedWords = countLiveWords(local.text); }
    return { room: current, text: allowed() ? local.text : '', words: allowed() ? countedWords : 0,
      remote: allowed() && connection !== 'denied' ? remote : null, connection: allowed() ? connection : 'denied',
      syncing: Boolean(saving), submitting: Boolean(submitting), dirty: allowed() && local.dirty,
      localSavedAt: allowed() ? persistedAt : null, localCurrent: allowed() && local.text === persistedText && !storageError,
      serverSavedAt: current && remote?.draft?.text === local.text ? remote.draft.savedAt : undefined,
      restoredLocally: allowed() && restoredLocally && local.dirty,
      recoverySaved: Boolean(current && local.recoveryCopy && !local.dirty), conflict: allowed() && conflict, error, storageError,
      editable: canEdit(), canSubmit: canSubmit(), writerRequired: Boolean(current?.status === 'writing' && remote?.writerId && !hasWriter()),
      remaining: current && verified ? liveRemaining(current, clock()) : null };
  }

  async function flushLocal() {
    clearTimeout(localTimer);
    if (!allowed() || !ready || storageReadFailed) return;
    while (writingLocal) await writingLocal;
    if (!allowed()) return;
    const value = JSON.stringify(local);
    if (value === written) return;
    const savedAt = local.savedAt;
    const savedText = local.text;
    const pending = (async () => {
      try { await storage.write(value); written = value; persistedAt = savedAt || null; persistedText = savedText; storageError = undefined; }
      catch (failure) { storageError = failure; }
    })();
    writingLocal = pending;
    await pending;
    if (writingLocal === pending) writingLocal = undefined;
    notify();
  }

  function updateText(result: LiveText, acceptRemote = false) {
    remote = result;
    if ((!local.dirty && !local.recoveryCopy) || acceptRemote) {
      local.text = result.submission?.text ?? result.draft?.text ?? '';
      local.dirty = false;
      local.recoveryCopy = false;
    }
    if (result.writerId === writerId) local.baseRevision = result.revision;
  }

  function markFailure(failure: unknown) {
    if (!allowed()) return;
    error = failure;
    if (denied(failure)) { connection = 'denied'; remote = null; poll.pause(); }
    else if (unavailable(failure)) connection = 'offline';
    notify();
  }

  async function readRemote() {
    const result = await endpoint.text();
    if (!allowed() || (remote && result.revision < remote.revision)) return;
    const ownedBefore = hasWriter();
    if (local.dirty && !sample?.technicalEnd) {
      const official = [result.draft?.text, result.submission?.text].includes(local.text);
      const recovered = result.recovery.some(item => item.text === local.text);
      if (official || recovered) { local.dirty = false; local.recoveryCopy = recovered && !official; }
    }
    const diverged = local.dirty && (result.writerId !== writerId || (local.baseRevision !== null && result.revision !== local.baseRevision));
    updateText(result);
    if (rejected && hasWriter() && result.revision === rejected.draft && sample && sample.revision > rejected.timeline) {
      conflict = false;
      rejected = undefined;
    }
    if (diverged || (ownedBefore && !hasWriter())) { conflict = true; local.baseRevision = null; }
  }

  const poll = pollLiveWriting(endpoint.room, async value => {
    if (!allowed() || !active || !connected || leaving || !isCurrentLiveSample(value, sample)) return;
    const writerChanged = value.writer && (!remote || value.writer.revision > remote.revision);
    const shouldRead = needsRemoteRead || connection !== 'online' || !remote || writerChanged || value.status !== sample?.status || value.finalizedAt !== sample?.finalizedAt;
    sample = value;
    clock = liveServerClock(value.serverTime);
    verified = true;
    connection = 'online';
    error = undefined;
    if (shouldRead) {
      needsRemoteRead = true;
      if (!saving) { await readRemote(); needsRemoteRead = false; }
    }
    if (!allowed() || !active || !connected || leaving) return;
    if (!allowed()) return;
    if (remote && !remote.writerId && !remote.submission && !remote.withdrawnAt && value.status === 'writing' &&
        (liveRemaining(value, clock()) ?? 0) > 0 && !saving) {
      await request(() => endpoint.claim(writerId, remote!.revision));
      if (hasWriter()) conflict = false;
    }
    if (shouldRead) void flushLocal();
    if (local.dirty) {
      const nearDeadline = (liveRemaining(value, clock()) ?? Infinity) <= liveSaveMilliseconds;
      if (nearDeadline) { clearTimeout(syncTimer); syncTimer = undefined; }
      scheduleSync(nearDeadline ? 0 : undefined);
    }
    notify();
  }, markFailure, value => allowed() && active && connected && !leaving && connection !== 'denied' &&
    ((Boolean(value?.technicalEnd) && local.dirty) ||
      (!liveCompletedStages.includes(value?.status ?? '') && value?.status !== 'reviewing' && value?.status !== 'results_published')));

  function scheduleSync(delay = liveSaveMilliseconds * 2 ** Math.min(syncFailures, 3)) {
    if (!active || !connected || leaving || !allowed() || syncTimer || !local.dirty || connection !== 'online') return;
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      void sync().catch(() => { /* Reported through the session snapshot. */ });
    }, delay ? delay + Math.random() * 650 : 0);
  }

  async function request(operation: () => Promise<LiveTextResult>, sent?: string, checkRevision = true) {
    if (!allowed()) return;
    while (saving) await saving.catch(() => {});
    if (!allowed()) return;
    const attempt = (async () => {
      const attemptedRevision = local.baseRevision;
      const timelineRevision = sample?.revision;
      try {
        const result = await operation();
        if (!allowed()) return;
        syncFailures = 0;
        error = undefined;
        if (sent !== undefined && local.text === sent) {
          local.dirty = false;
          local.recoveryCopy = !!result.outcome && /recovery|invalid/.test(result.outcome);
        }
        if (result.outcome && /recovery|invalid/.test(result.outcome)) {
          // Keep the exact local copy visible even after the evaluated version has closed.
          remote = result.text;
        } else updateText(result.text);
        await flushLocal();
        return result;
      } catch (failure) {
        syncFailures++;
        if (checkRevision && statusOf(failure) === 409) {
          conflict = true;
          local.baseRevision = null;
          needsRemoteRead = true;
          if (attemptedRevision !== null && timelineRevision !== undefined) rejected = { draft:attemptedRevision, timeline:timelineRevision };
        }
        markFailure(failure);
        throw failure;
      }
    })();
    saving = attempt;
    notify();
    try { return await attempt; }
    finally {
      if (saving === attempt) saving = undefined;
      notify();
    }
  }

  async function sync() {
    if (!allowed() || leaving || !local.dirty || saving || submitting || connection !== 'online' || !sample || !verified) return;
    const { status } = sample;
    if (status === 'writing_paused' || status === 'gathering') return;
    const text = local.text;
    if (sample.technicalEnd) {
      if (!text.trim()) { local.dirty = false; await flushLocal(); return; }
      await request(async () => {
        const result = await endpoint.recover({ text });
        if (!result.text.technicalNoteId) throw Object.assign(new Error('Not Defteri kaydı doğrulanamadı.'), { status:503 });
        return result;
      }, text, false);
    } else if (status !== 'writing' || remote?.submission || remote?.withdrawnAt) {
      await request(() => endpoint.recover({ text }), text, false);
    } else if (canEdit() && local.baseRevision !== null) {
      await request(() => endpoint.save({ writerId, revision: local.baseRevision!, text }), text);
    }
    if (local.dirty && !conflict && local.baseRevision !== null) scheduleSync();
  }

  async function start() {
    if (!allowed() || ready) return;
    try {
      const value = await storage.read();
      const saved = value ? JSON.parse(value) as StoredDraft : null;
      if (!allowed()) return;
      if (saved?.account === account && saved.eventId === eventId && typeof saved.text === 'string') {
        const { text, dirty, savedAt, recoveryCopy } = saved;
        local = { account, eventId, writerId, text, dirty, savedAt, recoveryCopy, baseRevision: saved.writerId === writerId ? saved.baseRevision : null };
        written = value ?? '';
        persistedAt = saved.savedAt || null;
        persistedText = saved.text;
        restoredLocally = saved.dirty && !!saved.text.trim();
      }
    } catch (failure) { storageReadFailed = true; storageError = failure; }
    if (!allowed()) return;
    ready = true;
    notify();
    if (active && connected) void poll.refresh();
  }

  return {
    start, snapshot, flushLocal, sync,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh() { if (ready && active && connected && allowed()) return poll.refresh(); },
    setActive(value: boolean) {
      active = value;
      if (!value) { verified = false; poll.pause(); clearTimeout(syncTimer); syncTimer = undefined; void flushLocal(); notify(); }
      else if (ready && connected && allowed()) void poll.refresh();
    },
    setConnected(value: boolean) {
      if (connected === value) return;
      connected = value;
      if (!value) {
        poll.pause();
        clearTimeout(syncTimer);
        syncTimer = undefined;
        if (connection !== 'denied') connection = 'offline';
        void flushLocal();
        notify();
      } else if (ready && active && allowed()) void poll.refresh();
    },
    async close() {
      if (leaving) return;
      leaving = true;
      active = false;
      poll.pause();
      clearTimeout(syncTimer);
      await flushLocal();
      closing = true;
      notify();
      listeners.clear();
    },
    edit(value: string) {
      if (!canEdit()) return false;
      const text = normalizeLiveText(value);
      if (text === local.text) return true;
      const dirty = Boolean(saving) || text !== (remote?.draft?.text ?? '');
      local = { ...local, text, dirty, recoveryCopy: false, savedAt: Math.max(Date.now(), local.savedAt + 1) };
      restoredLocally = false;
      clearTimeout(localTimer);
      localTimer = setTimeout(() => void flushLocal(), 250);
      scheduleSync();
      notify();
      return true;
    },
    async takeWriter({ keepLocal }: { keepLocal: boolean }) {
      if (!verified || connection !== 'online' || room()?.status !== 'writing' || (liveRemaining(sample!, clock()) ?? 0) <= 0) return;
      await readRemote();
      if (!allowed() || !remote || remote.submission || remote.withdrawnAt) return;
      const needsRecovery = local.dirty || local.recoveryCopy;
      const preserveDraft = Boolean(keepLocal && needsRecovery && remote.draft?.text !== local.text);
      if (!keepLocal && local.dirty) {
        await request(() => endpoint.recover({ text:local.text }), undefined, false);
        if (!allowed() || !remote) return;
      }
      const result = await request(() => endpoint.claim(writerId, remote!.revision, preserveDraft));
      if (!result || !allowed()) return;
      if (!keepLocal && needsRecovery) {
        updateText(result.text, true);
        local.savedAt = Math.max(Date.now(), local.savedAt + 1);
        await flushLocal();
      } else if (keepLocal && local.recoveryCopy) {
        local.dirty = true;
        local.recoveryCopy = false;
      }
      conflict = false;
      rejected = undefined;
      scheduleSync();
      notify();
      return result;
    },
    submit(confirmed: boolean) {
      if (submitting) return submitting;
      if (!confirmed || !canSubmit()) return Promise.resolve(undefined);
      const text = local.text;
      submitting = (async () => {
        if (saving) await saving;
        if (!canSubmit() || local.text !== text || local.baseRevision === null) return;
        return request(() => endpoint.submit({ writerId, revision: local.baseRevision!, text, confirmed: true }), text);
      })().finally(() => { submitting = undefined; notify(); });
      void flushLocal();
      notify();
      return submitting;
    },
    async recover() {
      if (connection !== 'online' || !room() || !local.text.trim() || saving) return;
      const text = local.text;
      return request(() => endpoint.recover({ text }), text, false);
    },
    withdraw() { return request(endpoint.withdraw); },
  };
}
