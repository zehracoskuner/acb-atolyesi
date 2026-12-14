import Chapter from '../models/Chapter.js';
import Work from '../models/Work.js';

// Public comments must not reveal withdrawn or private chapters through a
// secondary endpoint. The caller's reader context also applies the age filter.
export async function publishedDiscussion(workId, chapterId, viewer) {
  const consent = viewer ? { $or: [{ contentWarning: { $ne: true } }, { _id: { $in: viewer.matureAcknowledgements || [] } }] } : {};
  if (chapterId) {
    const chapter = await Chapter.findOne({ _id: chapterId, status: 'published', moderationHold: { $ne: true } }).select('work').lean();
    if (!chapter || (workId && String(workId) !== String(chapter.work))) return false;
    return !!await Work.exists({ _id: chapter.work, status: 'published', publishedChapterIds: chapterId, ...consent });
  }
  return !!workId && !!await Work.exists({ _id: workId, status: 'published', ...consent });
}
