import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { api, ApiError, activeAccountId } from './api';
import { listPrivateKeys, removePrivate } from './privateVault';
import { DraftEngine, draftKey, fromChapter, reconcile, saveFields, type Draft } from './draftEngine';
import { draftStorage, listDrafts } from './storage';
import type { Chapter } from './types';
import { useSession } from './session';
import { syncReading } from './reading';
import { syncPendingBookmarks } from './offlineReading';
import { studioIndexKey } from './studioStorage';
import { clearFormDrafts, disposeFormEngines, pendingWritingForms } from './formDrafts';
import { syncIssue, stopsSync, SyncBatchError, type SyncIssue, type SyncReport } from './syncResult';

const localApi = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
if (localApi && /^http:\/\/127\.0\.0\.1:\d{1,5}\/api$/.test(localApi)) {
  // USB test builds can reach the backend through ADB without public internet.
  NetInfo.configure({ useNativeReachability: false, reachabilityUrl: `${localApi}/mobile/config`,
    reachabilityTest: async response => response.ok });
}

const engines = new Map<string, DraftEngine>();
const opening = new Map<string, Promise<DraftEngine>>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(fn => fn());
const retryableRead = (error: unknown) => error instanceof ApiError && [0, 429, 500, 502, 503, 504].includes(error.status);
async function readChapter(chapterId: string) {
  const { item } = await api<{ item: Chapter }>(`/chapters/${chapterId}?editor=1`);
  if (item?._id !== chapterId || typeof item.content !== 'string' || typeof item.title !== 'string' || !Number.isSafeInteger(item.revision)) {
    throw new ApiError(502, 'Bölümün sunucu yanıtı doğrulanamadı.');
  }
  return item;
}
function engineFor(draft: Draft) {
  const key = draftKey(draft.userId, draft.chapterId, draft.workId);
  if (!engines.has(key)) engines.set(key, new DraftEngine(draft, draftStorage, async d => {
    if (activeAccountId() !== d.userId) throw new Error('Taslağın hesabıyla yeniden giriş yap.');
    const result = await api<{ item: Chapter }>(`/chapters/${d.chapterId}?editor=1`, 'PUT', saveFields(d));
    return result.item;
  }, changed));
  return engines.get(key)!;
}
export async function openDraft(userId: string, chapterId: string, workId: string) {
  assertDraftAccount(userId);
  const key = draftKey(userId, chapterId, workId);
  if (opening.has(key)) return opening.get(key)!;
  const task = loadDraft(userId, chapterId, workId).finally(() => opening.delete(key));
  opening.set(key, task); return task;
}
function assertDraftAccount(userId: string) {
  if (activeAccountId() !== userId) throw new Error('Taslağın hesabıyla yeniden giriş yap.');
}
async function loadDraft(userId: string, chapterId: string, workId: string) {
  const key = draftKey(userId, chapterId, workId);
  if (engines.has(key)) {
    const existing = engines.get(key)!;
    const network = await NetInfo.fetch();
    assertDraftAccount(userId);
    if (network.isConnected === false || network.isInternetReachable === false) return existing;
    try { const item = await readChapter(chapterId); await existing.refreshRemote(item); }
    catch (error) { if (!retryableRead(error)) throw error; }
    assertDraftAccount(userId);
    return existing;
  }
  let local = await draftStorage.read(key);
  if (local && (local.userId !== userId || local.workId !== workId || local.chapterId !== chapterId)) {
    throw new Error('Bu kayıt açık olan bölümle eşleşmiyor.');
  }
  if (!local) {
    const legacyKey = draftKey(userId, chapterId);
    const legacy = await draftStorage.read(legacyKey);
    if (legacy?.workId === workId && legacy.userId === userId && legacy.chapterId === chapterId) {
      await draftStorage.write(key, legacy);
      if (await draftStorage.read(key)) await removePrivate(userId, [legacyKey]);
      local = legacy;
    }
  }
  if (local) {
    const network = await NetInfo.fetch();
    assertDraftAccount(userId);
    if (network.isConnected === false || network.isInternetReachable === false) { const e = engineFor(local); e.recoveryPending = local.dirty; return e; }
  }
  let draft: Draft;
  try {
    const item = await readChapter(chapterId);
    draft = local ? reconcile(local, item) : fromChapter(item, userId, workId);
  } catch (error) {
    // Only connectivity failures may use the offline copy. Do not bypass authorization.
    if (!local || !retryableRead(error)) throw error;
    assertDraftAccount(userId);
    const e = engineFor(local); e.recoveryPending = local.dirty; return e;
  }
  assertDraftAccount(userId);
  await draftStorage.write(key, draft);
  assertDraftAccount(userId);
  return engineFor(draft);
}
export async function discardLocalDrafts(userId: string) {
  await clearFormDrafts(userId);
  await disposeChapterEngines(userId);
  const chapters = await listPrivateKeys(userId, `draft:${userId}:`);
  const tools = await listPrivateKeys(userId, `tool-form:${userId}:`);
  await removePrivate(userId, [...chapters, ...tools, studioIndexKey(userId)]);
}
async function disposeChapterEngines(userId: string) {
  await Promise.allSettled([...opening].filter(([key]) => key.startsWith(`draft:${userId}:`)).map(([, task]) => task));
  const owned = [...engines.entries()].filter(([, e]) => e.draft.userId === userId);
  await Promise.all(owned.map(([, e]) => e.dispose()));
  owned.forEach(([key]) => engines.delete(key)); changed();
}
export const stopAccountSync = (account: string) => Promise.all([disposeChapterEngines(account), disposeFormEngines(account)]);
export async function removeChapterDraft(userId: string, workId: string, chapterId: string) {
  const key = draftKey(userId, chapterId, workId);
  const engine = engines.get(key);
  if (engine) await engine.dispose();
  await removePrivate(userId, [key, draftKey(userId, chapterId)]);
  engines.delete(key); changed();
}
export async function syncAccount(userId: string): Promise<SyncReport> {
  const report: SyncReport = { issues: [], stopped: false };
  let drafts: Draft[] = [];
  try { drafts = await listDrafts(userId); }
  catch (error) { report.issues.push(syncIssue('storage', 'chapters', 'Cihazdaki bölümler', error)); }
  for (const draft of drafts) {
    if (activeAccountId() !== userId) { report.stopped = true; return report; }
    try {
      const key = draftKey(draft.userId, draft.chapterId, draft.workId);
      const cached = engines.get(key);
      if (!(cached?.draft.dirty ?? draft.dirty)) continue;
      const engine = cached || await openDraft(userId, draft.chapterId, draft.workId);
      if (engine.recoveryPending) {
        const item = await readChapter(draft.chapterId);
        await engine.refreshRemote(item);
      }
      if (!engine.draft.dirty || engine.draft.conflict) continue;
      await engine.sync();
    }
    catch (error) {
      report.issues.push(syncIssue('chapter', draft.chapterId, draft.title, error));
      if (await stopsSync(error)) { report.stopped = true; return report; }
    }
  }
  const forms = await pendingWritingForms(userId).catch(error => {
    report.issues.push(syncIssue('storage', 'writing-forms', 'Cihazdaki notlar ve egzersizler', error));
    return [];
  });
  for (const form of forms) {
    if (activeAccountId() !== userId) { report.stopped = true; return report; }
    try {
      await form.persist().catch(() => form.keep());
      await form.sync();
    } catch (error) {
      report.issues.push(syncIssue('form', form.draft.localId, form.draft.data.title, error));
      if (await stopsSync(error)) { report.stopped = true; return report; }
    }
  }
  const reading = await syncReading(userId);
  report.issues.push(...reading.issues); report.stopped = reading.stopped;
  if (!report.stopped) await syncPendingBookmarks(userId).catch(() => {});
  return report;
}
const Context = createContext({ online: true, tick: 0, sync: async () => {}, error: null as unknown, issues: [] as SyncIssue[] });
export const useSync = () => useContext(Context);
export function SyncProvider({ children }: React.PropsWithChildren) {
  const { user } = useSession(); const [online, setOnline] = useState(true); const [tick, setTick] = useState(0);
  const [failure, setFailure] = useState<{ account: string; error: unknown } | null>(null);
  const error = failure && failure.account === user?._id ? failure.error : null;
  const syncing = useRef(false);
  const sync = async () => {
    if (!user || !online || syncing.current) return;
    syncing.current = true;
    try {
      const report = await syncAccount(user._id);
      // A completed request from an old session must not update the new account's UI.
      if (activeAccountId() === user._id) {
        setFailure(report.issues.length || report.stopped ? { account: user._id, error: new SyncBatchError(report.issues, report.stopped) } : null);
        changed();
      }
    } catch (e) { if (activeAccountId() === user._id) setFailure({ account: user._id, error: e }); } finally { syncing.current = false; }
  };
  useEffect(() => {
    setFailure(null);
    for (const [key, engine] of engines) if (engine.draft.userId !== user?._id) engines.delete(key);
  }, [user?._id]);
  useEffect(() => { const cb = () => setTick(t => t + 1); listeners.add(cb); return () => { listeners.delete(cb); }; }, []);
  useEffect(() => NetInfo.addEventListener(state => setOnline(state.isConnected !== false && state.isInternetReachable !== false)), []);
  useEffect(() => {
    void sync(); const timer = setInterval(() => { void sync(); }, 30000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void sync();
      else if (user) for (const engine of engines.values()) {
        if (engine.draft.userId !== user._id) continue;
        void engine.persist().catch(error => {
          if (activeAccountId() === user._id) setFailure({ account: user._id, error });
        });
      }
    });
    return () => { clearInterval(timer); sub.remove(); };
  // The current user and connectivity own the synchronization lifecycle.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?._id, online]);
  return <Context.Provider value={{ online, tick, sync, error, issues: error instanceof SyncBatchError ? error.issues : [] }}>{children}</Context.Provider>;
}
