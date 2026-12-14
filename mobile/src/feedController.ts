import type { FeedItem } from './types';
import { ApiError } from './api';
import { communityEpoch, communityRevision, feedKey, logsCreatedSince, mergeFeed, orderFeed, reconcileFeedLog, subscribeCommunity } from './communityStore';

export interface FeedPage { items: FeedItem[]; hasMore: boolean; nextCursor?: string | null; followingCount?: number }
export type FeedScope = 'mixed' | 'characters';
export interface FeedState { items: FeedItem[]; loading: boolean; loadingMore: boolean; loaded: boolean; error: unknown; moreError: unknown; nextCursor: string | null; followingCount: number }
const initial = (): FeedState => ({ items: [], loading: false, loadingMore: false, loaded: false, error: null, moreError: null, nextCursor: null, followingCount: 0 });
const foregroundRefreshInterval = 60_000;
export class FeedController {
  state = initial();
  private generation = 0;
  private loadedPages = 0;
  private lastLoadedAt = 0;
  private consumedCursors = new Set<string>();
  private listeners = new Set<() => void>();
  constructor(private request: (path: string) => Promise<FeedPage>, private scope: FeedScope = 'mixed') {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(patch: Partial<FeedState>) { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  connect() {
    const unsubscribe = subscribeCommunity(event => {
      if (event.kind === 'reset' || event.kind === 'access') {
        this.generation++;
        this.reset();
        if (event.kind === 'access') void this.refresh();
      } else if (event.kind === 'change') {
        const { item } = event;
        const index = this.state.items.findIndex(entry => entry.type === 'log' && entry._id === event.id);
        if (index >= 0 && (event.deleted || item && !this.accepts(item))) {
          this.set({ items: this.state.items.filter((_, position) => position !== index) });
        } else if (item && index >= 0) {
          const items = [...this.state.items];
          items[index] = item;
          this.set({ items });
        } else if (event.created && item && this.isNewCommunityPost(item)) {
          this.set({ items: orderFeed([...this.state.items, item]) });
        }
      }
    });
    return () => { this.generation++; unsubscribe(); this.state = { ...this.state, loading: false, loadingMore: false }; };
  }
  private reset() {
    this.loadedPages = 0;
    this.lastLoadedAt = 0;
    this.consumedCursors.clear();
    this.set(initial());
  }
  private accepts(item: FeedItem) {
    if (item.type === 'chapter') return this.scope === 'mixed';
    if (item.visibility === 'private') return false;
    return this.scope === 'characters' || !(item.fictionalCharacter || item.author?.displayName);
  }
  private isNewCommunityPost(item: FeedItem) {
    return this.scope === 'mixed' && (item.visibility === 'public' || item.visibility === 'followers') && this.accepts(item);
  }
  private normalize(items: FeedItem[], revision: number) {
    return items.flatMap(item => {
      if (!this.accepts(item)) return [];
      const current = item.type === 'log' ? reconcileFeedLog(item, revision) : item;
      return current && this.accepts(current) ? [current] : [];
    });
  }
  private async requestPage(cursor?: string) {
    const characters = this.scope === 'characters';
    const number = cursor && characters ? Number(cursor) : 1;
    const path = characters ? `/public/characters-online/logs?activeOnly=1&page=${number}`
      : `/feed?scope=mixed${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page = await this.request(path).catch(error => {
      if (error instanceof ApiError && error.status === 404) {
        throw new ApiError(404, characters ? 'Karakterler Çevrimiçi bu sunucu sürümünde henüz açılamıyor.'
          : 'Topluluk akışı bu sunucu sürümünde açılamıyor.');
      }
      throw error;
    });
    if (!page || !Array.isArray(page.items) || typeof page.hasMore !== 'boolean' ||
      page.items.some(item => !item || typeof item._id !== 'string' || !['log', 'chapter'].includes(item.type)) ||
      (!characters && page.hasMore && (typeof page.nextCursor !== 'string' || !page.nextCursor || page.nextCursor === cursor))) {
      throw new Error('Akış yanıtı bu uygulama sürümüyle uyumlu değil.');
    }
    return characters ? { ...page, nextCursor: page.hasMore ? String(number + 1) : null } : page;
  }
  open = () => this.state.loaded ? Promise.resolve() : this.refresh();
  refresh = () => this.load(false);
  revalidate = () => this.load(true);
  revalidateIfStale = () => this.state.loaded && Date.now() - this.lastLoadedAt < foregroundRefreshInterval
    ? Promise.resolve() : this.revalidate();
  private async load(keepPages: boolean): Promise<void> {
    if (this.state.loading) return;
    const generation = ++this.generation, epoch = communityEpoch(), revision = communityRevision();
    this.set({ loading: true, loadingMore: false, error: null });
    try {
      const limit = keepPages ? Math.max(1, this.loadedPages) : 1;
      const cursors = new Set<string>();
      const first = await this.requestPage();
      const items = [...first.items];
      let last = first;
      let pages = 1;
      while (pages < limit && last.hasMore && last.nextCursor) {
        if (generation !== this.generation || epoch !== communityEpoch()) return;
        if (cursors.has(last.nextCursor)) throw new Error('Akış sayfalaması tamamlanamadı.');
        cursors.add(last.nextCursor);
        last = await this.requestPage(last.nextCursor);
        items.push(...last.items);
        pages++;
      }
      if (generation !== this.generation || epoch !== communityEpoch()) return;
      if (last.nextCursor && cursors.has(last.nextCursor)) throw new Error('Akış sayfalaması tamamlanamadı.');
      this.loadedPages = pages;
      this.lastLoadedAt = Date.now();
      this.consumedCursors = cursors;
      const received = mergeFeed([], this.normalize(items, revision));
      const created = logsCreatedSince(revision).filter(item => this.isNewCommunityPost(item) && !received.some(entry => feedKey(entry) === feedKey(item)));
      this.set({ items: created.length ? orderFeed([...received, ...created]) : received,
        nextCursor: last.hasMore ? last.nextCursor ?? null : null, followingCount: first.followingCount ?? 0, loaded: true, moreError: null });
    } catch (error) {
      if (generation !== this.generation || epoch !== communityEpoch()) return;
      if (error instanceof ApiError && [401, 403, 410].includes(error.status)) this.reset();
      this.set({ error });
    }
    finally { if (generation === this.generation) this.set({ loading: false }); }
  }
  more = async () => {
    if (this.state.loading || this.state.loadingMore || !this.state.nextCursor) return;
    const generation = this.generation, epoch = communityEpoch(), revision = communityRevision(), cursor = this.state.nextCursor;
    this.set({ loadingMore: true, moreError: null });
    try {
      const page = await this.requestPage(cursor);
      if (generation !== this.generation || epoch !== communityEpoch()) return;
      if (page.nextCursor && this.consumedCursors.has(page.nextCursor)) throw new Error('Akış sayfalaması tamamlanamadı.');
      const items = this.normalize(page.items, revision);
      this.loadedPages++;
      this.consumedCursors.add(cursor);
      this.set({ items: mergeFeed(this.state.items, items), nextCursor: page.hasMore ? page.nextCursor ?? null : null });
    } catch (error) {
      if (generation !== this.generation || epoch !== communityEpoch()) return;
      if (error instanceof ApiError && [401, 403, 410].includes(error.status)) {
        this.reset();
        this.set({ error });
      } else this.set({ moreError: error });
    }
    finally { if (generation === this.generation) this.set({ loadingMore: false }); }
  };
  unavailable(id: string) { this.set({ items: this.state.items.filter(item => feedKey(item) !== `chapter:${id}`) }); void this.refresh(); }
}
