import { activeAccountId, api } from './api';
import { orderedChapters } from './chapterOrder';
import { canDownload, deleteDownload, downloadDirectory, listDownloads, readDownload, saveDownload, serializeReadingOperation, updateDownloadIndex,
  type ChapterReaderData, type DownloadMeta, type ChapterIndex } from './offlineReading';
import type { Work } from './types';

type ManifestChapter = ChapterIndex & { contentVersion: string; bytes: number };
export type DownloadedBook = { work: Work; chapters: DownloadMeta[] };

export function downloadedBooks(items: DownloadMeta[]): DownloadedBook[] {
  const books = new Map<string, DownloadedBook>();
  for (const item of items) {
    if (!books.has(item.work._id)) books.set(item.work._id, { work: item.work, chapters: [] });
    books.get(item.work._id)!.chapters.push(item);
  }
  return Array.from(books.values(), book => {
    const indexed = new Map(book.chapters.map(item => [item.chapter._id, item]));
    return { ...book, chapters: orderedChapters(book.chapters.map(item => item.chapter)).map(item => indexed.get(item._id)!) };
  });
}

export const downloadManifest = async (work: string) => (await api<{ items: ManifestChapter[] }>(`/public/works/${work}/offline-manifest`)).items;
export function missingDownloads(items: ManifestChapter[], cached: DownloadMeta[]) {
  const versions = new Map(cached.map(item => [item.chapter._id, item.chapter.contentVersion]));
  return items.filter(item => versions.get(item._id) !== item.contentVersion);
}

const operation = (account: string, work: string) => `book-download:${account}:${work}`;
const coverFile = (account: string, work: string) => `cover-${encodeURIComponent(account)}-${encodeURIComponent(work)}.img`;
async function cacheCover(account: string, work: Work) {
  if (!work.coverImage || !/^https:\/\//i.test(work.coverImage)) return work.coverImage;
  const { fs, directory } = await downloadDirectory();
  const path = directory + coverFile(account, work._id);
  try {
    if ((await fs.getInfoAsync(path)).exists) return path;
    await fs.makeDirectoryAsync(directory, { intermediates: true });
    const result = await fs.downloadAsync(work.coverImage, path);
    if (result.status >= 200 && result.status < 300) return path;
    await fs.deleteAsync(path, { idempotent: true });
  } catch { await fs.deleteAsync(path, { idempotent: true }).catch(() => {}); }
  return work.coverImage;
}
export function downloadBook(account: string, work: Work, progress: (done: number, total: number) => void) {
  return serializeReadingOperation(operation(account, work._id), async () => {
    if (activeAccountId() !== account || !canDownload(work)) throw new Error('Bu eser indirilemiyor.');
    const items = await downloadManifest(work._id);
    if (!items.length) throw new Error('İndirilebilecek yayımlanmış bölüm yok.');
    const cached = (await listDownloads(account)).filter(item => item.work._id === work._id);
    const authorized = new Set(items.map(item => item._id));
    for (const item of cached) if (!authorized.has(item.chapter._id)) await deleteDownload(account, work._id, item.chapter._id);
    const pending = new Set(missingDownloads(items, cached).map(item => item._id));
    const { fs } = await downloadDirectory();
    const bytes = items.reduce((total, item) => total + (pending.has(item._id) ? item.bytes : 0), 0);
    if (bytes && typeof fs.getFreeDiskStorageAsync === 'function' && await fs.getFreeDiskStorageAsync() < bytes + 1024 * 1024)
      throw new Error('Cihazda bu kitabı indirmek için yeterli alan yok.');
    const snapshot = { ...work, chapterCount: items.length, coverImage: await cacheCover(account, work) };
    let done = 0;
    progress(done, items.length);
    for (const item of items) {
      if (activeAccountId() !== account) throw new Error('İndirme için yeniden giriş yap.');
      if (!pending.has(item._id) && await readDownload(account, work._id, item._id).catch(() => null)) await updateDownloadIndex(account, snapshot, item);
      else {
        const { item: chapter } = await api<{ item: ChapterReaderData }>(`/public/works/${work._id}/chapters/${item._id}`);
        await saveDownload(account, snapshot, chapter);
      }
      progress(++done, items.length);
    }
    return items;
  });
}

export function removeBookDownload(account: string, work: string) {
  return serializeReadingOperation(operation(account, work), async () => {
    if (activeAccountId() !== account) throw new Error('İndirmeleri yönetmek için yeniden giriş yap.');
    for (const item of await listDownloads(account)) if (item.work._id === work) await deleteDownload(account, work, item.chapter._id);
    const { fs, directory } = await downloadDirectory();
    await fs.deleteAsync(directory + coverFile(account, work), { idempotent: true });
  });
}
