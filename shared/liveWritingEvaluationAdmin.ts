export const evaluationViews = {
  groups: 'Grup dağılımı', statistics: 'Değerlendirme istatistikleri', assignments: 'Atamalar',
  moderation: 'Moderasyon', signals: 'Şüpheli kayıtlar', preview: 'Sonuç önizleme',
};
export const evaluationActions = {
  open: 'Değerlendirmeyi başlat', pause: 'Duraklat', resume: 'Devam ettir', extend: 'Ortak süreyi uzat',
  cancel: 'Değerlendirmeyi iptal et', finalize: 'Sonuçları kesinleştir', publish: 'Sonuçları yayımla', complete: 'Etkinliği tamamla',
  release_technical: 'Teknik beklemeyi kaldır', announce_results: 'Akış’ta sonuç duyurusu yayımla', withdraw_result_notice: 'Sonuç duyurusunu kaldır',
  finish_publish: 'Etkinliği bitir ve sonuçları açıkla', finish_async: 'Etkinliği bitir, değerlendirmeleri 24 saat açık tut',
  finish_private: 'Etkinliği sonuç yayımlamadan bitir', publish_highlight:'Öne çıkan metni Akış’ta yayımla', withdraw_highlight:'Öne çıkan metni geri çek',
  contest_reopen_first:'İlk turdaki eksikleri tamamla', contest_open_community:'Topluluk turunu başlat',
  contest_extend:'Topluluk değerlendirmesini uzat', contest_no_trophy:'Yarışmayı kupa dağıtmadan tamamla',
  hide: 'Yorumu gizle', hide_late: 'Geç yorumu gizle', invalidate: 'Değerlendirmeyi geçersiz kıl',
  dismiss: 'Bildirimi kapat', dismiss_late: 'Geç yorum bildirimini kapat',
};
export const evaluationStages = ['submission', 'reviewing', 'review_paused', 'results_review', 'review_complete', 'results_published', 'completed', 'cancelled'];
const statusLabels: Record<string, string> = {
  pending: 'Bekliyor', reading: 'Okunuyor', draft: 'Taslak', completed: 'Tamamlandı',
  expired: 'Süresi doldu', cancelled: 'İptal edildi', reassign: 'Yeniden atama gerekli',
};
const signalLabels: Record<string, string> = {
  unauthorized: 'Yetkisiz atama erişimi veya yazma girişimi', duplicate: 'Mükerrer değerlendirme girişimi',
  minimum: 'Bütün ölçütlerde sürekli en düşük puan', maximum: 'Bütün ölçütlerde sürekli en yüksek puan',
  rapid: '10 saniyede en az üç değerlendirme', reciprocal: 'Birden fazla karşılıklı değerlendirme',
  repeated_feedback: 'Tekrarlanan geri bildirim',
};
const reportLabels: Record<string, string> = {
  abuse: 'Hakaret', harassment: 'Taciz', personal_information: 'Kişisel bilgi', irrelevant: 'İlgisiz içerik',
};
const achievementLabels: Record<string, string> = {
  exercise_fit: 'Egzersize en başarılı yaklaşım', originality: 'En özgün fikir',
  style: 'En etkileyici anlatım', reader_impact: 'Okurda en güçlü etki',
};
type Identity = { id: string; username?: string | null };
type Score = { criterion: string; score: number | null };
export type EvaluationView = keyof typeof evaluationViews;
export type EvaluationAction = keyof typeof evaluationActions;
export type EvaluationRow = {
  group?: number; code?: string; members?: number; target?: number; count?: number; complete?: number; missing?: number;
  extra?: number; limited?: boolean; assignment?: string; author?: Identity; reviewer?: Identity;
  authorVisibility?: string; feedbackVisibility?: string; status?: string; assignedAt?: string; recordedAt?: string; extraReason?: string;
  scores?: Score[]; total?: number | null; feedback?: string; lateFeedback?: string; lateAt?: string;
  feedbackParts?: { liked?:string; improve?:string }; lateFeedbackParts?: { liked?:string; improve?:string };
  hidden?: boolean; lateHidden?: boolean; invalid?: boolean; reports?: { kind: string; reason: string }[];
  reportDismissed?: boolean; lateReportDismissed?: boolean;
  moderation?: { action: EvaluationAction; by: string; at: string; reason: string }[];
  actor?: Identity; kind?: string; at?: string; rank?: number | null; averageScore?: number | null; reviewCount?: number;
  criterionAverages?: Score[]; achievements?: string[]; awardCandidates?: string[];
};
export type EvaluationPage = {
  items: EvaluationRow[]; page: number; nextPage: number | null; revision: number; phase: string;
  serverTime: string; deadline?: string; pausedAt?: string; actions: EvaluationAction[];
  validTexts: number; groupCount: number; assigned?: number; complete?: number; extra?: number;
  reports?: number; late?: number; invalid?: number; publishedVersion: number | null;
  versions: { version: number; publishedAt?: string; reason?: string }[];
  tournament?: { phase:'initial'|'preliminary'|'community'|'final'; competitors:number; submissions:number; categories:Record<string,number>;
    admitted:number; minimum:number; ideal:number; sufficient:boolean; withoutTrophy:boolean; distribution:{ min:number|null; max:number|null; average:number|null };
    community:number; reachMinimum:number; reachIdeal:number; samples:{ code:string; category?:string; assigned:number; first:number; total:number; community:number;
      admitted:boolean; average:number|null }[]; standings:{ code:string; count:number; average:number|null; winner:boolean }[] };
  reviewHoldAt?: string;
  closing?: { valid:number; missing:number; unopened:number; average:number|null; sufficient:boolean; volunteer:number; ongoing:number; inProgress:number;
    coverage:{ code:string; count:number; target:number }[] };
  highlight?: { reason?:string; key?:string; code?:string; text?:string; averageScore?:number; reviewCount?:number; publicationAllowed?:boolean };
  pilotStats?: { capacity:number; applied:number; confirmed:number; attended:number; validTexts:number; assigned:number; finished:number; returned:number };
};
export function contestAdminLines(data: NonNullable<EvaluationPage['tournament']>) {
  const stage = { initial:'İlk değerlendirme', preliminary:'Ön eleme', community:'Topluluk değerlendirmesi', final:'Nihai değerlendirme' }[data.phase];
  const numbers = data.distribution;
  return [stage, `${data.competitors} yarışmacı · ${data.submissions} geçerli teslim`,
    Object.entries(data.categories).map(([key,count]) => `${key} · ${count}`).join(' / '),
    `${data.admitted} topluluk turuna uygun metin · ${data.community} geçerli topluluk değerlendirmesi`,
    `Metin başına en az ${numbers.min ?? '—'} · en çok ${numbers.max ?? '—'} · ortalama ${numbers.average?.toLocaleString('tr-TR',{ maximumFractionDigits:2 }) ?? '—'}`,
    `${data.reachMinimum} metin asgari ${data.minimum} · ${data.reachIdeal} metin ideal ${data.ideal} hedefine ulaştı`,
    ...(data.standings.length ? [data.sufficient ? 'Asgari koşul bütün uygun metinlerde sağlandı.' : 'Asgari koşul için eksik değerlendirme var.'] : [])];
}
export function pilotClosingLines(closing: NonNullable<EvaluationPage['closing']>, finished: number) {
  return [`${closing.coverage.length} geçerli metin · ${closing.valid} geçerli değerlendirme`,
    `Metin başına ortalama ${closing.average?.toLocaleString('tr-TR', { maximumFractionDigits:2 }) ?? '—'}`,
    `${closing.unopened} okunmamış · ${closing.missing - closing.unopened} az okunmuş metin`,
    `${finished} katılımcı temel atamalarını tamamladı · ${closing.volunteer} gönüllü değerlendirme`,
    `${closing.inProgress} devam eden değerlendirme · ${closing.ongoing - closing.inProgress} başlanmamış atama`,
    closing.sufficient ? 'Öneri · Metinler değerlendirme hedefine ulaştı.' : 'Öneri · Az okunmuş metinlere zaman tanımayı veya mevcut verilerle bitirmeyi değerlendirin.'];
}
export function pilotEvaluationRates(stats: NonNullable<EvaluationPage['pilotStats']>) {
  const rate = (count: number, total: number) => total ? `${count}/${total} · %${Math.round(count / total * 100)}` : '—';
  return [
    ['Başvuru / kontenjan', rate(stats.applied, stats.capacity)],
    ['Yoklama / kesin katılım', rate(stats.attended, stats.confirmed)],
    ['Geçerli teslim / yoklama', rate(stats.validTexts, stats.attended)],
    ['Temel atamalarını tamamlayan / atama alan', rate(stats.finished, stats.assigned)],
    ['Canlı süre sonrası Akış’tan dönen / atama alan', rate(stats.returned, stats.assigned)],
  ] as const;
}
export function evaluationPath(base: string, view: EvaluationView, page: number, group: number, version: number) {
  return `${base}?view=${view}&page=${page}${group ? `&group=${group}` : ''}${version ? `&version=${version}` : ''}`;
}
export function evaluationTotals(data: EvaluationPage) {
  return [
    ['Geçerli metin', data.validTexts], ['Grup', data.groupCount], ['Atama', data.assigned ?? 0],
    ['Tamamlanan', data.complete ?? 0], ['Eksik', Math.max(0,(data.assigned ?? 0) - (data.complete ?? 0))],
    ['Ek atama', data.extra ?? 0], ['Geç geri bildirim', data.late ?? 0],
    ['Bekleyen bildirim', data.reports ?? 0], ['Geçersiz', data.invalid ?? 0],
  ] as const;
}

const value = (number?: number | null) => number == null ? '—' : number.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const identity = (record?: Identity) => record ? `${record.username ?? 'Hesap'} · ${record.id}` : '—';
export function evaluationRow(view: EvaluationView, row: EvaluationRow, labels: Map<string, string>, date: (at: string) => string) {
  const group = row.group ? `Grup ${row.group}` : 'Grup kaydı yok';
  const title = row.code ? `${group} · ${row.code}` : group;
  if (view === 'groups') return { title, lines: [`${row.members} metin · Kişi başına ${row.target} atama`, `${row.complete} geçerli · ${row.missing} eksik`] };
  if (view === 'statistics') return { title, lines: [`${row.count}/${row.target} geçerli · ${row.missing} eksik · ${row.extra} ek atama`,
    ...(row.limited ? ['Sıralama için yetersiz değerlendirme'] : [])] };
  if (view === 'preview') return { title, lines: [`Sıra ${value(row.rank)} · Ortalama ${value(row.averageScore)} · ${row.reviewCount} değerlendirme`,
    ...(row.limited ? ['Sınırlı değerlendirme · sıralama dışı'] : []),
    ...(row.criterionAverages ?? []).map(score => `${labels.get(score.criterion) ?? score.criterion} · ${value(score.score)}`),
    ...(row.awardCandidates ?? (row.achievements ?? []).map(id => achievementLabels[id] ?? labels.get(id) ?? id))] };
  if (view === 'signals') return { title: signalLabels[row.kind ?? ''] ?? row.kind ?? '', lines: [
    `${identity(row.actor)} · ${row.count} kayıt`, ...(row.at ? [date(row.at)] : []),
  ] };
  return { title, lines: [
    `${statusLabels[row.status ?? ''] ?? row.status ?? ''}${row.extraReason ? ' · Eksik değerlendirme için ek atama' : ''}`,
    `Yazar · ${identity(row.author)} · ${row.authorVisibility === 'username' ? 'İsimli' : 'Anonim'}`,
    `Değerlendiren · ${identity(row.reviewer)} · ${row.feedbackVisibility === 'username' ? 'İsimli' : 'Anonim'}`,
    ...(row.assignedAt ? [`Atandı · ${date(row.assignedAt)}`] : []), ...(row.recordedAt ? [`Tamamlandı · ${date(row.recordedAt)}`] : []),
    ...(row.scores ?? []).map(score => `${labels.get(score.criterion) ?? score.criterion} · ${score.score}`),
    ...(row.total != null ? [`Toplam · ${row.total}/20`] : []), ...feedbackLines(row.feedbackParts,row.feedback),
    ...(row.lateFeedback ? [`Geç geri bildirim · ${row.lateAt ? date(row.lateAt) : ''}`, ...feedbackLines(row.lateFeedbackParts,row.lateFeedback)] : []),
    ...(row.reports ?? []).map(report => `${report.kind === 'text' ? 'Anonim metin bildirimi' : report.kind === 'late' ? 'Geç yorum bildirimi' : 'Yorum bildirimi'} · ${reportLabels[report.reason] ?? report.reason}`),
    ...(row.moderation ?? []).map(item => `${evaluationActions[item.action]} · ${date(item.at)} · ${item.by} · ${item.reason}`),
  ] };
}

function feedbackLines(parts?: EvaluationRow['feedbackParts'], legacy?: string) {
  return parts ? [parts.liked && `Olumlu gözlem · ${parts.liked}`, parts.improve && `Gelişim önerisi · ${parts.improve}`]
    .filter((line): line is string => !!line) : legacy ? [legacy] : [];
}

export function moderationActions(row: EvaluationRow): EvaluationAction[] {
  if (row.reports?.length && row.reports.every(report => report.kind === 'text')) return [];
  return [...(row.feedback && !row.hidden ? ['hide' as const] : []),
    ...(row.lateFeedback && !row.lateHidden ? ['hide_late' as const] : []),
    ...(row.recordedAt && !row.invalid ? ['invalidate' as const] : []),
    ...(row.reports?.some(item => item.kind === 'regular') && !row.reportDismissed && !row.hidden && !row.invalid ? ['dismiss' as const] : []),
    ...(row.reports?.some(item => item.kind === 'late') && !row.lateReportDismissed && !row.lateHidden ? ['dismiss_late' as const] : [])];
}
