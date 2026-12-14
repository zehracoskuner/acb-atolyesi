export const archiveCategories = {
  participants: 'Katılımcılar', texts: 'Teslimler', reviews: 'Değerlendirmeler', feedback: 'Geri bildirimler',
  results: 'Grup sonuçları', awards: 'Kupalar ve başarılar', moderation: 'Moderasyon kayıtları',
  administration: 'Yönetici işlemleri', technical: 'Teknik olaylar',
};
export const archiveViews = { summary: 'Özet', ...archiveCategories, history: 'İndirme geçmişi' };
export type ArchiveView = keyof typeof archiveViews;
const flags = { yes: 'Var / Evet', no: 'Yok / Hayır' };
export const archiveFilterFields: { key: string; label: string; options?: Record<string, string> }[] = [
  { key: 'user', label: 'Kullanıcı hesabı kimliği' }, { key: 'group', label: 'Grup' },
  { key: 'delivery', label: 'Teslim', options: { submitted: 'Teslim edildi', technical: 'Teknik tolerans', missing: 'Teslim yok' } },
  { key: 'reviewStatus', label: 'Değerlendirme', options: { pending: 'Bekliyor', reading: 'Okunuyor', draft: 'Taslak', completed: 'Tamamlandı',
    expired: 'Süresi doldu', cancelled: 'İptal', reassign: 'Yeniden atanacak' } },
  { key: 'minScore', label: 'En düşük toplam puan' }, { key: 'maxScore', label: 'En yüksek toplam puan' },
  { key: 'feedback', label: 'Geri bildirim', options: flags }, { key: 'late', label: 'Geç geri bildirim', options: flags },
  { key: 'invalid', label: 'Geçersiz değerlendirme', options: flags },
  { key: 'moderation', label: 'Moderasyon', options: { reported: 'Şikâyet var', hidden: 'Gizli', invalidated: 'Geçersiz', none: 'İşlem yok' } },
  { key: 'rank', label: 'Grup derecesi' }, { key: 'consent', label: 'Lider tablosu izni', options: flags },
  { key: 'technical', label: 'Teslim / değerlendirme teknik kaydı', options: flags },
];
export const criterionNames: Record<string, string> = {
  exercise_fit: 'Egzersize uygunluk', originality: 'Özgünlük ve yaratıcılık', style: 'Anlatım ve üslup', reader_impact: 'Okur üzerindeki etki',
};
export const caseActions: Record<string, string> = {
  open: 'Vaka aç', claim: 'İncelemeye al', note: 'Not kaydet', hide: 'Yorumu gizle', hide_late: 'Geç yorumu gizle',
  propose: 'Geçersizlik öner', accept: 'Öneriyi onayla', reject: 'Öneriyi reddet',
  restore: 'Yorumu yeniden göster', restore_late: 'Geç yorumu yeniden göster',
  pause: 'Duraklat', resume: 'Devam et', extend: 'Süreyi uzat', technical: 'Teknik olay bildir',
};
export const workflowLabels: Record<string, string> = {
  open: 'Açık', reviewing: 'İnceleniyor', proposed: 'Yönetici kararı bekliyor', accepted: 'Onaylandı', rejected: 'Reddedildi',
  inspect: 'İnceleme', generate: 'Arşiv oluşturma', download: 'Arşiv indirme', completed: 'Tamamlandı',
  cancelled: 'İptal edildi', failed: 'Başarısız', started: 'Başladı', full: 'Tam', filtered: 'Filtreli / kategori',
  moderator_assign: 'Moderatör atandı', moderator_permissions: 'Moderatör yetkileri değişti',
  moderator_revoke: 'Moderatör ataması kaldırıldı', moderator_technical: 'Moderatör teknik olay bildirimi',
};
const patternLabels: Record<string, string> = {
  maximum: 'Her ölçütte üst sınır', minimum: 'Her ölçütte alt sınır', rapid: 'Kısa aralıklı gönderimler',
  reciprocal: 'Karşılıklı değerlendirme', repeated_feedback: 'Tekrarlanan geri bildirim',
};
export type ArchiveRecord = {
  id?: string; _id?: string; assignment?: string; userId?: string; username?: string; code?: string; group?: number;
  text?: string; reviewId?: string; submissionId?: string; authorId?: string; reviewerId?: string;
  reviewerUsername?: string; authorUsername?: string; feedback?: string; lateFeedback?: string;
  title?: string; rank?: number; tied?: boolean; averageScore?: number; reviewCount?: number;
  valid?: boolean; invalid?: boolean; invalidReason?: string; late?: boolean; hidden?: boolean; lateHidden?: boolean;
  sender?: { id?: string; username?: string }; recipient?: { id?: string; username?: string };
  by?: { id?: string; username?: string }; decision?: { action: string; reason: string };
  kind?: string; status?: string; at?: string; recordedAt?: string; submittedAt?: string; action?: string; reviewStatus?: string;
  version?: number; count?: number; type?: string; categories?: string[]; admin?: string; failure?: string; reason?: string;
  scores?: { criterion: string; score: number }[]; claimedByMe?: boolean; textOnly?: boolean; reports?: ArchiveRecord[]; history?: ArchiveRecord[];
  decisions?: ArchiveRecord[]; caseId?: string; technical?: boolean; delivery?: string; reviewProgress?: string;
  signals?: { kind: string; count: number }[];
};
export type ArchiveSummary = {
  name: string; eventNumber?: number; preliminary: boolean; version?: number; status: string; publishedVersion?: number;
  applications: number; capacity?: number; confirmed: number; waitlisted: number; attendance: number; writing: number;
  validTexts: number; lateTexts: number; recoveryLate?: number; reviewCompletedPeople: number; incompletePeople: number; assignments: number;
  complete: number; missing: number; extra: number; late: number; invalid: number; insufficient: number; hidden: number; reports: number;
};
export type ArchiveResponse = {
  summary: ArchiveSummary; items?: ArchiveRecord[]; nextPage?: number; text?: ArchiveRecord; person?: ArchiveRecord;
  feedback?: ArchiveRecord[]; moderation?: ArchiveRecord[]; result?: ArchiveRecord; awards?: ArchiveRecord[];
};
export type WorkshopModerator = { user: string; username?: string; active?: boolean; pause?: boolean; resume?: boolean; extend?: boolean };
export type ModeratorPage = { items: WorkshopModerator[]; candidates: WorkshopModerator[]; nextPage?: number };
export type CasePage = { items?: ArchiveRecord[]; item?: ArchiveRecord; nextPage?: number; stats: { _id: string; count: number }[];
  name: string; status: string; revision: number; actions: string[]; assigned: number; incomplete: number };

export function archiveQuery(values: Record<string, string | number | undefined>) {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value != null && value !== '')
    .map(([key, value]) => [key, String(value).trim()])).toString();
}

export function archiveRowKey(row: ArchiveRecord, index: number) {
  return row.id ?? row._id ?? row.caseId ?? row.assignment ?? `${row.code ?? row.action ?? row.kind ?? 'row'}-${index}`;
}
export function archiveSummaryCells(summary: ArchiveSummary) {
  return [['Başvuru',summary.applications],['Kontenjan',summary.capacity],['Kesin katılım',summary.confirmed],['Yedek',summary.waitlisted],
    ['Yoklama',summary.attendance],['Yazmaya giriş',summary.writing],['Geçerli teslim',summary.validTexts],['Teknik tolerans',summary.lateTexts],
    ...(summary.recoveryLate != null ? [['Geç teslim denemesi',summary.recoveryLate] as const] : []),
    ['Atama',summary.assignments],['Tamamlanan',summary.complete],['Eksik',summary.missing],['Ek',summary.extra],
    ['Geç geri bildirim',summary.late],['Geçersiz',summary.invalid],['Yetersiz değerlendirme',summary.insufficient],
    ['Değerlendirmesi tamamlanan kişi',summary.reviewCompletedPeople],['Eksik katılım',summary.incompletePeople],
    ['Şikâyet',summary.reports],['Gizli geri bildirim',summary.hidden]] as const;
}
const identity = (person?: { id?: string; username?: string }) => person?.username ?? person?.id;
export function archiveRecordHeading(row: ArchiveRecord) {
  return row.title ?? row.username ?? row.code ?? row.reviewerUsername ?? identity(row.sender) ??
    (row.action && (workflowLabels[row.action] ?? caseActions[row.action] ?? row.action)) ?? row.kind ?? row.reviewId ?? row.id;
}
export function archiveRecordLines(row: ArchiveRecord) {
  const flat = row as ArchiveRecord & Record<string, unknown>;
  return [
    row.code, row.group != null ? `Grup ${row.group}` : null, row.status && (workflowLabels[row.status] ?? row.status),
    row.reviewStatus && `Atama durumu · ${workflowLabels[row.reviewStatus] ?? row.reviewStatus}`,
    row.recordedAt ?? row.submittedAt ?? row.at,
    row.userId && `Hesap ${row.userId}`, row.authorUsername && `Yazar · ${row.authorUsername}`,
    row.reviewerUsername && `Değerlendiren · ${row.reviewerUsername}`,
    row.sender && `Gönderen · ${identity(row.sender) ?? '—'}`, row.recipient && `Alıcı · ${identity(row.recipient) ?? '—'}`,
    row.by && `İşlemi yapan · ${identity(row.by) ?? '—'}`,
    ...Object.keys(criterionNames).filter(key => flat[key] != null).map(key => `${criterionNames[key]} · ${flat[key]}`),
    ...(row.scores ?? []).map(score => `${criterionNames[score.criterion] ?? score.criterion} · ${score.score}`),
    row.reviewCount != null && `${row.reviewCount} geçerli değerlendirme`,
    row.averageScore != null && `Ortalama ${row.averageScore.toLocaleString('tr-TR')}`,
    row.rank ? `${row.rank}. grup derecesi${row.tied ? ' (eşit)' : ''}` : row.reviewCount != null ? 'Kesin derece yok' : null,
    row.valid === false || row.invalid ? 'Geçersiz' : null, row.invalidReason,
    row.late && 'Geç geri bildirim', row.hidden && 'Gizli yorum', row.lateHidden && 'Gizli geç yorum', row.decision?.reason,
    row.delivery, row.reviewProgress, row.type && (workflowLabels[row.type] ?? row.type),
    row.version != null && `Sürüm ${row.version}`, row.count != null && `${row.count} kayıt`, row.admin && `Yönetici ${row.admin}`,
    row.categories?.map(key => archiveCategories[key as keyof typeof archiveCategories] ?? key).join(', '),
    ...(row.signals ?? []).map(signal => `İnceleme işareti · ${patternLabels[signal.kind] ?? signal.kind} · ${signal.count}`),
    row.reason, row.failure,
  ].filter((value): value is string => typeof value === 'string' && value !== '');
}
