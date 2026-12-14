import { validEvaluationCache, type EvaluationPending } from '../../shared/liveWritingEvaluationClient';
import { maintainPrivateEvaluations, readPrivate, removePrivate, writePrivate } from './privateVault';

const prefix = 'live-evaluation:v1:';
export function liveEvaluationMobileStorage(account: string, eventId: string) {
  const key = `${prefix}${account}:${eventId}`;
  const drafts = `${key}:drafts`;
  let lastWritten: string | undefined;
  let writes: Promise<unknown> = Promise.resolve();
  return { async read() {
      const [raw, own] = await Promise.all([readPrivate(account, key), readPrivate(account, drafts)]);
      const cache = raw && validEvaluationCache(raw);
      lastWritten = own ?? undefined;
      if (!cache && !own) return null;
      const now = Date.now();
      return JSON.stringify({ account, eventId, sample:null, checkedAt:now, textUntil:0, ...cache,
        pending: own ? JSON.parse(own) : cache && cache.pending || {}, expires:Math.max(cache ? cache.expires : 0, now + 60_000) });
    },
    writePending(pending: EvaluationPending) {
      const own = Object.fromEntries(Object.entries(pending).filter(([, command]) => ['draft','complete','late'].includes(command.action)));
      const raw = JSON.stringify(own);
      writes = writes.catch(() => {}).then(async () => {
        if (raw === lastWritten) return;
        if (Object.keys(own).length) await writePrivate(account, drafts, raw);
        else await removePrivate(account, [drafts]);
        lastWritten = raw;
      });
      return writes;
    },
    write: (value: string) => writePrivate(account, key, JSON.stringify({ ...JSON.parse(value), pending:{} })),
    clear: () => removePrivate(account, [key]) };
}
export async function clearLiveEvaluationMobileCache(account: string) {
  await maintainPrivateEvaluations(account);
}
export async function pruneLiveEvaluationMobileCache(account: string) {
  await maintainPrivateEvaluations(account, raw => {
    const entry = validEvaluationCache(raw);
    if (!entry) return null;
    if (entry.textUntil <= Date.now() && entry.sample?.items.some(row => row.text !== undefined)) {
      for (const row of entry.sample.items) delete row.text;
      return JSON.stringify(entry);
    }
    return raw;
  });
}
