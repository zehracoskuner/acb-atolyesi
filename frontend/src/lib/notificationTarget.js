import { workshopNoticeEvent, workshopWebPath } from '../../../shared/liveWritingLobby.ts';
import { personalResultWebPath, resultNoticeEvent } from '../../../shared/liveWritingPersonalResult.ts';
import { officialWebPath } from '../../../shared/liveWritingPublication.ts';

const id = value => typeof value === "string" ? value : value?._id;
export function notificationTarget(n) {
  const workshop = workshopNoticeEvent(n);
  const result = resultNoticeEvent(n);
  if (result && !n.unavailable) return { path: personalResultWebPath(result), action: 'Kişisel sonucu aç' };
  if (workshop && !n.unavailable) {
    if (n.liveWritingNoticeKind === 'contest_results') return { path:officialWebPath(workshop), action:'Resmî yarışma sonucunu aç' };
    if (n.liveWritingNoticeKind === 'pilot_highlight') return { path:`${workshopWebPath(workshop)}?highlight=1`, action:'Öne çıkan metni aç' };
    if (['review_target','live_finished','review_time_up'].includes(n.liveWritingNoticeKind)) return { path:`/admin?section=live-writing-events&event=${encodeURIComponent(workshop)}`, action:'Kapanış seçeneklerini aç' };
    if (n.liveWritingNoticeKind === 'technical_end') return { path:workshopWebPath(workshop), action:'Kurtarma durumunu aç' };
    return { path:workshopWebPath(workshop), action:'Etkinliği aç' };
  }
  if (n.type === "report_update" && id(n.report)) return { path: '/basvurular/' + id(n.report), action: "Başvuruyu aç" };
  if (["follow", "new_registration"].includes(n.type) && id(n.sender)) return { path: '/profile/' + id(n.sender), action: "Profili gör" };
  if (id(n.log)) return { path: '/profile/' + (id(n.logContext?.author) || (n.type === 'new_log' && id(n.sender)) || id(n.recipient) || 'me') + '?tab=log&log=' + encodeURIComponent(id(n.log)), label: "GÜNLÜK", title: n.logContext?.preview || "Günlük girdisi", action: "Günlüğü aç" };
  if (id(n.work)) {
    if (n.type.startsWith("chapter_")) return { path: '/work/' + id(n.work) + '/chapters', label: "ESER", title: n.work.title, action: "Bölümleri yönet" };
    const chapter = id(n.chapter);
    const query = new URLSearchParams(chapter ? { chapter } : {});
    if (chapter && n.passageId && n.inlineCommentId) { query.set('passage', n.passageId); query.set('inlineComment', n.inlineCommentId); }
    return { path: chapter ? '/read/' + id(n.work) + '?' + query : '/story/' + id(n.work),
      label: chapter ? "BÖLÜM" : "ESER", title: chapter ? [n.work.title, n.chapter.title || "Bölüm"].filter(Boolean).join(' · ') : n.work.title,
      action: chapter ? "Bölümü aç" : "Eseri aç" };
  }
  return null;
}
