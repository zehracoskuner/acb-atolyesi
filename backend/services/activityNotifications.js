import User from '../models/User.js';
import { humanAccounts, isHumanAccount } from '../config/accountTypes.js';
import Notification from '../models/Notification.js';
import { canReadMature } from './matureAccess.js';
import { chapterPreferences } from './notificationPreferences.js';

async function followers(author, session = null) {
  return User.find({ ...humanAccounts, following: author, blockedCharacters: { $ne: author }, _id: { $ne: author }, role: { $ne: 'banned' } })
    .select('_id birthYear').session(session).lean();
}

export async function notifyNewLog(log) {
  if (!['public', 'followers'].includes(log.visibility)) return;
  const recipients = await followers(log.author);
  if (!recipients.length) return;
  await Notification.insertMany(recipients.map(user => ({
    recipient: user._id, sender: log.author, type: 'new_log', log: log._id,
    text: 'Takip ettiğin bir yazar yeni bir günlük girdisi paylaştı.',
  })));
}

// Called inside the publication transaction, before the first publication is saved.
export async function notifyNewChapter(chapter, work, session) {
  if (chapter.status !== 'published' || chapter.firstPublishedAt || chapter.$locals?.previouslyPublished) return;
  // MongoDB transactions run their queries sequentially on a session.
  const preferences = await chapterPreferences(work._id, session);
  const muted = new Set(preferences.filter(item => !item.enabled).map(item => String(item.user)));
  const explicit = preferences.filter(item => item.enabled).map(item => item.user);
  const subscribers = explicit.length ? await User.find({ ...humanAccounts, _id: { $in: explicit, $ne: work.user },
    blockedCharacters: { $ne: work.user }, role: { $ne: 'banned' } }).select('_id birthYear').session(session).lean() : [];
  const candidates = work.isAnonymous ? subscribers : [...await followers(work.user, session), ...subscribers];
  const recipients = [...new Map(candidates.map(user => [String(user._id), user])).values()]
    .filter(user => !muted.has(String(user._id)) && (!work.contentWarning || canReadMature(user)));
  if (!recipients.length) return;
  await Notification.insertMany(recipients.map(user => ({
    recipient: user._id, sender: work.isAnonymous ? null : work.user, type: 'new_chapter', work: work._id, chapter: chapter._id,
    text: 'Yeni bölüm yayımlandı.',
  })), { session });
}

export async function notifyNewRegistration(user) {
  if (!isHumanAccount(user)) return;
  const admins = await User.find({ ...humanAccounts, role: 'admin', _id: { $ne: user._id } }).select('_id').lean();
  if (!admins.length) return;
  await Notification.insertMany(admins.map(admin => ({
    recipient: admin._id, sender: user._id, type: 'new_registration',
    text: `${user.kullaniciAdi || 'Yeni bir kullanıcı'} atölyeye kayıt oldu.`,
  })));
}
