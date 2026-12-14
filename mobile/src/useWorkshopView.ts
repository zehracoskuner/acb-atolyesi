import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState } from 'react-native';
import { activeAccountId, api } from './api';
import { useSession } from './session';
import { resultRefreshMs } from '../../shared/liveWritingPersonalResult';

export function useWorkshopView<T>(path: string | null) {
  const account = useSession().user?._id ?? null;
  const [view, setView] = useState<{ key: string; data?: T; error?: unknown }>();
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([account, path, retry]);
  useFocusEffect(useCallback(() => {
    if (!path) return;
    let active = true;
    let request = 0;
    let pending = false;
    const foreground = () => activeAccountId() === account && !['background', 'inactive'].includes(AppState.currentState);
    async function refresh() {
      if (!active || !path || pending || !foreground()) return;
      pending = true;
      const current = ++request;
      try {
        const data = await api<T>(path);
        if (active && current === request && foreground()) setView({ key, data });
      } catch (error) { if (active && current === request && foreground()) setView({ key, error }); }
      finally { if (current === request) pending = false; }
    }
    void refresh();
    const state = AppState.addEventListener('change', () => {
      if (!foreground()) { request++; pending = false; setView(undefined); }
      else void refresh();
    });
    const timer = setInterval(refresh, resultRefreshMs);
    return () => { active = false; setView(undefined); state.remove(); clearInterval(timer); };
  }, [account, key, path]));
  return { ...(path && view?.key === key ? view : {}), reload: () => setRetry(value => value + 1) };
}
