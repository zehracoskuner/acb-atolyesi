import { validEvaluationCache } from '../../../shared/liveWritingEvaluationClient.ts';
import { eraseEvaluationDrafts, readEvaluationDrafts, writeEvaluationDrafts } from './liveWritingEvaluationDrafts';

const prefix = 'acb:live-evaluation:v1:';
const accountPrefix = account => `${prefix}${encodeURIComponent(account)}:`;
export function clearLiveEvaluationBrowserCache(account) {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(account ? accountPrefix(account) : prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* The browser may disable session storage. */ }
}
export function eraseLiveEvaluationBrowserDrafts(account) {
  clearLiveEvaluationBrowserCache(account);
  return eraseEvaluationDrafts(account, accountPrefix(account));
}

export function evaluationBrowserStorage(account, eventId, activeAccount) {
  const key = accountPrefix(account) + encodeURIComponent(eventId);
  let durable = Promise.resolve();
  let revision;
  let written;
  let loadError;
  function requireAccount() {
    if (activeAccount() !== account) throw new Error('Değerlendirme taslağı başka bir hesaba ait.');
  }
  async function read() {
    requireAccount();
    const stored = await readEvaluationDrafts(account, key).catch(error => { loadError = error; return null; });
    requireAccount();
    revision = stored?.revision;
    written = stored?.raw;
    const now = Date.now();
    let raw;
    try { raw = sessionStorage.getItem(key); } catch (error) { if (!stored) throw error; }
    const cached = raw && validEvaluationCache(raw, now);
    const transient = cached?.account === account && cached.eventId === eventId ? cached : null;
    const own = stored ? JSON.parse(stored.raw) : transient?.pending;
    if (loadError && !Object.keys(own ?? {}).length) throw loadError;
    if (!transient && !own) return null;
    return JSON.stringify({ account, eventId, sample: transient?.sample ?? null, pending: own ?? {},
      checkedAt: transient?.checkedAt ?? now, textUntil: transient?.textUntil ?? 0, expires: Math.max(transient?.expires ?? 0, now + 60_000) });
  }
  function writePending(pending) {
    requireAccount();
    const entries = Object.entries(pending).filter(([, command]) => ['draft', 'complete', 'late'].includes(command.action));
    const raw = entries.length ? JSON.stringify(Object.fromEntries(entries.map(([id, { action, requestId, revision, scores, feedback, feedbackParts, localOnly }]) =>
      [id, { action, requestId, revision, scores, feedback, feedbackParts, localOnly }]))) : undefined;
    durable = durable.catch(() => {}).then(async () => {
      if (loadError) throw loadError;
      if (raw === written) return;
      revision = await writeEvaluationDrafts(account, key, raw, revision);
      written = raw;
    });
    return durable;
  }
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const name = sessionStorage.key(index);
      if (!name?.startsWith(prefix)) continue;
      const data = name.startsWith(accountPrefix(account)) && validEvaluationCache(sessionStorage.getItem(name));
      if (!data) sessionStorage.removeItem(name);
      else if (data.textUntil <= Date.now() && data.sample?.items.some(row => row.text !== undefined)) {
        for (const row of data.sample.items) delete row.text;
        sessionStorage.setItem(name, JSON.stringify(data));
      }
    }
  } catch { /* Report storage failures through the session's read/write methods. */ }
  return { read, writePending, write(value) {
    requireAccount();
    sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(value), pending: {} }));
  }, clear: () => sessionStorage.removeItem(key) };
}
