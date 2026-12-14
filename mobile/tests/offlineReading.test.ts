import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ disk: new Map<string, string>(), files: new Map<string, string>(), account: 'reader', freeBytes: 32 * 1024 * 1024, api: vi.fn() }));
vi.mock('../src/api', () => ({ activeAccountId: () => state.account, api: state.api }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getAllKeys: async () => [...state.disk.keys()],
  getItem: async (key: string) => state.disk.get(key) ?? null,
  setItem: async (key: string, value: string) => { state.disk.set(key, value); },
  multiGet: async (keys: string[]) => keys.map(key => [key, state.disk.get(key) ?? null]),
  multiSet: async (items: [string, string][]) => { items.forEach(([key, value]) => state.disk.set(key, value)); },
  multiRemove: async (keys: string[]) => { keys.forEach(key => state.disk.delete(key)); },
  removeItem: async (key: string) => { state.disk.delete(key); },
} }));
vi.mock('expo-file-system/legacy', () => ({ documentDirectory: 'file:///qa/',
  getFreeDiskStorageAsync: async () => state.freeBytes,
  makeDirectoryAsync: async () => {},
  getInfoAsync: async (path: string) => ({ exists: state.files.has(path) }),
  readAsStringAsync: async (path: string) => state.files.get(path),
  writeAsStringAsync: async (path: string, value: string) => { state.files.set(path, value); },
  deleteAsync: async (path: string) => { state.files.delete(path); },
}));
import { changeBookmarks, deleteDownload, listDownloads, readAllBookmarks, readBookmarks, readDownload, saveDownload } from '../src/offlineReading';
import { downloadBook, removeBookDownload } from '../src/bookDownloads';
import { bookmarkPassage, bookmarkPreviews } from '../src/bookmarkArchive';

const work = { _id: 'book', title: 'Eser', status: 'published' };
const chapter = { _id: 'chapter', title: 'Bölüm', contentVersion: 'test', order: 3,
  blocks: [{ id: 'b', index: 0, html: `<p>${'Ç🪶'.repeat(40000)}</p>`, text: 'Ç' }],
  media: [{ type: 'youtube', url: 'https://example.test' }] };
beforeEach(() => { state.disk.clear(); state.files.clear(); state.api.mockReset(); state.account = 'reader'; state.freeBytes = 32 * 1024 * 1024; });

it('stores the downloaded text in order, isolates accounts and removes every part', async () => {
  await saveDownload('reader', work, chapter);
  expect(await listDownloads('reader')).toMatchObject([{ chapter: { title: 'Bölüm', order: 3 } }]);
  expect(await listDownloads('another')).toEqual([]);
  expect(await readDownload('reader', work._id, chapter._id)).toEqual({ work, chapter: { ...chapter, media: undefined } });
  await deleteDownload('reader', work._id, chapter._id);
  expect(state.disk.size).toBe(0);
  expect(state.files.size).toBe(0);
});

it('rejects downloads that need a content warning or belong to another account', async () => {
  await expect(saveDownload('reader', { ...work, contentWarning: true }, chapter)).rejects.toThrow();
  await expect(saveDownload('another', work, chapter)).rejects.toThrow();
  expect(state.disk.size).toBe(0);
});

it('keeps the previous copy when there is too little disk space for an update', async () => {
  await saveDownload('reader', work, chapter);
  state.freeBytes = 1024;
  await expect(saveDownload('reader', work, { ...chapter, contentVersion: 'later' })).rejects.toThrow('yeterli alan yok');
  expect((await readDownload('reader', work._id, chapter._id))?.chapter.contentVersion).toBe(chapter.contentVersion);
  expect(state.files.size).toBe(1);
});

it('keeps independently named bookmarks and applies concurrent changes in order', async () => {
  const item = { id: 'one', title: 'Pencere', location: { scrollPosition: 20 }, version: 'v1' };
  await Promise.all([
    changeBookmarks('reader', work._id, chapter._id, list => [...list, item]),
    changeBookmarks('reader', work._id, chapter._id, list => [...list, { ...item, id: 'two', title: 'Kapı' }]),
  ]);
  expect((await readBookmarks('reader', work._id, chapter._id)).map(mark => mark.title)).toEqual(['Pencere', 'Kapı']);
  expect(await readBookmarks('another', work._id, chapter._id)).toEqual([]);
});

it('recovers old marks and keeps a removed one removed when the old record is still on the device', async () => {
  const legacy = 'reading-bookmarks.v1:downloaded-reading.v1:reader:book:chapter:';
  const raw = JSON.stringify([{ id: 'old', title: 'Pencere', location: { scrollPosition: 18, anchor: { id: 'b', fraction: .4 } }, version: 'v1' }]);
  state.disk.set(legacy, raw);
  expect(await readAllBookmarks('reader')).toMatchObject([{ id: 'old', workId: 'book', chapterId: 'chapter', title: 'Pencere' }]);
  await changeBookmarks('reader', work._id, chapter._id, items => items.map(mark => ({ ...mark, color: 'sage', note: 'Dönülecek yer' })));
  expect(await readAllBookmarks('reader')).toMatchObject([{ id: 'old', color: 'sage', note: 'Dönülecek yer' }]);
  await changeBookmarks('reader', work._id, chapter._id, items => items.filter(mark => mark.id !== 'old'));
  expect(await readAllBookmarks('reader')).toEqual([]);
  expect(state.disk.has(legacy)).toBe(false);
});

it('previews only the exact cached passage in the account and saved chapter version', async () => {
  const blocks = [
    { id: 'b', index: 0, paragraphId: 'passage-a', html: '<p>İlk pasaj</p>', text: 'İlk pasaj.' },
    { id: 'c', index: 1, paragraphId: 'passage-b', html: '<p>Diğer pasaj</p>', text: '  Sessiz avlu.\n\n' + 'Rüzgâr esiyordu. '.repeat(30) },
  ];
  const savedChapter = { ...chapter, blocks };
  await saveDownload('reader', work, savedChapter);
  const mark = { id: 'matched', workId: work._id, chapterId: chapter._id, version: chapter.contentVersion, paragraphId: 'passage-b',
    location: { scrollPosition: 83, anchor: { id: 'c', paragraphId: 'passage-b', fraction: 0.5 } } };
  const legacy = { ...mark, id: 'legacy', paragraphId: undefined, location: { scrollPosition: 18, anchor: { id: 'b', fraction: 0 } } };
  const scrollOnly = { ...mark, id: 'scroll-only', paragraphId: undefined, location: { scrollPosition: 44 } };
  const outdated = { ...mark, id: 'outdated', version: 'old' };
  const detached = { ...mark, id: 'detached', paragraphId: 'gone', location: { scrollPosition: 75, anchor: { id: 'b', fraction: 0 } } };
  const downloads = await listDownloads('reader');
  const previews = await bookmarkPreviews('reader', work._id, [mark, legacy, scrollOnly, outdated, detached], downloads);
  expect([...previews.keys()]).toEqual(['matched', 'legacy']);
  expect(previews.get('legacy')).toBe('İlk pasaj.');
  expect(previews.get('matched')).toMatch(/^Sessiz avlu\. Rüzgâr.+…$/);
  expect(previews.get('matched')!.length).toBeLessThanOrEqual(281);
  expect(bookmarkPassage(mark, { ...savedChapter, blocks: [...blocks, { ...blocks[1]!, id: 'different' }] })).toBeUndefined();
  expect(bookmarkPassage({ ...mark, paragraphId: 'passage-a' }, savedChapter)).toBeUndefined();
  state.account = 'another';
  expect(await bookmarkPreviews('reader', work._id, [mark], downloads)).toEqual(new Map());
  expect(state.api).not.toHaveBeenCalled();
});

it('resumes a partial book without replacing completed files and downloads only changed chapters', async () => {
  const next = { ...chapter, _id: 'next', order: 4, contentVersion: 'v1' };
  const contents = { chapter, next };
  let drops = true;
  const reads: string[] = [];
  state.api.mockImplementation(async (url: string) => {
    if (url.endsWith('/offline-manifest')) return { items: Object.values(contents).map(({ _id, title, order, contentVersion }) => ({ _id, title, order, contentVersion, bytes: 2000 })) };
    const id = url.split('/').at(-1) as keyof typeof contents;
    reads.push(id);
    if (id === 'next' && drops) throw new Error('connection lost');
    return { item: contents[id] };
  });
  await expect(downloadBook('reader', work, () => {})).rejects.toThrow('connection lost');
  expect(await listDownloads('reader')).toMatchObject([{ chapter: { _id: 'chapter' } }]);
  const [saved] = await listDownloads('reader');
  drops = false;
  await downloadBook('reader', work, () => {});
  expect(reads).toEqual(['chapter', 'next', 'next']);
  expect((await listDownloads('reader')).find(item => item.chapter._id === 'chapter')?.file).toBe(saved?.file);
  contents.next = { ...next, contentVersion: 'v2' };
  await downloadBook('reader', work, () => {});
  expect(reads).toEqual(['chapter', 'next', 'next', 'next']);
  expect(await listDownloads('reader')).toEqual(expect.arrayContaining([expect.objectContaining({ chapter: expect.objectContaining({ _id: 'next', contentVersion: 'v2' }) })]));
  await changeBookmarks('reader', work._id, chapter._id, () => [{ id: 'keep', location: { scrollPosition: 17 }, version: 'v1' }]);
  await removeBookDownload('reader', work._id);
  expect(await listDownloads('reader')).toEqual([]);
  expect(await readAllBookmarks('reader')).toMatchObject([{ id: 'keep' }]);
});
