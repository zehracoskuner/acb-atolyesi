export const JOURNAL_LIMIT = 800;
export interface JournalDraft { content: string; visibility: 'public' | 'followers' | 'private'; relatedWork: string; clientRequestId?: string }
export const emptyJournalDraft: JournalDraft = { content: '', visibility: 'public', relatedWork: '' };
export const journalDraftKey = (userId: string, id?: string) => `acb.log-draft:${userId}${id ? `:edit:${id}` : ''}`;
export const journalRequestId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
export function editJournalDraft(draft: JournalDraft, changes: Partial<Omit<JournalDraft, 'clientRequestId'>>): JournalDraft {
  const next = { ...draft, ...changes };
  if (next.content !== draft.content || next.visibility !== draft.visibility || next.relatedWork !== draft.relatedWork) delete next.clientRequestId;
  return next;
}
export function parseJournalDraft(raw: string): JournalDraft {
  const value = JSON.parse(raw);
  if (!value || typeof value.content !== 'string' || !['public', 'followers', 'private'].includes(value.visibility) || typeof value.relatedWork !== 'string' ||
      (value.clientRequestId !== undefined && (typeof value.clientRequestId !== 'string' || !/^[a-z\d_-]{1,128}$/i.test(value.clientRequestId))))
    throw new Error('Cihazdaki taslak okunamadı. Kayıt değiştirilmedi.');
  return value;
}
