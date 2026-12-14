import { liveRemaining, liveSaveMilliseconds, liveServerClock, pollLiveWriting } from './liveWriting.js';
import { liveWritingEventPath } from './liveWritingEvents.js';

export const scoreLabels = ['Geliştirilebilir', 'Kısmen başarılı', 'Başarılı', 'Çok başarılı', 'Etkileyici'];
export const feedbackPrompt = 'Yazara söylemek istediğin bir şey var mı?';
export const feedbackHint = 'Metinde sevdiğin veya geliştirilebileceğini düşündüğün bir noktayı paylaşabilirsin.';

export type FeedbackParts = Partial<Record<'liked' | 'improve', string>>;
export type EvaluationInput = { scores?: Record<string, number>; feedback?: string; feedbackParts?: FeedbackParts };
export type EvaluationReview = { assignment: string; status: string; revision: number; extra?: boolean; text?: string; receipt?: string | null; lateReceipt?: string | null;
  invalid?: boolean; reported?: boolean; lateFeedback?: string; lateFeedbackParts?: FeedbackParts;
  review?: { scores: { criterion: string; score: number }[]; feedback: string; feedbackParts?: FeedbackParts } | null };
export type EvaluationSample = {
  id?: string; name?: string; organizationKind?: 'meetup' | 'contest'; seriesNumber?: number; eventNumber?: number; sessionNumber?: number;
  beta?: boolean; extraAvailable?: boolean; resultsPublished?: boolean; agreement?: { accepted:boolean; version:number; label:string };
  status: string; serverTime: string; reviewEndsAt: string | null; lateEndsAt: string | null; pausedAt: string | null; feedbackLimit: number;
  reviewLiveEndsAt?: string | null;
  suggestedExtrasRemaining?:number;
  reviewAsyncOpen?:boolean;
  technicalNotice?:string;
  feedbackFields?: Record<'liked' | 'improve', string>; reminder?: string; emptyFeedbackAllowed?: boolean; scoresRequired?: boolean;
  scoring: { version: number; criteria: { id: string; label: string; question?: string }[]; minScore: number; maxScore: number } | null;
  items: EvaluationReview[]; progress: { enteredWriting: boolean; validSubmission: boolean; required: number; completed: number; feedbackCount?: number;
    partiallyCompleted: boolean; completedRequired: boolean; assignedExtra?:number; completedExtra: number; technicalIssue: boolean };
};
type Action = 'reading' | 'draft' | 'complete' | 'decline' | 'late';
type Command = EvaluationInput & { action: Action; requestId: string; revision: number };
export type EvaluationPending = Record<string, Command & { localOnly?: boolean }>;
type Cache = { account: string; eventId: string; sample: EvaluationSample | null; pending: EvaluationPending; checkedAt: number; textUntil: number; expires: number };
type Storage = { read(): Promise<string | null>; write(value: string): Promise<unknown> | void; clear(): Promise<unknown> | void;
  writePending?(pending: EvaluationPending): Promise<unknown> };
type Request = <T>(path: string, method: string, body?: unknown) => Promise<T>;

export type ContestReading = { assignment:string; text:string; expiresAt:string; endsAt:string; criteria:{ id:string; label:string }[] };
export function contestReadingApi(request:Request,event:string,noticeVersion:number) {
  const path = `${liveWritingEventPath(event)}/community`;
  const assignment = (id:string) => `${path}/${encodeURIComponent(id)}`;
  return {
    next:() => request<{item:ContestReading|null}>(`${path}/assignment`,'POST',{ noticeVersion }),
    check:(id:string) => request<{active:boolean}>(assignment(id),'GET'),
    submit:(id:string,requestId:string,scores:Record<string,number>,feedback:string) =>
      request<{saved:boolean}>(assignment(id),'PUT',{ requestId,scores,feedback }),
    report:(id:string,reason:string) => request<{reported:boolean}>(`${assignment(id)}/report`,'POST',{ reason }),
  };
}

export function communityTimeRemaining(endsAt:string, now = Date.now()) {
  const minutes = Math.max(0,Math.ceil((Date.parse(endsAt)-now)/60_000));
  if (!minutes) return 'Süre doldu';
  const days = Math.floor(minutes/1440), hours = Math.floor((minutes%1440)/60);
  return days ? `${days} gün ${hours} saat kaldı` : hours ? `${hours} saat ${minutes%60} dk kaldı` : `${minutes} dk kaldı`;
}

const lease = 10 * 60_000;
const retention = 24 * 60 * 60_000;
const authorizationLost = (error: unknown) => [401, 403, 404].includes((error as { status?: number })?.status ?? 0);
export const withoutEvaluationText = (sample: EvaluationSample | null): EvaluationSample | null =>
  sample && ({ ...sample, items: sample.items.map(({ text: _text, ...row }) => row) });
const withoutText = withoutEvaluationText;
export const evaluationAvailable = (row?: EvaluationReview) => ['pending', 'reading', 'draft'].includes(row?.status ?? '') && !row?.invalid;

export function liveEvaluationApi(request: Request, eventId: string) {
  const path = liveWritingEventPath(eventId);
  return {
    read: () => request<EvaluationSample>(`${path}/reviews`, 'GET'),
    save: (assignment: string, command: Command) => request<EvaluationReview & { lateFeedbackSaved?: boolean }>(
      `${path}/reviews/${encodeURIComponent(assignment)}`, 'PUT', command),
    extra: (requestId: string) => request<{ assignment: string | null }>(`${path}/reviews/extra`, 'POST', { requestId }),
    technical: () => request<{ technicalIssue: boolean }>(`${path}/reviews/technical`, 'POST', {}),
    agree: (noticeVersion: number) => request<{ accepted:boolean }>(`${path}/reviews/agreement`, 'POST', { noticeVersion }),
    report: (feedbackId: string, reason: string, kind: 'regular' | 'late' | 'text') =>
      request<{ reported: boolean }>(`${path}/reviews/${encodeURIComponent(feedbackId)}/report`, 'POST', { reason, kind }),
    results: () => request<unknown>(`${path}/results`, 'GET'),
    archive: () => request<unknown>(`${path}/archive`, 'GET'),
  };
}

export function validEvaluationCache(raw: string, now = Date.now()): Cache | null {
  try {
    const data = JSON.parse(raw) as Cache;
    return data && data.expires > now && data.checkedAt <= now && typeof data.pending === 'object' && data.pending ? data : null;
  } catch { return null; }
}

export function createLiveEvaluationSession({ account, eventId, activeAccount, endpoint, storage, uuid, wall = Date.now,
  monotonic = () => performance.now() }: {
  account: string; eventId: string; activeAccount: () => string | null; endpoint: ReturnType<typeof liveEvaluationApi>;
  storage: Storage; uuid: () => string; wall?: () => number; monotonic?: () => number;
}) {
  let cache: Cache = { account, eventId, sample: null, pending: {}, checkedAt: wall(), textUntil: 0, expires: 0 };
  let currentClock: (() => number) | undefined;
  let active = true;
  let connected = true;
  let initialized = false;
  let closed = false;
  let blocked = false;
  let error: unknown;
  let storageError: unknown;
  let localChanges = 0;
  let persistedChanges = 0;
  let unreachable = false;
  let syncing = false;
  let localTimer: ReturnType<typeof setTimeout> | undefined;
  let extraId: string | undefined;
  let expireTimer: ReturnType<typeof setTimeout>;
  let serveUntil = 0;
  let io: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const conflicts = new Set<string>();
  const inaccessible = new Set<string>();
  const autosave = new Map<string, number>();
  const ownAccount = () => !closed && account === activeAccount();
  const permitted = () => !blocked && ownAccount();
  const ownPending = () => permitted() || (!!storage.writePending && ownAccount());
  const notify = () => listeners.forEach(listener => listener());
  const readable = () => permitted() && active && cache.sample?.status === 'reviewing' && wall() < cache.textUntil &&
    monotonic() < serveUntil && (!currentClock || currentClock() < Date.parse(cache.sample.reviewEndsAt ?? ''));
  const lateAllowed = () => permitted() && !!cache.sample?.lateEndsAt &&
    (currentClock ? currentClock() < Date.parse(cache.sample.lateEndsAt) : cache.expires > wall());
  const persist = (erase = false) => {
    const raw = JSON.stringify(cache);
    // Accept the author's own draft while the account is still bound. A later
    // logout can clear the transient cache without cancelling this write.
    let durable: Promise<unknown> | undefined;
    if (!erase && permitted()) {
      try { durable = storage.writePending?.({ ...cache.pending }); }
      catch (cause) { durable = Promise.reject(cause); }
    }
    void durable?.catch(() => {});
    const next = io.catch(() => {}).then(async () => {
      await durable;
      return erase ? storage.clear() : permitted() ? storage.write(raw) : undefined;
    });
    io = next;
    return next;
  };
  const failedStorage = (cause: unknown) => { storageError = cause; notify(); };
  function flush() {
    clearTimeout(localTimer);
    localTimer = undefined;
    const changes = localChanges;
    return persist().then(() => { persistedChanges = Math.max(persistedChanges,changes); storageError = undefined; notify(); },
      cause => { failedStorage(cause); throw cause; });
  }
  function scheduleExpiry() {
    clearTimeout(expireTimer);
    if (cache.textUntil <= wall()) return;
    expireTimer = setTimeout(() => {
      cache = { ...cache, sample: withoutText(cache.sample), textUntil: 0 };
      void persist().catch(failedStorage);
      notify();
    }, Math.min(cache.textUntil - wall(), Math.max(0, serveUntil - monotonic())));
  }
  function failed(cause: unknown) {
    error = cause;
    unreachable = !(cause as { status?: number })?.status || ((cause as { status?: number })?.status ?? 0) >= 500;
    if (authorizationLost(cause)) {
      if (localTimer && storage.writePending && ownAccount()) void flush().catch(() => {});
      blocked = true;
      cache = { ...cache, sample: null, pending: storage.writePending ? cache.pending : {}, textUntil: 0 };
      void persist(true).catch(() => {});
    }
    notify();
  }
  const poll = pollLiveWriting(async () => {
    if (!permitted()) throw Error('Oturum değişti.');
    return endpoint.read();
  }, async sample => {
    if (!permitted()) return;
    if (sample.id && sample.id !== eventId) { failed(Object.assign(Error('Oturum eşleşmedi.'), { status:404 })); return; }
    error = undefined;
    unreachable = false;
    if (inaccessible.size) sample = { ...sample, items:sample.items.filter(row => !inaccessible.has(row.assignment)) };
    currentClock = liveServerClock(sample.serverTime, monotonic);
    const now = wall();
    const remaining = Math.max(0, Date.parse(sample.reviewEndsAt ?? '') - currentClock());
    const textTime = sample.status === 'reviewing' && Number.isFinite(remaining) ? Math.min(lease, remaining) : 0;
    serveUntil = monotonic() + textTime;
    const serverRetention = sample.lateEndsAt ? Date.parse(sample.lateEndsAt) - currentClock() : retention;
    cache = { ...cache, sample: textTime ? sample : withoutText(sample), checkedAt: now, textUntil: now + textTime,
      expires: now + Math.max(0, Math.min(retention, serverRetention)) };
    if (sample.status === 'cancelled') {
      cache = { ...cache, sample: null, pending: storage.writePending ? cache.pending : {}, textUntil: 0, expires: 0 };
      await persist(true).catch(failedStorage);
      notify();
      return;
    }
    scheduleExpiry();
    notify();
    for (const [assignment, command] of Object.entries(cache.pending)) {
      if (!active || !connected || !permitted()) break;
      const row = sample.items.find(item => item.assignment === assignment);
      if (!row) { conflicts.add(assignment); continue; }
      const received = command.action === 'late' ? row.lateReceipt === command.requestId :
        row.receipt === command.requestId && (command.action !== 'complete' || row.status === 'completed');
      if (received) {
        if (cache.pending[assignment] === command) delete cache.pending[assignment];
        conflicts.delete(assignment);
        continue;
      }
      if (conflicts.has(assignment)) continue;
      if (command.localOnly || (command.action === 'draft' && (autosave.get(assignment) ?? 0) > monotonic())) continue;
      if (row.status === 'completed' || (command.action === 'late' && !!row.lateReceipt)) {
        conflicts.add(assignment);
        continue;
      }
      if (command.action === 'late' ? !lateAllowed() || row.status !== 'expired' || !!row.lateReceipt : !readable() || !evaluationAvailable(row)) continue;
      if (row.revision !== command.revision) { conflicts.add(assignment); continue; }
      try {
        syncing = true; notify();
        const { localOnly: _localOnly, ...payload } = command;
        const result = await endpoint.save(assignment, payload);
        if (!permitted()) break;
        if ((command.action === 'complete' && (result.status !== 'completed' || result.receipt !== command.requestId)) ||
            (command.action === 'late' && !result.lateFeedbackSaved)) throw Error('Değerlendirme makbuzu doğrulanamadı.');
        const latest = cache.pending[assignment];
        if (latest === command) delete cache.pending[assignment];
        else if (latest && command.action !== 'late') latest.revision = result.revision;
        if (command.action === 'late' && result.lateFeedbackSaved) {
          row.lateReceipt = command.requestId;
          row.lateFeedbackParts = command.feedbackParts;
          row.lateFeedback = command.feedback ?? [command.feedbackParts?.liked, command.feedbackParts?.improve].filter(Boolean).join('\n\n');
        } else Object.assign(row, { ...result, text: row.text });
        conflicts.delete(assignment);
      } catch (cause) {
        if ((cause as { status?: number })?.status === 409) conflicts.add(assignment);
        else if ((cause as { status?: number })?.status === 400) {
          if (cache.pending[assignment] === command) cache.pending[assignment] = { ...command, action:'draft', localOnly:true };
          error = cause;
        }
        else if ((cause as { status?: number })?.status === 404 && permitted()) {
          delete row.text;
          inaccessible.add(assignment);
          conflicts.add(assignment);
        } else { failed(cause); break; }
      } finally { syncing = false; }
    }
    if (permitted()) await flush().catch(() => {});
    notify();
  }, failed, () => active && connected && permitted());

  async function start() {
    if (initialized) return;
    const raw = await storage.read().catch(cause => { failedStorage(cause); return null; });
    if (!permitted()) return;
    const saved = raw && validEvaluationCache(raw, wall());
    if (saved && saved.account === account && saved.eventId === eventId) {
      cache = saved;
      serveUntil = monotonic() + Math.max(0, saved.textUntil - wall());
      if (saved.textUntil <= wall()) { cache.sample = withoutText(cache.sample); await persist().catch(failedStorage); }
      scheduleExpiry();
    } else if (raw) await persist(true).catch(failedStorage);
    initialized = true;
    notify();
    if (connected && active) await poll.refresh();
  }
  function stage(assignment: string, action: Action, input: EvaluationInput = {}, options: { auto?: boolean; localOnly?: boolean } = {}) {
    const row = cache.sample?.items.find(item => item.assignment === assignment);
    const late = row?.status === 'expired' && !row.lateReceipt;
    if (!permitted() || !row || cache.sample?.agreement?.accepted === false ||
        !(action === 'late' ? late && lateAllowed() : (readable() && evaluationAvailable(row) && row.text !== undefined) ||
          (action === 'draft' && options.localOnly && late))) {
      throw Error('Atama şu anda değiştirilemiyor.');
    }
    if (cache.pending[assignment]?.action === 'complete' && !conflicts.has(assignment) && !late && action !== 'late') {
      throw Error('Bu atama için teslim bekliyor.');
    }
    const previous = cache.pending[assignment];
    if (action === 'late' && previous?.action === 'late') return io;
    if (action === 'reading' && previous) return persist();
    let content = input;
    if (action === 'draft' || action === 'complete') {
      const savedScores = row.review?.scores.length ? Object.fromEntries(row.review.scores.map(score => [score.criterion, score.score])) : undefined;
      const scores = input.scores ?? previous?.scores ?? savedScores;
      const savedParts = previous?.feedbackParts ?? (previous?.feedback === undefined ? row.review?.feedbackParts : undefined);
      const feedbackParts = input.feedbackParts ? { ...savedParts, ...input.feedbackParts } :
        input.feedback === undefined ? savedParts : undefined;
      content = { ...(scores && { scores }), ...(feedbackParts ? { feedbackParts } :
        { feedback: input.feedback ?? previous?.feedback ?? row.review?.feedback ?? '' }) };
    }
    cache.pending[assignment] = { ...content, action, requestId: uuid(), revision: row.revision, ...(options.localOnly && { localOnly:true }) };
    localChanges++;
    if (options.auto) autosave.set(assignment, monotonic() + liveSaveMilliseconds);
    conflicts.delete(assignment);
    error = undefined;
    notify();
    if (options.auto) {
      clearTimeout(localTimer);
      localTimer = setTimeout(() => void flush().catch(() => {}), 160);
      return Promise.resolve();
    }
    return flush().finally(() => {
      if (connected && active && permitted()) void poll.refresh();
    });
  }
  return {
    start, stage, flush, refresh: () => initialized && connected && active && permitted() ? poll.refresh() : Promise.resolve(),
    async extra() {
      if (!permitted() || !readable() || !connected || !cache.sample?.extraAvailable) return null;
      extraId ??= uuid();
      const result = await endpoint.extra(extraId).catch(cause => { if (authorizationLost(cause)) failed(cause); throw cause; });
      extraId = undefined;
      await poll.refresh();
      return result.assignment;
    },
    async agree() {
      const version = cache.sample?.agreement?.version;
      if (!permitted() || !connected || !version) return;
      await endpoint.agree(version).catch(cause => { if (authorizationLost(cause)) failed(cause); throw cause; });
      await poll.refresh();
    },
    async report(assignment: string, reason: string) {
      if (!readable() || !connected || !cache.sample?.items.some(row => row.assignment === assignment && row.text)) return;
      const result = await endpoint.report(assignment, reason, 'text').catch(cause => { if (authorizationLost(cause)) failed(cause); throw cause; });
      if (result.reported && permitted()) await poll.refresh();
    },
    async discard(assignment: string) {
      if (!permitted() || !conflicts.has(assignment)) return;
      delete cache.pending[assignment];
      conflicts.delete(assignment);
      notify();
      await flush();
    },
    retain(assignment: string) {
      const draft = cache.pending[assignment];
      if (!conflicts.has(assignment) || !draft) return Promise.resolve();
      const { scores, feedback, feedbackParts } = draft;
      return stage(assignment, 'draft', { scores, feedback, feedbackParts });
    },
    snapshot: () => ({
      sample: permitted() ? readable() ? cache.sample : withoutText(cache.sample) : null,
      pending: ownPending() ? Object.fromEntries(Object.entries(cache.pending).map(([id, command]) => [id, { ...command }])) : {},
      conflicts: ownPending() ? [...conflicts] : [], error, storageError, offline: !connected || unreachable, syncing, persisting:localChanges > persistedChanges,
      denied: blocked, lateAllowed:lateAllowed(), remaining: cache.sample && permitted() && currentClock ? liveRemaining(cache.sample, currentClock()) : null,
    }),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setConnected(next: boolean) { connected = next; if (!next) poll.pause(); else if (initialized && active && permitted()) void poll.refresh(); notify(); },
    setActive(next: boolean) { active = next; if (!next) { poll.pause(); if (localTimer) void flush().catch(() => {}); }
      else if (initialized && connected && permitted()) void poll.refresh(); notify(); },
    async close(clear = false) {
      active = false; poll.pause(); clearTimeout(expireTimer); clearTimeout(localTimer); listeners.clear();
      if (clear) { closed = true; await persist(true).catch(() => {}); }
      else { if (initialized && permitted()) await flush().catch(() => {}); closed = true; await io.catch(() => {}); }
    },
  };
}
