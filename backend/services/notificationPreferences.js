import NotificationPreference from '../models/NotificationPreference.js';
import { workshopAnnouncementPreference } from '../../shared/liveWritingOrganization.js';

export const preferenceId = (user, kind, target) => `${user}:${kind}:${String(target).toLowerCase()}`;

export async function threadMuted(user, { workId, chapterId, logId }) {
  const kind = logId ? 'log' : chapterId ? 'chapter' : 'work';
  const target = logId || chapterId || workId;
  return !!(target && await NotificationPreference.exists({ _id: preferenceId(user, kind, target), enabled: false }));
}

export async function chapterPreferences(workId, session) {
  return NotificationPreference.find({ kind: 'chapters', target: workId }).select('user enabled').session(session).lean();
}

export async function isNotificationMuted(notification) {
  const { recipient, type, work, chapter, log } = notification;
  if (['pilot_announcement','pilot_highlight','contest_results'].includes(notification.liveWritingNoticeKind))
    return !!await NotificationPreference.exists({ _id:preferenceId(recipient, 'workshop', workshopAnnouncementPreference), enabled:false });
  if (type === 'new_chapter' && work)
    return !!await NotificationPreference.exists({ _id: preferenceId(recipient, 'chapters', work), enabled: false });
  if (['comment', 'log_comment', 'mention'].includes(type))
    return threadMuted(recipient, { workId: work, chapterId: chapter, logId: log });
  return false;
}
