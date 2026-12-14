import Chapter from '../models/Chapter.js';
import Log from '../models/Log.js';
import NotificationPreference from '../models/NotificationPreference.js';
import Work from '../models/Work.js';
import { canReadLog } from './logAccess.js';

const pageSize = 20;
const refKey = ({ kind, id }) => `${kind}:${id}`;

async function describe(targets, userId) {
  if (!targets.length) return new Map();
  const ids = kind => targets.filter(item => item.kind === kind).map(item => item.id);
  const chapterIds = ids('chapter'), logIds = ids('log');
  const [chapters, logs] = await Promise.all([
    chapterIds.length ? Chapter.find({ _id: { $in: chapterIds }, status: 'published', moderationHold: { $ne: true } }).select('title work').lean() : [],
    logIds.length ? Log.find({ _id: { $in: logIds } }).select('author content visibility moderationHold').lean() : [],
  ]);
  const workIds = [...ids('chapters'), ...ids('work'), ...chapters.map(item => item.work)];
  const works = workIds.length
    ? await Work.find({ _id: { $in: workIds }, status: 'published' }).select('title publishedChapterIds').lean() : [];
  const worksById = new Map(works.map(work => [String(work._id), work]));
  const details = new Map();
  for (const work of works) {
    details.set(`chapters:${work._id}`, { title: work.title });
    details.set(`work:${work._id}`, { title: work.title, subtitle: 'Eser sohbeti' });
  }
  for (const chapter of chapters) {
    const work = worksById.get(String(chapter.work));
    if (work?.publishedChapterIds?.some(id => String(id) === String(chapter._id))) {
      details.set(`chapter:${chapter._id}`, { title: chapter.title, subtitle: work.title });
    }
  }
  await Promise.all(logs.map(async log => {
    if (!await canReadLog(log, userId)) return;
    const content = log.content.replace(/\s+/g, ' ').trim();
    details.set(`log:${log._id}`, {
      title: content.length > 95 ? `${content.slice(0, 95).trimEnd()}…` : content,
      subtitle: 'Günlük sohbeti',
    });
  }));
  return details;
}

export async function listNotificationSettings(userId, { section, page, recent }) {
  const filter = section === 'works'
    ? { user: userId, kind: 'chapters' }
    : { user: userId, kind: { $in: ['work', 'chapter', 'log'] }, enabled: false };
  const [savedPage, mutedRecent] = await Promise.all([
    NotificationPreference.find(filter).sort('_id').skip((page - 1) * pageSize).limit(pageSize + 1).lean(),
    recent.length ? NotificationPreference.find({ ...filter, _id: {
      $in: recent.map(item => `${userId}:${refKey(item)}`),
    } }).select('_id').lean() : [],
  ]);
  const saved = savedPage.slice(0, pageSize).map(item => ({ kind: item.kind, id: String(item.target), enabled: item.enabled }));
  const mutedKeys = new Set(mutedRecent.map(item => String(item._id)));
  const unmuted = recent.filter(item => !mutedKeys.has(`${userId}:${refKey(item)}`));
  const details = await describe([...saved, ...unmuted], userId);
  return {
    items: saved.map(item => ({ ...item, title: null, ...details.get(refKey(item)) })),
    recent: unmuted.flatMap(item => {
      const detail = details.get(refKey(item));
      return detail ? [{ ...item, enabled: null, ...detail }] : [];
    }),
    hasMore: savedPage.length > pageSize,
  };
}
