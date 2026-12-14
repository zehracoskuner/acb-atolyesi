import { adminGet, adminPatch, apiDelete, apiGet, apiPatch, apiPost, apiPut } from './api';
import { getSession, subscribeSession } from './session';
import { liveWritingApi } from '../../../shared/liveWriting.js';
import { createLiveWritingSession } from '../../../shared/liveWritingClient.ts';
import { createLiveEvaluationSession, liveEvaluationApi } from '../../../shared/liveWritingEvaluationClient.ts';
import { eraseLiveEvaluationBrowserDrafts, evaluationBrowserStorage } from './liveWritingEvaluationStorage';
import { personalResultApi, resultArchivePage } from '../../../shared/liveWritingPersonalResult.ts';
import { resultAppearanceApi, resultThemeAdminApi } from '../../../shared/liveWritingResultAppearance.ts';

const activeAccount = () => getSession().user?._id ?? null;
const prefix = account => `acb:live-writing:v1:${encodeURIComponent(account)}:`;
const draftPrefix = (account, id) => `${prefix(account)}${encodeURIComponent(id)}:`;
function requestLiveWriting(path, method, body) {
  if (method === 'GET') return apiGet(path, { timeoutMs: 15_000 });
  if (method === 'POST') return apiPost(path, body, { timeoutMs: 15_000 });
  if (method === 'PATCH') return apiPatch(path, body, { timeoutMs: 15_000 });
  if (method === 'DELETE') return apiDelete(path);
  return apiPut(path, body, { timeoutMs: 15_000 });
}
export const liveWriting = liveWritingApi(requestLiveWriting);
export const liveEvaluation = eventId => liveEvaluationApi(requestLiveWriting, eventId);
export const livePersonalResult = eventId => personalResultApi(requestLiveWriting, eventId);
export const liveResultArchive = (page, organization) => resultArchivePage(requestLiveWriting, page, organization);
export const liveResultAppearance = resultAppearanceApi(requestLiveWriting);
export const adminResultThemes = resultThemeAdminApi((path, method, body) =>
  method === 'GET' ? adminGet(path) : adminPatch(path, body));

export function openLiveEvaluationSession(account, eventId) {
  if (activeAccount() !== account) throw new Error('Oturum değişti.');
  const session = createLiveEvaluationSession({ account, eventId, activeAccount, endpoint: liveEvaluation(eventId),
    storage: evaluationBrowserStorage(account, eventId, activeAccount), uuid: () => crypto.randomUUID() });
  const visibility = () => session.setActive(document.visibilityState !== 'hidden');
  const network = () => session.setConnected(navigator.onLine);
  const unsubscribe = subscribeSession(() => { if (activeAccount() !== account) void close(true); });
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('online', network);
  window.addEventListener('offline', network);
  const flush = () => { void session.flush().catch(() => {}); };
  window.addEventListener('pagehide', flush);
  visibility();
  network();
  async function close(clear = false) {
    unsubscribe();
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('online', network);
    window.removeEventListener('offline', network);
    window.removeEventListener('pagehide', flush);
    await session.close(clear);
  }
  return { ...session, ready: session.start(), close };
}

export function clearLiveWritingAccount(account) {
  void eraseLiveEvaluationBrowserDrafts(account).catch(() => {});
  try {
    for (const storage of [localStorage, sessionStorage]) {
      for (let index = storage.length - 1; index >= 0; index--) {
        const key = storage.key(index);
        if (key?.startsWith(prefix(account))) storage.removeItem(key);
      }
    }
  } catch { /* The server erasure is already committed. */ }
}

export function openLiveWritingSession(account, eventId) {
  const base = draftPrefix(account, eventId);
  const writerId = crypto.randomUUID();
  const key = base + writerId;
  let source;
  const session = createLiveWritingSession({ account, eventId, writerId, activeAccount, endpoint: liveWriting(eventId),
    storage: {
      async read() {
        const candidates = [];
        for (let index = 0; index < localStorage.length; index++) {
          const name = localStorage.key(index);
          if (!name?.startsWith(base)) continue;
          const raw = localStorage.getItem(name);
          try {
            if (!raw) continue;
            const value = JSON.parse(raw);
            if (value.account === account && value.eventId === eventId) candidates.push({ raw, name, dirty: value.dirty, savedAt: value.savedAt });
          } catch { /* Preserve unreadable copies. */ }
        }
        candidates.sort((a, b) => Number(b.dirty) - Number(a.dirty) || b.savedAt - a.savedAt);
        source = candidates[0];
        return source?.raw ?? null;
      },
      write(value) {
        localStorage.setItem(key, value);
        if (source && source.name !== key && !JSON.parse(value).dirty && localStorage.getItem(source.name) === source.raw) {
          localStorage.removeItem(source.name);
          source = undefined;
        }
      },
    },
  });
  function updateVisibility() { session.setActive(document.visibilityState !== 'hidden'); }
  function updateNetwork() { session.setConnected(navigator.onLine); }
  function flush() { void session.flushLocal(); }
  document.addEventListener('visibilitychange', updateVisibility);
  window.addEventListener('online', updateNetwork);
  window.addEventListener('offline', updateNetwork);
  window.addEventListener('pagehide', flush);
  updateVisibility();
  updateNetwork();
  void session.start();
  const unsubscribe = subscribeSession(() => { if (activeAccount() !== account) void close(); });
  async function close() {
    unsubscribe();
    document.removeEventListener('visibilitychange', updateVisibility);
    window.removeEventListener('online', updateNetwork);
    window.removeEventListener('offline', updateNetwork);
    window.removeEventListener('pagehide', flush);
    await session.close();
  }
  return { ...session, close };
}
