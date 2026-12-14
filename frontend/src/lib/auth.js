import { forgetSession, refreshSession, getSession, publishBrowserSessionChange } from "./session";
import { clearLegacyBrowserSession } from './legacySession';
import { syncLocalProgressToServer } from "../services/readingProgressService";

export function clearAuth() {
  return forgetSession();
}

export function isLoggedIn() {
  return getSession().status === "authenticated";
}

export async function completeWebLogin() {
  clearLegacyBrowserSession();
  await refreshSession({ force: true });
  const { status, user } = getSession();
  if (status !== "authenticated") throw new Error("Oturum doğrulanamadı. Lütfen tekrar giriş yapın.");
  publishBrowserSessionChange();
  syncLocalProgressToServer().catch(() => {});
  return user;
}
