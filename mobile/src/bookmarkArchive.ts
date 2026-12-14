import { activeAccountId } from './api';
import { readDownload, type ChapterReaderData, type DownloadMeta, type WorkBookmark } from './offlineReading';

export function bookmarkPassage(mark: WorkBookmark, chapter: ChapterReaderData) {
  if (mark.chapterId !== chapter._id || !mark.version || mark.version !== chapter.contentVersion) return;
  const anchor = mark.location?.anchor;
  if (mark.paragraphId && anchor?.paragraphId && mark.paragraphId !== anchor.paragraphId) return;
  const paragraphId = mark.paragraphId || anchor?.paragraphId;
  if (!paragraphId && !anchor?.id) return;
  const blocks = chapter.blocks.filter(block => paragraphId ? block.paragraphId === paragraphId : block.id === anchor?.id);
  if (blocks.length !== 1) return;
  const text = blocks[0]?.text?.trim().replace(/\s+/g, ' ');
  return text && text.length > 280 ? text.slice(0, 280).replace(/[\uD800-\uDBFF]$|\s+\S*$/u, '') + '…' : text;
}

export async function bookmarkPreviews(account: string, workId: string, marks: readonly WorkBookmark[], downloads: readonly DownloadMeta[]) {
  const previews = new Map<string, string>();
  if (activeAccountId() !== account) return previews;
  const versions = new Map(downloads.filter(item => item.work._id === workId).map(({ chapter }) => [chapter._id, chapter.contentVersion]));
  const candidates = marks.filter(mark => mark.workId === workId && mark.version && versions.get(mark.chapterId) === mark.version
    && (mark.paragraphId || mark.location?.anchor?.paragraphId || mark.location?.anchor?.id));
  const chapterIds = [...new Set(candidates.map(mark => mark.chapterId))];
  const cached = await Promise.all(chapterIds.map(chapter => readDownload(account, workId, chapter).catch(() => null)));
  if (activeAccountId() !== account) return previews;
  const chapters = new Map(cached.flatMap(item => item ? [[item.chapter._id, item.chapter] as const] : []));
  for (const mark of candidates) {
    const chapter = chapters.get(mark.chapterId);
    const passage = chapter && bookmarkPassage(mark, chapter);
    if (passage) previews.set(mark.id, passage);
  }
  return previews;
}
