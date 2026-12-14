import { useSyncExternalStore } from "react";

import { API_BASE } from "./apiBase";
import { clearLegacyBrowserSession } from './legacySession';
import { clearLiveEvaluationBrowserCache } from './liveWritingEvaluationStorage';
let state = { status: "checking", user: null, error: null };
const listeners = new Set();
let generation = 0;
let pending;
function publish(next) { state = next; listeners.forEach(fn => fn()); }
export const getSession = () => state;
export function subscribeSession(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function useSession() { return useSyncExternalStore(subscribeSession, getSession, getSession); }
function clearLocalSession() {
  generation++;
  pending = null;
  clearLegacyBrowserSession();
  clearLiveEvaluationBrowserCache();
  try { for (const key of ['acb_tour_done', 'acb_tour_pending']) localStorage.removeItem(key); }
  catch { /* Cookie sign-out is independent of browser storage. */ }
  publish({ status: "guest", user: null, error: null });
}
export function refreshSession({ force = false } = {}) {
  clearLegacyBrowserSession();
  if (pending && !force) return pending;
  const version = ++generation;
  publish({ ...state, status: "checking", error: null });
  pending = (async () => {
    try {
      const res = await fetch(API_BASE + "/auth/me", { credentials: "include", cache: "no-store" });
      if (version !== generation) return;
      if (res.status === 401) { clearLocalSession(); return; }
      if (!res.ok) throw new Error("Oturum doğrulanamadı. Lütfen tekrar dene.");
      const { user } = await res.json();
      if (!user) throw new Error("Oturum yanıtı geçersiz.");
      if (version !== generation) return;
      if (state.user && state.user._id !== user._id) clearLiveEvaluationBrowserCache(state.user._id);
      publish({ status: "authenticated", user, error: null });
    } catch (error) {
      if (version === generation) publish({ ...state, status: "error", error: error.message });
    } finally { if (version === generation) pending = null; }
  })();
  return pending;
}
export function clearBrowserSession() {
  clearLocalSession();
  publishBrowserSessionChange();
}

export function publishBrowserSessionChange() {
  try { localStorage.setItem('acb_session_changed', String(Date.now())); } catch { /* Other tabs can refresh on navigation. */ }
}

export async function forgetSession() {
  clearLegacyBrowserSession();
  const res = await fetch(API_BASE + "/auth/logout", { method: "POST", credentials: "include", cache: "no-store" });
  if (!res.ok) throw new Error("Çıkış yapılamadı. Tekrar dene.");
  clearBrowserSession();
}
export const logoutSession = forgetSession;
clearLegacyBrowserSession();
if (typeof window !== 'undefined') window.addEventListener('storage', e => {
  if (e.key === 'token' || e.key === 'user') clearLegacyBrowserSession();
  if (e.key === 'acb_session_changed' || e.key === null) refreshSession({ force: true });
});
