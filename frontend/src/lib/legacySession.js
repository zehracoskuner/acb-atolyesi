export function clearLegacyBrowserSession() {
  if (typeof window === 'undefined' && typeof localStorage === 'undefined') return;
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const storage = globalThis[name];
      for (const key of ['token', 'user']) storage?.removeItem(key);
    } catch { /* Browser storage can be unavailable while the session cookie still works. */ }
  }
}
