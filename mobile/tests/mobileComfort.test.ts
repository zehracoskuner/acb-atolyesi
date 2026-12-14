import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { redirectSystemPath } from '../app/+native-intent';
import { hapticSuccess, setHapticFeedback } from '../src/hapticFeedback';
import { cacheSavedSearchNote, cacheSearchNotes, cacheSearchQuotes, clearLibrarySearch, protectSignedOutSearchRecords, refreshLocalLibrary, searchLibrary, searchExpression } from '../src/librarySearch';
import { isQuickAction } from '../src/quickActions';
import { lastReadingPosition } from '../src/reading';
import { speechChunks } from '../src/readerSpeech';
import { noteHtmlFromText, sharedNoteText } from '../src/sharedNote';
import type { DatabaseSync } from 'node:sqlite';

const state = vi.hoisted(() => ({
  account: 'owner', store: new Map<string, string>(), download: true, bookmarkBuzz: vi.fn(),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, AppState: {} }));
vi.mock('expo-router', () => ({ router: {}, useRootNavigationState: vi.fn(), useFocusEffect: vi.fn() }));
vi.mock('expo', () => ({ isRunningInExpoGo: () => false }));
vi.mock('@react-native-community/netinfo', () => ({ default: { fetch: async () => ({ isConnected: true }) } }));
vi.mock('expo-haptics', () => ({ NotificationFeedbackType: { Success: 'success' }, notificationAsync: state.bookmarkBuzz }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => state.store.get(key) ?? null,
  setItem: async (key: string, value: string) => { state.store.set(key, value); },
  removeItem: async (key: string) => { state.store.delete(key); },
  multiRemove: async (keys: string[]) => { keys.forEach(key => state.store.delete(key)); },
  getAllKeys: async () => [...state.store.keys()],
  multiGet: async (keys: string[]) => keys.map(key => [key, state.store.get(key) ?? null]),
} }));
vi.mock('../src/api', () => ({ activeAccountId: () => state.account, api: vi.fn() }));
vi.mock('../src/formDrafts', () => ({ listFormDrafts: async () => [] }));
const chapter = { _id: 'chapter', title: 'Pencere', contentVersion: 'v1',
  blocks: [{ id: 'b0', paragraphId: 'p0', text: 'Işıklar kıyıya indi.' }] };
const work = { _id: 'work', title: 'Kıyı' };
vi.mock('../src/offlineReading', () => ({
  listDownloads: async () => state.download ? [{ work, chapter, savedAt: 1 }] : [],
  readDownload: async () => state.download ? { work, chapter } : null,
}));
const require = createRequire(import.meta.url);
let supportsSQLite = false;
let indexDatabase: DatabaseSync;
try { supportsSQLite = !!require('node:sqlite').DatabaseSync; } catch { /* Node versions before 22 have no SQLite test adapter. */ }
vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    const db = new DatabaseSync(':memory:') as DatabaseSync;
    indexDatabase = db;
    const adapter = {
      execAsync: async (sql: string) => db.exec(sql),
      getAllAsync: async (sql: string, ...params: string[]) => db.prepare(sql).all(...params),
      runAsync: async (sql: string, ...params: string[]) => db.prepare(sql).run(...params),
      prepareAsync: async (sql: string) => {
        const statement = db.prepare(sql);
        return { executeAsync: async (...params: string[]) => statement.run(...params), finalizeAsync: async () => {} };
      },
      withTransactionAsync: async (fn: () => Promise<void>) => {
        db.exec('BEGIN');
        try { await fn(); db.exec('COMMIT'); }
        catch (error) { db.exec('ROLLBACK'); throw error; }
      },
    };
    return adapter;
  },
}));

beforeEach(() => {
  state.account = 'owner'; state.store.clear(); state.download = true; state.bookmarkBuzz.mockClear();
});

describe('device comfort features', () => {
  it('redirects shares while preserving existing deep links and restricts shortcut destinations', async () => {
    expect(redirectSystemPath({ path: 'acbatolyesi://expo-sharing', initial: true })).toMatch(/^\/shared-note\?request=/);
    expect(redirectSystemPath({ path: '/mobile-link/verify-email?token=abc', initial: false })).toBe('/mobile-link/verify-email?token=abc');
    expect(isQuickAction('resume-reading')).toBe(true);
    expect(isQuickAction('https://outside.invalid')).toBe(false);
    state.store.set('reading:owner:first', JSON.stringify({ storyId: 'first', chapterId: 'c1', savedAt: 10 }));
    state.store.set('reading:owner:second', JSON.stringify({ storyId: 'second', chapterId: 'c2', savedAt: 20 }));
    state.store.set('reading:other:private', JSON.stringify({ storyId: 'private', chapterId: 'secret', savedAt: 30 }));
    expect(await lastReadingPosition('owner')).toMatchObject({ storyId: 'second', chapterId: 'c2' });
  });

  it('imports text and links as literal note content', () => {
    const text = sharedNoteText([
      { shareType: 'url', value: ' https://example.test/a ' },
      { shareType: 'text', value: 'Merhaba <img> & yazı' },
      { shareType: 'url', value: 'https://example.test/a' },
      { shareType: 'image', value: '/image.jpg' },
    ]);
    expect(noteHtmlFromText(text)).toBe('<p>https://example.test/a<br><br>Merhaba &lt;img&gt; &amp; yazı</p>');
  });

  it('keeps chunks inside the speech engine limit without splitting emoji', () => {
    const chunks = speechChunks('Ada ışık 🌙 gördü.', 9);
    expect(chunks.join(' ')).toBe('Ada ışık 🌙 gördü.');
    expect(chunks.every(chunk => chunk.length <= 9)).toBe(true);
    expect(speechChunks('🌙🌙', 3)).toEqual(['🌙', '🌙']);
  });

  it('respects the device haptic preference', async () => {
    await setHapticFeedback(false);
    await hapticSuccess();
    expect(state.bookmarkBuzz).not.toHaveBeenCalled();
    await setHapticFeedback(true);
    await hapticSuccess();
    expect(state.bookmarkBuzz).toHaveBeenCalledOnce();
  });

  it.skipIf(!supportsSQLite)('clears only the signing-out account search cache', async () => {
    state.account = 'signing-out';
    await cacheSearchNotes('signing-out', [{ _id: 'owner-note', title: 'Esinti', content: 'İstanbul' }]);
    state.account = 'remaining';
    await cacheSearchNotes('remaining', [{ _id: 'other-note', title: 'Esinti', content: 'İstanbul' }]);
    await clearLibrarySearch('signing-out');
    expect(await searchLibrary('remaining', 'Esinti')).toMatchObject([{ id: 'other-note' }]);
    state.account = 'signing-out';
    expect(await searchLibrary('signing-out', 'Esinti')).toEqual([]);
  });

  it.skipIf(!supportsSQLite)('moves legacy SQLite text for a signed-out account into its own vault', async () => {
    const owner = '0123456789abcdef01234567';
    const entry = { id: 'legacy-note', kind: 'note', title: 'Esinti', text: 'Çevrimdışı eski not' };
    state.account = 'remaining';
    await cacheSearchNotes('remaining', [{ _id: 'another-note', title: 'Esinti', content: 'Diğer hesaba ait' }]);
    indexDatabase.prepare('INSERT INTO library_text(account, kind, source_id, entry, words) VALUES (?, ?, ?, ?, ?)')
      .run(owner, entry.kind, entry.id, JSON.stringify(entry), 'esinti çevrimdışı eski not');
    indexDatabase.prepare('INSERT INTO library_sources(account, kind, id, stamp) VALUES (?, ?, ?, ?)').run(owner, entry.kind, entry.id, '1');

    await protectSignedOutSearchRecords();
    expect(indexDatabase.prepare('SELECT entry FROM library_text WHERE account = ?').all(owner)).toEqual([]);
    expect(indexDatabase.prepare('SELECT id FROM library_sources WHERE account = ?').all(owner)).toEqual([]);
    expect(await searchLibrary('remaining', 'Esinti')).toMatchObject([{ id: 'another-note' }]);

    state.account = owner;
    expect(await searchLibrary(owner, 'Esinti')).toMatchObject([entry]);
    await clearLibrarySearch(owner);
    expect(await searchLibrary(owner, 'Esinti')).toEqual([]);
  });
  it.skipIf(!supportsSQLite)('serializes an archive refresh, note save and quote index without recycling the SQLite handle', async () => {
    await Promise.all([
      cacheSearchNotes('owner', [{ _id: 'saved', title: 'Not', content: 'Eski içerik' }]),
      cacheSavedSearchNote('owner', 'saved', { title: 'Not', content: '<p>Güncel içerik</p>' }),
      cacheSearchQuotes('owner', [{ _id: 'quotation', text: 'Güncel alıntı', workTitle: 'Eser' }], false),
    ]);
    expect(await searchLibrary('owner', 'Eski')).toEqual([]);
    expect(await searchLibrary('owner', 'Güncel')).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'saved', kind: 'note', text: 'Güncel içerik' }),
      expect.objectContaining({ id: 'quotation', kind: 'quote', text: 'Güncel alıntı' }),
    ]));
  });
  it.skipIf(!supportsSQLite)('searches Turkish offline with SQLite FTS5 and removes stale or other-account sources', async () => {
    await refreshLocalLibrary('owner');
    await cacheSearchNotes('owner', [{ _id: 'note', title: 'İstanbul', content: 'Vapur kıyıda durdu.' }]);
    expect(searchExpression('IŞIK + İSTANBUL OR')).toBe('"ışık"* AND "istanbul"* AND "or"*');
    expect(await searchLibrary('owner', 'IŞIK')).toMatchObject([{ kind: 'chapter', passage: 'p0', version: 'v1' }]);
    expect(await searchLibrary('owner', 'İSTANBUL vapur')).toMatchObject([{ id: 'note' }]);
    state.account = 'other';
    expect(await searchLibrary('other', 'İSTANBUL')).toEqual([]);
    state.account = 'owner'; state.download = false;
    await refreshLocalLibrary('owner');
    await cacheSearchNotes('owner', []);
    expect(await searchLibrary('owner', 'IŞIK')).toEqual([]);
    expect(await searchLibrary('owner', 'İSTANBUL')).toEqual([]);
  });
});
