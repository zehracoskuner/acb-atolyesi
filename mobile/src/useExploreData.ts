import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState } from 'react-native';
import { api, ApiError } from './api';
import { subscribeCommunity } from './communityStore';

type Pagination = { page: number; total: number; totalPages: number };
export interface DiscoveryCatalog {
  availableCount: number;
  genres: { genre: string; count: number }[];
  stage: 'small' | 'browse' | 'collections' | 'recommendations' | 'advanced';
  showFilters: boolean;
}
export interface ExplorePage<T> { items: T[]; pagination?: Pagination; characters?: T[]; characterPagination?: Pagination; hasMore?: boolean; pages?: number; totalPages?: number; catalog?: DiscoveryCatalog }
type State<T> = { key: string | null; items: T[]; pages: number; hasMore: boolean; loading: boolean; error: unknown; catalog?: DiscoveryCatalog };

// Each resource owns its generation, error and pages. Invalidate immediately on
// input changes (before the debounce), including transitions to an empty query.
export function useExploreData<T extends { _id: string }>(path: string | null, delay = 0, account = '', recheckVisibility = false) {
  const key = path ? `${account}:${path}` : null;
  const publicCatalog = path?.startsWith('/works/discover?');
  const [state, setState] = useState<State<T>>({ key: null, items: [], pages: 0, hasMore: false, loading: false, error: null });
  const current = useRef(state); current.current = state;
  const generation = useRef(0);
  const busy = useRef(false);
  const run = useCallback(async (append = false) => {
    if (!path || (append && busy.current)) return;
    const token = ++generation.current;
    busy.current = true;
    const previous = current.current.key === key ? current.current : null;
    const page = append ? (previous?.pages || 0) + 1 : 1;
    const count = append || publicCatalog ? 1 : Math.max(1, previous?.pages || 1);
    setState(s => ({ key, items: s.key === key && (append || !recheckVisibility) ? s.items : [], pages: previous?.pages || 0, hasMore: previous?.hasMore || false,
      loading: true, error: null, catalog: publicCatalog && s.key?.startsWith(`${account}:`) ? s.catalog : undefined }));
    try {
      // Revalidate all loaded pages on focus without shortening the list and
      // losing its scroll position. Removed publications disappear on return.
      const responses = await Promise.all(Array.from({ length: count }, (_, i) => api<ExplorePage<T>>(`${path}${path.includes('?') ? '&' : '?'}page=${page + i}`)));
      if (generation.current !== token) return;
      const lastPage = page + count - 1;
      const last = responses[responses.length - 1];
      const items = [...(append ? previous?.items || [] : []), ...responses.flatMap(r => [...r.items, ...(r.characters || [])])];
      const unique = [...new Map(items.map(item => [item._id, item])).values()];
      const totalPages = Math.max(last?.pagination?.totalPages || 1, last?.characterPagination?.totalPages || 1, last?.totalPages || 1, last?.pages || 1);
      setState({ key, items: unique, pages: lastPage, hasMore: last?.hasMore ?? lastPage < totalPages, loading: false, error: null,
        catalog: responses[0]?.catalog ?? (append ? previous?.catalog : undefined) });
    } catch (error) {
      if (generation.current === token) setState(s => ({ ...s,
        ...(error instanceof ApiError && [401, 403, 404].includes(error.status) ? { items: [], pages: 0, hasMore: false } : {}),
        loading: false, error,
      }));
    } finally { if (generation.current === token) busy.current = false; }
  }, [account, key, path, publicCatalog, recheckVisibility]);
  const profileLogs = !!path && /^\/logs\/[^/]+\?/.test(path);
  useEffect(() => subscribeCommunity(event => {
    if (event.kind === 'reset' || event.kind === 'access') {
      generation.current++; busy.current = false;
      // Account changes dispose data. Following changes only revalidate these
      // public lists, preserving loaded pages and the detail-return offset.
      if (event.kind === 'reset') setState({ key: null, items: [], pages: 0, hasMore: false, loading: !!path, error: null });
      else void run();
    } else if (profileLogs && (event.created || event.deleted)) {
      void run();
    } else if ((path === '/feed/top-logs' || profileLogs) && event.kind === 'change' && event.id) {
      setState(s => ({ ...s, items: s.items.flatMap(item => {
        if (item._id !== event.id) return [item];
        return event.deleted || !profileLogs && event.item?.visibility !== 'public' ? [] : event.item ? [{ ...item, ...event.item } as T] : [item];
      }) }));
    }
  }), [path, profileLogs, run]);
  useFocusEffect(useCallback(() => {
    generation.current++; busy.current = false;
    const timer = path ? setTimeout(() => { void run(); }, delay) : undefined;
    const subscription = path && AppState.addEventListener('change', state => { if (state === 'active') void run(); });
    return () => { clearTimeout(timer); if (subscription) subscription.remove(); generation.current++; busy.current = false; };
  }, [path, delay, run]));
  const visible = state.key === key ? state : { items: [], pages: 0, hasMore: false, loading: !!path, error: null,
    catalog: publicCatalog && state.key?.startsWith(`${account}:`) ? state.catalog : undefined };
  return { ...visible, reload: () => run(), more: () => visible.hasMore && !visible.error && run(true) };
}
