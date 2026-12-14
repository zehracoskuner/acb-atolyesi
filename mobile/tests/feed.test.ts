import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedController, type FeedPage } from '../src/feedController';
import { clearCommunity, feedKey, forgetLog, getLog, ingestLog, lockLog, receiveCommunity, unlockLog } from '../src/communityStore';
import { journalDraftKey, parseJournalDraft } from '../src/journalDraft';
import type { FeedItem } from '../src/types';
const log = (id: string, visibility: FeedItem['visibility'] = 'public'): FeedItem => ({ _id: id, type: 'log', content: id, createdAt: '2026-10-28T10:00:00Z', likeCount: 0, likedByMe: false, visibility, commentCount: 0 });
const page = (items: FeedItem[], nextCursor: string | null = null): FeedPage => ({ items, nextCursor, hasMore: !!nextCursor, followingCount: 1 });
beforeEach(() => clearCommunity());
describe('feed requests and shared journal state', () => {
  it('reports an incompatible response while the other tab can still load an empty page', async () => {
    const request = vi.fn().mockResolvedValueOnce({ items: { data: [] }, hasMore: false }).mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([log('recovered')]));
    const community = new FeedController(request);
    const characters = new FeedController(request, 'characters');
    await Promise.all([community.refresh(), characters.refresh()]);
    expect(community.state).toMatchObject({ loading: false, loaded: false, error: expect.any(Error) });
    expect(characters.state).toMatchObject({ loading: false, loaded: true, items: [], error: null });
    await community.refresh();
    expect(community.state.items.map(feedKey)).toEqual(['log:recovered']);
  });
  it('retains loaded pages after failed refresh and serializes requests for the same cursor', async () => {
    let release!: (p: FeedPage) => void;
    const request = vi.fn().mockResolvedValueOnce(page([log('one')], 'cursor')).mockImplementationOnce(() => new Promise(r => { release = r; }));
    const feed = new FeedController(request); const close = feed.connect(); await feed.refresh();
    const more = feed.more(); await feed.more(); expect(request).toHaveBeenCalledTimes(2);
    release(page([log('one'), log('two'), { ...log('two'), type: 'chapter' }])); await more;
    expect(feed.state.items.map(feedKey)).toEqual(['log:one', 'log:two', 'chapter:two']);
    request.mockRejectedValueOnce(new Error('offline')); await feed.refresh();
    expect(feed.state.items).toHaveLength(3); expect(feed.state.error).toBeInstanceOf(Error); close();
  });
  it('discards a late pagination response after refresh', async () => {
    let release!: (p: FeedPage) => void;
    const request = vi.fn().mockResolvedValueOnce(page([log('old')], 'cursor')).mockImplementationOnce(() => new Promise(r => { release = r; })).mockResolvedValueOnce(page([log('fresh')]));
    const feed = new FeedController(request); const close = feed.connect(); await feed.refresh();
    const pending = feed.more(); await feed.refresh(); release(page([log('stale')])); await pending;
    expect(feed.state.items.map(i => i._id)).toEqual(['fresh']); close();
  });
  it('reuses loaded data when opened again or immediately returning from the background', async () => {
    const request = vi.fn().mockResolvedValue(page([log('saved')]));
    const feed = new FeedController(request);
    await feed.open();
    await feed.open();
    await feed.revalidateIfStale();
    expect(request).toHaveBeenCalledTimes(1);
    await feed.refresh();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('keeps a safe cached timeline on malformed refresh and rejects a repeated cursor', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(page([log('first')], 'first-cursor'))
      .mockResolvedValueOnce(page([log('second')], 'second-cursor'))
      .mockResolvedValueOnce(page([log('bad')], 'first-cursor'))
      .mockResolvedValueOnce({ items: [{ ...log('first'), content: 'malformed data' }], hasMore: true });
    const feed = new FeedController(request);
    await feed.refresh();
    await feed.more();
    await feed.more();
    expect(feed.state.moreError).toBeInstanceOf(Error);
    expect(feed.state.items.map(feedKey)).toEqual(['log:first', 'log:second']);
    await feed.refresh();
    expect(feed.state.error).toBeInstanceOf(Error);
    expect(getLog('first')?.content).toBe('first');
    expect(getLog('bad')).toBeUndefined();
  });
  it('revalidates all loaded pages with fresh cursors and drops entries deleted on another client', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(page([log('removed')], 'old'))
      .mockResolvedValueOnce(page([log('unchanged')]))
      .mockResolvedValueOnce(page([log('added')], 'new'))
      .mockResolvedValueOnce(page([log('unchanged')], 'next'));
    const feed = new FeedController(request);
    await feed.refresh();
    await feed.more();
    await feed.revalidate();
    expect(request.mock.calls.at(-1)).toEqual(['/feed?scope=mixed&cursor=new']);
    expect(feed.state.items.map(feedKey)).toEqual(['log:added', 'log:unchanged']);
    expect(feed.state.nextCursor).toBe('next');
  });
  it('purges data on account changes and unfollow, even when old requests finish late', async () => {
    let release!: (p: FeedPage) => void;
    const request = vi.fn().mockImplementationOnce(() => new Promise(r => { release = r; })).mockResolvedValue(page([log('public')]));
    const feed = new FeedController(request); const close = feed.connect(); const old = feed.refresh();
    ingestLog(log('restricted', 'followers')); clearCommunity();
    release(page([log('restricted', 'followers')])); await old;
    expect(feed.state.items).toEqual([]); expect(getLog('restricted')).toBeUndefined();
    clearCommunity('access'); await vi.waitFor(() => expect(feed.state.items.map(i => i._id)).toEqual(['public'])); close();
  });
  it('shares confirmed journal changes and never changes a same-id chapter', async () => {
    const feed = new FeedController(async () => page([log('same'), { ...log('same'), type: 'chapter' }])); const close = feed.connect(); await feed.refresh();
    ingestLog(log('same')); receiveCommunity('/logs/same/like', 'POST', { likedByMe: true, likeCount: 1 });
    expect(getLog('same')).toMatchObject({ likedByMe: true, likeCount: 1 });
    expect(feed.state.items[1]).toMatchObject({ type: 'chapter', likedByMe: false, likeCount: 0 });
    receiveCommunity('/logs/same/comments', 'POST', { item: { _id: 'comment' } }); expect(getLog('same')?.commentCount).toBe(1);
    receiveCommunity('/logs/same', 'PATCH', { item: { ...log('same'), content: 'edited' } }); expect(feed.state.items[0]?.content).toBe('edited');
    receiveCommunity('/logs/same', 'DELETE', {}); expect(feed.state.items.map(feedKey)).toEqual(['chapter:same']); expect(getLog('same')).toBeNull(); close();
  });
  it('keeps updates made while refreshing, drops omitted posts, and never imports profile pin metadata', async () => {
    let release!: (result: FeedPage) => void;
    const request = vi.fn()
      .mockResolvedValueOnce(page([log('removed-elsewhere'), log('liked'), log('restricted')]))
      .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const feed = new FeedController(request);
    const close = feed.connect();
    await feed.refresh();
    const pending = feed.refresh();
    receiveCommunity('/logs/liked/like', 'POST', { likedByMe: true, likeCount: 1 });
    receiveCommunity('/logs/restricted', 'PATCH', { item: log('restricted', 'private') });
    receiveCommunity('/logs', 'POST', { item: log('created') });
    const pinned = { ...log('later'), isPinned: true };
    release(page([log('liked'), log('restricted'), pinned]));
    await pending;
    expect(feed.state.items.map(item => item._id)).toEqual(['liked', 'later', 'created']);
    expect(feed.state.items[0]).toMatchObject({ likedByMe: true, likeCount: 1 });
    expect(getLog('later')).not.toHaveProperty('isPinned');
    close();
  });
  it('drops a known unavailable journal even if an older pagination response returns it', async () => {
    let release!: (result: FeedPage) => void;
    const request = vi.fn().mockResolvedValueOnce(page([log('missing')], 'cursor'))
      .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const feed = new FeedController(request);
    const close = feed.connect();
    await feed.refresh();
    const pending = feed.more();
    forgetLog('missing');
    release(page([log('missing'), log('available')]));
    await pending;
    expect(feed.state.items.map(item => item._id)).toEqual(['available']);
    close();
  });
  it('reconciles displayed counters against the existing comment list and newest feed page', async () => {
    const request = vi.fn().mockResolvedValueOnce(page([log('entry')]))
      .mockResolvedValueOnce(page([{ ...log('entry'), likeCount: 7, commentCount: 4 }]));
    const feed = new FeedController(request);
    const close = feed.connect();
    await feed.refresh();
    receiveCommunity('/logs/entry/comments', 'GET', { items: [{ _id: 'first' }, { _id: 'second' }] });
    expect(feed.state.items[0]?.commentCount).toBe(2);
    await feed.refresh();
    expect(feed.state.items[0]).toMatchObject({ likeCount: 7, commentCount: 4 });
    close();
  });
  it('adds public/follower journals once but keeps private creation out of the feed', async () => {
    const feed = new FeedController(async () => page([])); const close = feed.connect(); await feed.refresh();
    for (const visibility of ['public', 'followers', 'private'] as const) receiveCommunity('/logs', 'POST', { item: log(visibility, visibility) });
    expect(feed.state.items.map(i => i._id).sort()).toEqual(['followers', 'public']);
    expect(getLog('private')?.visibility).toBe('private'); close();
  });
  it('locks a journal action across surfaces and resets locks between accounts', () => {
    expect(lockLog('one')).toBe(true); expect(lockLog('one')).toBe(false); unlockLog('one'); expect(lockLog('one')).toBe(true);
    clearCommunity(); expect(lockLog('one')).toBe(true);
  });
  it('keeps character journals out of the mixed view and preserves their work and counters across pages and detail reads', async () => {
    const author = { _id: 'character', kullaniciAdi: 'ada', displayName: 'Ada' };
    const item: FeedItem = { ...log('pilot'), author, fictionalCharacter: { name: 'Ada', work: { _id: 'book', title: 'Roman' } } };
    const request = vi.fn(async (path: string) => {
      if (path.includes('scope=mixed')) return page([log('human'), item]);
      const items = path.endsWith('page=2') ? [log('next')] : [item];
      receiveCommunity(path, 'GET', { items });
      return { items, hasMore: !path.endsWith('page=2') };
    });
    const mixed = new FeedController(request);
    const beta = new FeedController(request, 'characters');
    const closeMixed = mixed.connect(), closeBeta = beta.connect();
    await mixed.refresh();
    await beta.refresh();
    expect(mixed.state.items.map(feedKey)).toEqual(['log:human']);
    await beta.more();
    expect(request.mock.calls.map(([path]) => path)).toEqual(['/feed?scope=mixed', '/public/characters-online/logs?activeOnly=1&page=1', '/public/characters-online/logs?activeOnly=1&page=2']);
    receiveCommunity('/logs/pilot/detail', 'GET', { item: { ...log('pilot'), author: { _id: 'character', kullaniciAdi: 'ada' } } });
    receiveCommunity('/logs/pilot/comments', 'POST', { item: { _id: 'comment' } });
    expect(beta.state.items[0]).toMatchObject({ author, fictionalCharacter: item.fictionalCharacter, commentCount: 1 });
    expect(beta.state.items.map(feedKey)).toEqual(['log:pilot', 'log:next']);
    closeMixed();
    closeBeta();
  });
});
describe('local journal drafts', () => {
  it('isolates users and edit drafts and never silently cuts over-limit text or changes visibility', () => {
    expect(journalDraftKey('one')).not.toBe(journalDraftKey('two'));
    expect(journalDraftKey('one')).not.toBe(journalDraftKey('one', 'log'));
    const draft = { content: 'a'.repeat(3000), visibility: 'private', relatedWork: 'work' };
    expect(parseJournalDraft(JSON.stringify(draft))).toEqual(draft);
    expect(() => parseJournalDraft(JSON.stringify({ ...draft, visibility: 'typo' }))).toThrow();
  });
});
