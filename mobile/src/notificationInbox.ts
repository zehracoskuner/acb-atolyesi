import type { Href } from 'expo-router';
import { workshopMobilePath, workshopNoticeEvent } from '../../shared/liveWritingLobby';
import { personalResultMobilePath, resultNoticeEvent } from '../../shared/liveWritingPersonalResult';
import { officialMobilePath } from '../../shared/liveWritingPublication';

type Reference = string | { _id: string } | null;
export type InboxNotice = {
  _id: string; type: string; text: string; read: boolean; createdAt: string;
  sender?: { _id: string; kullaniciAdi?: string; username?: string; avatarUrl?: string } | null;
  work?: { _id: string; title?: string } | null;
  chapter?: { _id: string; title?: string } | null;
  log?: Reference; report?: Reference; unavailable?: boolean; adminReview?: boolean;
  passageId?: string; inlineCommentId?: string; liveWritingEventId?: string; liveWritingOrganizationKind?: string; liveWritingNoticeKind?:string;
  logContext?: { preview?: string } | null;
};

export const unavailableNotice = 'Bu bildirimdeki içerik artık açılamıyor.';
const idOf = (value?: Reference) => typeof value === 'string' ? value : value?._id;
export function noticeText(value?: string) {
  return (value ?? '').replace(/\b[0-9a-f]{24}\b/gi, '').replace(/\s+/g, ' ').trim();
}
export function noticeDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

export function describeNotice(n: InboxNotice) {
  const name = noticeText(n.sender?.kullaniciAdi || n.sender?.username);
  const original = noticeText(n.text);
  const work = noticeText(n.work?.title);
  const chapter = noticeText(n.chapter?.title);
  const context = [work, chapter].filter(Boolean).join(' · ');
  const comment = ['comment', 'log_comment'].includes(n.type);
  const quotedComment = comment ? original.match(/(yorum yaptı|yanıt verdi):\s*["“]([\s\S]*)["”]\.?$/i) : null;
  const preview = noticeText(quotedComment?.[2]);
  const isReply = quotedComment ? quotedComment[1]?.toLocaleLowerCase('tr-TR') === 'yanıt verdi' : /yanıt verdi[.!]?$/i.test(original);
  let label = 'Sistem';
  let icon: 'notifications-outline' | 'heart-outline' | 'chatbubble-outline' | 'person-add-outline' | 'book-outline' | 'journal-outline' | 'at-outline' | 'shield-outline' = 'notifications-outline';
  let message = original || 'Bildirim';
  let actor = '';
  switch (n.type) {
    case 'follow':
      label = 'Takip'; icon = 'person-add-outline'; actor = name;
      message = name ? 'seni takip etmeye başladı.' : 'Yeni takip bildirimi.';
      break;
    case 'like':
    case 'log_like':
      label = 'Beğeni'; icon = 'heart-outline'; actor = name;
      message = !name ? 'Yeni beğeni.' : n.type === 'log_like' ? 'günlük girdini beğendi.' : chapter ? 'bölümünü beğendi.' : 'eserini beğendi.';
      break;
    case 'comment':
    case 'log_comment':
      label = 'Yorum'; icon = 'chatbubble-outline'; actor = name;
      message = !name ? (isReply ? 'Yorumuna yanıt geldi.' : 'Yeni yorum.') : isReply ? 'yorumuna yanıt verdi.'
        : n.type === 'log_comment' ? 'günlük girdine yorum yaptı.' : chapter ? 'bölümüne yorum yaptı.' : 'eserine yorum yaptı.';
      break;
    case 'new_chapter':
      label = 'Yeni bölüm'; icon = 'book-outline'; actor = name;
      message = name ? 'yeni bir bölüm yayımladı.' : 'Yeni bölüm yayımlandı.';
      break;
    case 'new_log':
      label = 'Günlük'; icon = 'journal-outline'; actor = name;
      message = name ? 'yeni bir günlük girdisi paylaştı.' : 'Yeni günlük girdisi paylaşıldı.';
      break;
    case 'mention':
      label = 'Etiketleme'; icon = 'at-outline'; actor = name;
      message = name ? 'seni etiketledi.' : 'Bir etiketleme bildirimi aldın.';
      break;
    case 'new_registration':
      label = 'Yönetim'; icon = 'shield-outline'; actor = name;
      message = name ? 'atölyeye kayıt oldu.' : 'Yeni hesap kaydı.';
      break;
    case 'report_update':
      label = 'Başvuru'; icon = 'shield-outline';
      message = /karar/i.test(original) ? 'Başvuru dosyasına ilişkin bir karar yayımlandı.' : 'Başvuru dosyası güncellendi.';
      break;
    case 'chapter_pending':
    case 'chapter_approved':
    case 'chapter_rejected':
    case 'warning':
    case 'comment_removed':
      label = 'Moderasyon'; icon = 'shield-outline';
      break;
  }
  if (n.unavailable) {
    const decision = ['comment_removed', 'warning'].includes(n.type);
    return { label, icon, actor: '', message: decision ? message + ' ' + unavailableNotice : unavailableNotice, context: '', preview: '' };
  }
  return { label, icon, actor, message, context, preview: preview || (n.type === 'new_log' ? noticeText(n.logContext?.preview) : '') };
}

export function workshopNoticeDestination(n: InboxNotice): Href | undefined {
  if (n.unavailable) return;
  const result = resultNoticeEvent(n);
  if (result) return personalResultMobilePath(result);
  const workshop = workshopNoticeEvent(n);
  if (workshop && n.liveWritingNoticeKind === 'contest_results') return officialMobilePath(workshop);
  if (workshop && n.liveWritingNoticeKind === 'pilot_highlight') return { pathname:'/workshop/[id]', params:{ id:workshop, highlight:'1' } };
  if (workshop && ['review_target','live_finished','review_time_up'].includes(n.liveWritingNoticeKind ?? ''))
    return { pathname:'/admin/[section]', params:{ section:'live-writing-events', event:workshop } };
  if (workshop) return workshopMobilePath(workshop);
}

export function noticeDestination(n: InboxNotice): Href | undefined {
  if (n.unavailable) return;
  const workshop = workshopNoticeDestination(n);
  if (workshop) return workshop;
  const report = idOf(n.report);
  const sender = idOf(n.sender);
  const log = idOf(n.log), work = idOf(n.work), chapter = idOf(n.chapter);
  if (n.type === 'report_update' && report) return { pathname: '/reports', params: { id: report } };
  if (['follow', 'new_registration'].includes(n.type) && sender) return `/profile/${sender}`;
  if (log) return { pathname: '/discussion/[id]', params: { id: log, kind: 'log' } };
  if (!work) return;
  if (n.adminReview !== undefined) return n.adminReview ? { pathname: '/admin/[section]', params: { section: 'review' } } : undefined;
  if (n.type.startsWith('chapter_')) return { pathname: '/studio/[id]', params: { id: work } };
  const discussion = ['comment', 'mention'].includes(n.type);
  if (chapter && n.passageId && n.inlineCommentId) return { pathname: '/read/[workId]/[chapterId]', params: {
    workId: work, chapterId: chapter, mode: 'source', discussion: 'paragraph', passage: n.passageId, inlineComment: n.inlineCommentId,
  } };
  if (chapter) return { pathname: '/read/[workId]/[chapterId]', params: { workId: work, chapterId: chapter, mode: 'start', ...(discussion && { discussion: 'comments' }) } };
  if (discussion) return { pathname: '/discussion/[id]', params: { id: work, kind: 'work' } };
  if (n.type !== 'new_chapter') return { pathname: '/work/[id]', params: { id: work } };
}
