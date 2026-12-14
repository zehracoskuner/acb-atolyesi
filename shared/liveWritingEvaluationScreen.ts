import { formatLiveRemaining } from './liveWriting.js';
import { evaluationAvailable, type EvaluationInput, type EvaluationReview, type createLiveEvaluationSession } from './liveWritingEvaluationClient';

export type EvaluationSession = ReturnType<typeof createLiveEvaluationSession>;
export type EvaluationSnapshot = ReturnType<EvaluationSession['snapshot']>;

export const reviewReminder = 'Yazarı değil, okuduğun metni değerlendir. Dürüst, saygılı ve yapıcı ol.';
export const reviewReportReasons = {
  abuse:'Hakaret', harassment:'Taciz', personal_information:'Kişisel bilgi', irrelevant:'İlgisiz içerik',
};

export function reviewItemLabel(index: number) { return `Metin ${String(index + 1).padStart(2,'0')}`; }

export function reviewItemStatus(row: EvaluationReview, state: EvaluationSnapshot) {
  if (row.invalid) return 'Geçersiz';
  if (row.status === 'completed') return 'Değerlendirme tamamlandı';
  if (row.lateReceipt) return 'Geç geri bildirim gönderildi';
  if (row.status === 'expired') return 'Süresi doldu';
  if (state.conflicts.includes(row.assignment)) return 'Taslak çakışması';
  if (state.pending[row.assignment]?.action === 'complete') return 'Gönderim doğrulanıyor';
  if (state.pending[row.assignment]?.action === 'draft' || row.status === 'draft') return 'Değerlendirme taslağı var';
  return row.status === 'reading' || state.pending[row.assignment]?.action === 'reading' ? 'Okunuyor' : 'Henüz okunmadı';
}

export function reviewDraft(row: EvaluationReview | undefined, state: EvaluationSnapshot, assignment: string) {
  const draft = state.pending[assignment];
  const scores = draft?.scores ?? Object.fromEntries(row?.review?.scores.map(({ criterion, score }) => [criterion, score]) ?? []);
  const stored = draft?.feedbackParts ?? row?.lateFeedbackParts ?? row?.review?.feedbackParts;
  const legacy = draft?.feedback ?? row?.lateFeedback ?? row?.review?.feedback ?? '';
  const feedback = stored ? { liked:stored.liked ?? '', improve:stored.improve ?? '' } : { liked:legacy, improve:'' };
  return { scores, feedback, count:[...feedback.liked].length + [...feedback.improve].length };
}

export function reviewForm(state: EvaluationSnapshot, assignment: string) {
  const sample = state.sample;
  const row = sample?.items.find(item => item.assignment === assignment);
  const draft = reviewDraft(row, state, assignment);
  const late = !!row && row.status === 'expired';
  const pending = state.pending[assignment];
  const conflict = state.conflicts.includes(assignment);
  const editable = !!sample && sample.agreement?.accepted !== false && !row?.invalid &&
    (late ? !row.lateReceipt && pending?.action !== 'late' : sample.status === 'reviewing' && !!row?.text && (state.remaining ?? 1) > 0 &&
      evaluationAvailable(row) && pending?.action !== 'complete') && (!conflict || late);
  const scoring = late ? null : sample?.scoring;
  const limit = Math.min(500, sample?.feedbackLimit ?? 500);
  const enough = !scoring || scoring.criteria.every(({ id }) => {
    const score = draft.scores[id];
    return score !== undefined && Number.isInteger(score) && score >= scoring.minScore && score <= scoring.maxScore;
  });
  const hasComment = !!(draft.feedback.liked.trim() || draft.feedback.improve.trim());
  const ready = editable && enough && draft.count <= limit && (!late || (hasComment && state.lateAllowed));
  const input: EvaluationInput = { ...(scoring && { scores:draft.scores }), feedbackParts:draft.feedback };
  const actionLabel = late ? 'Geç geri bildirimi gönder' : scoring ? 'Değerlendirmeyi gönder' : hasComment ? 'Geri bildirimi gönder' : 'Okumayı tamamla';
  return { draft, late, pending, conflict, editable, scoring, limit, ready, input, actionLabel };
}

export function reviewOverview(state: EvaluationSnapshot) {
  const { sample } = state;
  const rows = sample?.items ?? [];
  const privateCopies = Object.keys(state.pending).filter(assignment => !rows.some(row => row.assignment === assignment));
  const required = sample?.progress?.required ?? rows.filter(row => !row.extra).length;
  const assigned = required + (sample?.progress?.assignedExtra ?? rows.filter(row => row.extra).length);
  const completed = Math.max(rows.filter(row => row.status === 'completed').length,
    (sample?.progress?.completed ?? 0) + (sample?.progress?.completedExtra ?? 0));
  const phase = sample?.status;
  const closed = !!phase && ['results_review','review_complete','results_published','completed'].includes(phase);
  const connection = state.denied ? 'Oturuma erişilemiyor' : state.offline ? 'Çevrimdışı' : sample ? 'Sunucuya bağlı' : 'Oturum doğrulanıyor';
  const rejected = (state.error as { status?:number } | null)?.status === 400;
  const saving = state.storageError ? 'Cihaz kaydı doğrulanamadı. Kendi geri bildirimin ekranda korunuyor.' : state.syncing ? 'Sunucu kaydı doğrulanıyor…'
    : rejected ? 'Yorum sunucuda kabul edilmedi. Bağlantısız düz metin kullandığını kontrol et.'
      : state.persisting ? 'Cihaza kaydediliyor…'
    : Object.values(state.pending).some(item => item.action === 'complete' || item.action === 'late') ? 'Gönderim sunucu onayı bekliyor'
      : Object.values(state.pending).some(item => item.action === 'draft') ? 'Cihazda değerlendirme taslağı var'
        : rows.some(row => row.status === 'draft') ? 'Değerlendirme taslağı sunucuyla eşitlendi' : '';
  const status = phase === 'review_paused' ? 'Ortak değerlendirme süresi duraklatıldı.' : phase === 'cancelled' ? 'Etkinlik iptal edildi.'
    : sample?.resultsPublished ? 'Kişisel sonuçlar açıklandı.' : closed ? 'Değerlendirme sona erdi. Sonuçlar hazırlanıyor.'
      : phase === 'reviewing' && state.remaining === 0 ? 'Ortak süre doldu. Sunucu durumu doğrulanıyor.'
        : phase && phase !== 'reviewing' ? 'Anonim değerlendirme başlangıcı bekleniyor.' : '';
  return { rows, privateCopies, assigned, completed, remaining:Math.max(0, assigned - completed), clock:formatLiveRemaining(state.remaining), connection, saving,
    status, closed, finished:!!sample?.progress?.completedRequired, feedbackCount:Math.max(sample?.progress?.feedbackCount ?? 0,
      rows.filter(row => row.status === 'completed' ? !!row.review?.feedback.trim() : !!row.lateFeedback?.trim()).length) };
}

export function watchEvaluation(session: EvaluationSession, update: (state: EvaluationSnapshot) => void) {
  const read = () => update(session.snapshot());
  const unsubscribe = session.subscribe(read);
  const timer = setInterval(read, 1_000);
  read();
  return () => { unsubscribe(); clearInterval(timer); };
}
