import { api, activeAccountId } from './api';
import { listFormDrafts } from './formDrafts';
import { listDownloads, readDownload } from './offlineReading';
import type { Note } from './types';
import { noteText } from './sharedNote';
import { clearPrivateSearchCache, listPrivateKeys, preserveLegacySearchEntry, readPrivate, removePrivate, writePrivate } from './privateVault';
import type { SQLiteDatabase } from 'expo-sqlite';

type Kind = 'chapter' | 'note' | 'quote' | 'draft';
export type SearchEntry = {
  id: string; kind: Kind; title: string; text: string; subtitle?: string;
  workId?: string; passage?: string; version?: string;
};
type Source = { id: string; stamp: string; entries: SearchEntry[] };
export type SearchQuote = { _id: string; text: string; workTitle: string; authorName?: string };

let connection: Promise<SQLiteDatabase> | undefined;
let ready: Promise<SQLiteDatabase> | undefined;
let pending: Promise<unknown> = Promise.resolve();
const migrated = new Set<string>();
const cachePrefix = (account: string, kind: Kind) => `private-search:${account}:${kind}:`;
const entryKey = (account: string, entry: SearchEntry) => cachePrefix(account, entry.kind) + encodeURIComponent(entry.id);

function openDatabase() {
  connection ??= import('expo-sqlite').then(sqlite => sqlite.openDatabaseAsync('acb-library-search-v1.db'))
    .catch(error => { connection = undefined; throw error; });
  ready ??= connection.then(async db => {
    await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS library_sources (
          account TEXT, kind TEXT, id TEXT, stamp TEXT,
          PRIMARY KEY(account, kind, id)
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS library_text USING fts5(
          account UNINDEXED, kind UNINDEXED, source_id UNINDEXED, entry UNINDEXED, words,
          tokenize = 'unicode61 remove_diacritics 0'
        );
      `);
    return db;
  }).catch(error => { ready = undefined; throw error; });
  return ready;
}

// All access to the index passes through this queue. Reuse the same connection
// instead of closing an exclusive transaction connection after each FTS write.
function ordered<T>(work: () => Promise<T>) {
  const task = pending.catch(() => {}).then(work);
  pending = task;
  return task;
}

export function clearLibrarySearch(account: string) {
  return ordered(async () => {
    const db = await openDatabase();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM library_text WHERE account = ?', account);
      await db.runAsync('DELETE FROM library_sources WHERE account = ?', account);
    });
    await compactIndex(db);
    await clearPrivateSearchCache(account);
    migrated.delete(account);
  });
}

async function compactIndex(db: SQLiteDatabase) {
  await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);');
}

async function migratePrivateSearch(db: SQLiteDatabase, account: string) {
  if (migrated.has(account)) return;
  const rows = await db.getAllAsync<{ entry: string }>("SELECT entry FROM library_text WHERE account = ? AND kind != 'chapter'", account);
  for (const { entry } of rows) {
    const parsed: SearchEntry = JSON.parse(entry);
    if (!['note', 'quote', 'draft'].includes(parsed.kind) || typeof parsed.id !== 'string' ||
        !await preserveLegacySearchEntry(account, entryKey(account, parsed), entry)) {
      throw new Error('Arama kaydının şifreli kopyası doğrulanamadı.');
    }
  }
  if (rows.length) {
    await db.withTransactionAsync(async () => {
      await db.runAsync("DELETE FROM library_text WHERE account = ? AND kind != 'chapter'", account);
      await db.runAsync("DELETE FROM library_sources WHERE account = ? AND kind != 'chapter'", account);
    });
    await compactIndex(db);
  }
  migrated.add(account);
}

export function protectPrivateSearch(account: string) {
  return ordered(async () => migratePrivateSearch(await openDatabase(), account));
}

export function protectSignedOutSearchRecords() {
  return ordered(async () => {
    const db = await openDatabase();
    const rows = await db.getAllAsync<{ account: string }>("SELECT DISTINCT account FROM library_text WHERE kind != 'chapter'");
    for (const { account } of rows) {
      if (/^[a-f\d]{24}$/i.test(account)) await migratePrivateSearch(db, account).catch(() => {});
    }
  });
}

async function cachePrivateEntries(account: string, kind: Kind, entries: SearchEntry[], complete: boolean) {
  const keys = new Set<string>();
  for (const entry of entries) {
    const key = entryKey(account, entry); keys.add(key);
    const encoded = JSON.stringify(entry);
    if (await readPrivate(account, key) !== encoded) await writePrivate(account, key, encoded);
  }
  if (complete) {
    const old = await listPrivateKeys(account, cachePrefix(account, kind));
    await removePrivate(account, old.filter(name => !keys.has(name)));
  }
}

export function searchWords(text: string) {
  return text.normalize('NFC').toLocaleLowerCase('tr-TR').match(/[\p{L}\p{N}\p{M}]+/gu) || [];
}
export function searchExpression(query: string) {
  return searchWords(query).slice(0, 18).map(word => `"${word}"*`).join(' AND ');
}
async function storedSources(db: SQLiteDatabase, account: string, kind: Kind) {
  const rows = await db.getAllAsync<{ id: string; stamp: string }>(
    'SELECT id, stamp FROM library_sources WHERE account = ? AND kind = ?', account, kind);
  return new Map(rows.map(row => [row.id, row.stamp]));
}
async function replaceSources(db: SQLiteDatabase, account: string, kind: Kind, sources: Source[], removed: string[]) {
  if (!sources.length && !removed.length) return;
  if (activeAccountId() !== account) return;
  await db.withTransactionAsync(async () => {
    for (const id of [...removed, ...sources.map(source => source.id)]) {
      await db.runAsync('DELETE FROM library_text WHERE account = ? AND kind = ? AND source_id = ?', account, kind, id);
      await db.runAsync('DELETE FROM library_sources WHERE account = ? AND kind = ? AND id = ?', account, kind, id);
    }
    const insert = await db.prepareAsync('INSERT INTO library_text(account, kind, source_id, entry, words) VALUES (?, ?, ?, ?, ?)');
    try {
      for (const source of sources) {
        await db.runAsync('INSERT INTO library_sources(account, kind, id, stamp) VALUES (?, ?, ?, ?)', account, kind, source.id, source.stamp);
        for (const entry of source.entries) {
          await insert.executeAsync(account, kind, source.id, JSON.stringify(entry),
            searchWords([entry.title, entry.subtitle || '', entry.text].join(' ')).join(' '));
        }
      }
    } finally { await insert.finalizeAsync(); }
  });
}

export function refreshLocalLibrary(account: string) {
  return ordered(async () => {
    if (activeAccountId() !== account) return;
    const [db, downloads, drafts] = await Promise.all([openDatabase(), listDownloads(account), listFormDrafts(account, { kind: 'personal' })]);
    await migratePrivateSearch(db, account);
    const indexed = await storedSources(db, account, 'chapter');
    const changed: Source[] = [];
    for (const item of downloads) {
      const id = item.chapter._id, stamp = `${item.savedAt}:${item.chapter.contentVersion}`;
      if (indexed.get(id) === stamp) { indexed.delete(id); continue; }
      const cached = await readDownload(account, item.work._id, id);
      if (!cached) continue;
      indexed.delete(id);
      changed.push({ id, stamp, entries: cached.chapter.blocks.filter(block => !!block.text.trim()).map(block => ({
        id, kind: 'chapter', title: cached.chapter.title, subtitle: cached.work.title, text: block.text,
        passage: block.paragraphId || block.id, version: cached.chapter.contentVersion, workId: cached.work._id,
      })) });
    }
    await replaceSources(db, account, 'chapter', changed, [...indexed.keys()]);
    const local: SearchEntry[] = drafts.filter(draft => draft.dirty && (draft.data.title.trim() || draft.data.content.trim())).map(draft => ({
      id: draft.localId, kind: 'draft', title: draft.data.title || 'Başlıksız not', text: noteText(draft.data.content),
    }));
    await cachePrivateEntries(account, 'draft', local, true);
  });
}

function cache(account: string, kind: 'note' | 'quote', entries: SearchEntry[], complete: boolean) {
  return ordered(async () => {
    if (activeAccountId() !== account) return;
    await migratePrivateSearch(await openDatabase(), account);
    await cachePrivateEntries(account, kind, entries, complete);
  });
}
export const cacheSearchNotes = (account: string, notes: Note[]) => cache(account, 'note',
  notes.map(note => ({ id: note._id, kind: 'note', title: note.title, text: note.content || '' })), true);
export const cacheSavedSearchNote = (account: string, id: string, note: { title: string; content: string }) => cache(account, 'note',
  [{ id, kind: 'note', title: note.title, text: noteText(note.content) }], false);
export const cacheSearchQuotes = (account: string, quotes: SearchQuote[], complete: boolean) => cache(account, 'quote',
  quotes.filter(quote => !!quote.text && !!quote.workTitle).map(quote => ({ id: quote._id, kind: 'quote', title: quote.workTitle, subtitle: quote.authorName, text: quote.text })), complete);

export async function refreshPersonalSearch(account: string) {
  const noteRefresh = api<{ items: Note[] }>('/notes').then(data => cacheSearchNotes(account, data.items));
  const quoteRefresh = async () => {
    const first = await api<{ items: SearchQuote[]; totalPages: number }>('/quotes/my?limit=50');
    const byId = new Map(first.items.map(quote => [quote._id, quote]));
    for (let page = 2; page <= first.totalPages && activeAccountId() === account; page++) {
      const data = await api<{ items: SearchQuote[] }>(`/quotes/my?page=${page}&limit=50`);
      for (const quote of data.items) byId.set(quote._id, quote);
    }
    if (activeAccountId() === account) await cacheSearchQuotes(account, [...byId.values()], true);
  };
  const results = await Promise.allSettled([noteRefresh, quoteRefresh()]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

export function removeFromLibrarySearch(account: string, kind: 'note' | 'quote', id: string) {
  return ordered(async () => {
    if (activeAccountId() !== account) return;
    await migratePrivateSearch(await openDatabase(), account);
    await removePrivate(account, [`${cachePrefix(account, kind)}${encodeURIComponent(id)}`]);
  });
}

export async function searchLibrary(account: string, query: string) {
  const match = searchExpression(query);
  if (!match || activeAccountId() !== account) return [];
  return ordered(async () => {
    const db = await openDatabase();
    await migratePrivateSearch(db, account);
    if (activeAccountId() !== account) return [];
    const rows = await db.getAllAsync<{ entry: string }>(
      "SELECT entry FROM library_text WHERE library_text MATCH ? AND account = ? AND kind = 'chapter' ORDER BY rank LIMIT 50", match, account);
    const words = searchWords(query).slice(0, 18);
    const keys = await listPrivateKeys(account, `private-search:${account}:`);
    const privateMatches: SearchEntry[] = [];
    for (const key of keys) {
      if (activeAccountId() !== account) return [];
      const value = await readPrivate(account, key);
      if (!value) continue;
      const item: SearchEntry = JSON.parse(value);
      const indexed = searchWords([item.title, item.subtitle || '', item.text].join(' '));
      if (words.every(word => indexed.some(candidate => candidate.startsWith(word)))) privateMatches.push(item);
      if (privateMatches.length >= 50) break;
    }
    return activeAccountId() === account ? [...privateMatches, ...rows.map(row => JSON.parse(row.entry) as SearchEntry)].slice(0, 50) : [];
  });
}

export function searchExcerpt(text: string, query: string) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const needle = searchWords(query)[0] || '';
  const match = flat.normalize('NFC').toLocaleLowerCase('tr-TR').indexOf(needle);
  const start = Math.max(0, match - 45);
  return `${start ? '…' : ''}${flat.slice(start, start + 155).trim()}${flat.length > start + 155 ? '…' : ''}`;
}
