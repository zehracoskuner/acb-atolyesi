import { useEffect, useState } from 'react';
import { apiGet } from './api';
import { getSession, useSession } from './session';
import { resultRefreshMs } from '../../../shared/liveWritingPersonalResult.ts';

export default function useWorkshopView(path, { privateView = false, foregroundOnly = true } = {}) {
  const account = useSession().user?._id;
  const key = path && (!privateView || account) ? JSON.stringify([account, path]) : null;
  const [view, setView] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!key) return;
    let pending;
    const valid = () => getSession().user?._id === account && (!foregroundOnly || !document.hidden);
    const refresh = async () => {
      if (pending || !valid()) return;
      const controller = new AbortController();
      pending = controller;
      try {
        const data = await apiGet(path, { signal: controller.signal });
        if (!controller.signal.aborted && valid()) setView({ key, data });
      } catch (error) {
        if (!controller.signal.aborted && valid()) setView({ key, error });
      } finally { if (pending === controller) pending = null; }
    };
    const visibility = () => {
      if (document.hidden && foregroundOnly) { pending?.abort(); pending = null; setView(null); }
      else void refresh();
    };
    const restore = event => { if (event.persisted) { setView(null); void refresh(); } };
    void refresh();
    const timer = setInterval(refresh, resultRefreshMs);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      pending?.abort();
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [key, account, path, retry, foregroundOnly]);
  return { ...(view?.key === key ? view : {}), reload: () => setRetry(value => value + 1) };
}
