import NetInfo from '@react-native-community/netinfo';
import { api, activeAccountId, ApiError } from './api';
import { emptyForm, exerciseCompletion, exerciseDetails, formComplete, formKey, FormDraftEngine, normalizeForm, remoteExercise, type FormDraft, type FormScope, type RemoteForm } from './formDraftEngine';
import { noteHtmlFromText, noteText } from './sharedNote';
import { exerciseScope } from './writingExercises';
import { listPrivateKeys, readPrivate, removePrivate, writePrivate } from './privateVault';

const engines = new Map<string, FormDraftEngine>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());
export function subscribeForms(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const matching = (d: FormDraft, userId: string, scope: FormScope) => d.userId === userId && d.kind === scope.kind && d.workId === scope.workId && d.category === scope.category;
const write = (key: string, draft: FormDraft) => writePrivate(draft.userId, key, JSON.stringify(draft));
const isExercise = (scope: FormScope) => scope.kind === 'personal' && !!scope.category?.startsWith('atelier-');
function engineFor(draft: FormDraft) {
  const key = formKey(draft);
  if (!engines.has(key)) engines.set(key, new FormDraftEngine(draft, write, async sent => {
    if (activeAccountId() !== sent.userId) throw new Error('Bu taslağın hesabıyla yeniden giriş yap.');
    const kind = isExercise(sent) ? 'exercise' : sent.kind;
    if (sent.recordId && !sent.version) {
      // A migrated shared form has no trustworthy server baseline. Compare it
      // explicitly before sending any replacement text.
      const query = new URLSearchParams({ ...(sent.workId ? { workId: sent.workId } : {}), ...(sent.category ? { category: sent.category } : {}) });
      const { saved } = await api<{ saved: RemoteForm }>(`/mobile/tools/${kind}/${sent.recordId}?${query}`);
      throw new ApiError(409, 'Eski cihaz taslağını sunucudaki kayıtla karşılaştır.', { current: { ...saved, data: normalizeForm(saved.data) } });
    }
    const partial = sent.kind === 'scenes' && !!sent.recordId && !!sent.baseData;
    const data = partial ? Object.fromEntries(Object.entries(sent.data).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(sent.baseData![key as keyof typeof sent.data]))) : sent.data;
    const { saved } = await api<{ saved: RemoteForm }>(`/mobile/tools/${kind}`, 'POST', {
      recordId: sent.recordId, draftId: sent.localId, expectedVersion: sent.version,
      workId: sent.workId, category: sent.category, data, partial,
      ...(kind === 'exercise' ? { exercise: exerciseDetails(sent), ownerId: sent.userId } : {}),
    });
    if (typeof saved?.recordId !== 'string' || !saved.recordId || typeof saved.version !== 'string' || !saved.version ||
      (sent.recordId && saved.recordId !== sent.recordId) || !saved.data || typeof saved.data !== 'object') {
      throw new Error('Taslağın sunucu kaydı doğrulanamadı.');
    }
    return { ...saved, data: normalizeForm(saved.data) };
  }, changed));
  return engines.get(key)!;
}
export async function pendingWritingForms(userId: string) {
  const writing = (draft: FormDraft) => draft.kind === 'personal' || draft.kind === 'notes';
  await loadFormDrafts(userId, writing);
  for (const engine of engines.values()) {
    const draft = engine.draft;
    if (draft.userId === userId && isExercise(draft) && draft.recordId && draft.version && !draft.exerciseShared
      && !draft.dirty && !draft.conflict && draft.data.content && (draft.exerciseBrief || draft.exerciseTimer || draft.exerciseDuration !== undefined)) {
      await engine.publishExerciseDetails();
    }
  }
  return [...engines.values()].filter(({ draft }) =>
    draft.userId === userId && writing(draft) && draft.dirty && !draft.conflict && formComplete(draft));
}
let counter = 0;
export function newFormDraft(userId: string, scope: FormScope, localId = `${Date.now().toString(36)}-${(++counter).toString(36)}-${Math.random().toString(36).slice(2)}`) {
  const draft: FormDraft = { ...scope, userId, localId,
    data: { ...emptyForm, characters: [] }, version: null, dirty: true, editedAt: Date.now() };
  return engineFor(draft);
}
export function memoryFormDrafts(userId: string, scope: FormScope) {
  if (activeAccountId() !== userId) return [];
  return [...engines.values()].map(engine => engine.draft).filter(draft => matching(draft, userId, scope)).sort((a, b) => b.editedAt - a.editedAt);
}
async function loadFormDrafts(userId: string, include: (draft: FormDraft) => boolean) {
  const keys = (await listPrivateKeys(userId, `form-draft:${userId}:`)).filter(key => !key.includes(':backup:'));
  for (const raw of await Promise.all(keys.map(key => readPrivate(userId, key)))) if (raw) {
    const draft: FormDraft = JSON.parse(raw);
    if (draft.userId === userId && include(draft)) engineFor(draft);
  }
}
export async function listFormDrafts(userId: string, scope: FormScope): Promise<FormDraft[]> {
  await loadFormDrafts(userId, draft => matching(draft, userId, scope));
  return memoryFormDrafts(userId, scope);
}
export async function restoreFormDraft(userId: string, scope: FormScope, localId: string) {
  const draft = (await listFormDrafts(userId, scope)).find(item => item.localId === localId);
  if (!draft) throw new Error('Cihaz taslağı bulunamadı.');
  return engineFor(draft);
}
const remotePrefix = 'remote-exercise-';
const remoteArchives = new Map<string, FormDraft[]>();
type ExerciseArchiveRow = { recordId: string; category: string; title: string; editedAt: number; words: number; completedAt?: number; elapsedMs?: number };
async function listSharedExercises(userId: string) {
  const network = await NetInfo.fetch();
  if (network.isConnected === false || network.isInternetReachable === false) return remoteArchives.get(userId) ?? [];
  const records: FormDraft[] = [];
  let before: string | null = null;
  try {
    do {
      const query = new URLSearchParams({ ownerId: userId, ...(before ? { before } : {}) });
      const page: { items: ExerciseArchiveRow[]; nextBefore: string | null } = await api(`/mobile/tools/exercise?${query}`, 'GET', undefined, 10000);
      if (activeAccountId() !== userId) return [];
      for (const row of page.items) records.push({ ...exerciseScope(row.category.slice('atelier-'.length)), userId,
        recordId: row.recordId, localId: remotePrefix + row.recordId, version: null, dirty: false, editedAt: row.editedAt,
        data: normalizeForm({ title: row.title }), exerciseCompletedAt: row.completedAt, exerciseElapsedMs: row.elapsedMs, exerciseWords: row.words });
      before = page.nextBefore;
    } while (before);
    remoteArchives.set(userId, records);
    return records;
  } catch { return remoteArchives.get(userId) ?? []; }
}

export async function listExerciseDrafts(userId: string, { localOnly = false } = {}) {
  if (activeAccountId() !== userId) return [];
  const isExercise = (draft: FormDraft) => draft.userId === userId && draft.kind === 'personal'
    && !draft.workId && !!draft.category?.startsWith('atelier-');
  await loadFormDrafts(userId, isExercise);
  const remote = localOnly ? [] : await listSharedExercises(userId);
  if (activeAccountId() !== userId) return [];
  const local = [...engines.values()].map(engine => engine.draft).filter(draft => isExercise(draft)
    && ((draft.exerciseRichText ? noteText(draft.data.content) : draft.data.content).trim() || draft.exerciseTimer || draft.exerciseDuration !== undefined || draft.exerciseCharacter));
  const localByRecord = new Map(local.filter(draft => draft.recordId).map(draft => [draft.recordId, draft]));
  const updated = remote.filter(row => {
    const copy = localByRecord.get(row.recordId);
    return !copy || (!copy.dirty && !copy.conflict && copy.exerciseShared && row.editedAt > copy.editedAt);
  });
  const superseded = new Set(updated.map(row => row.recordId));
  return [...local.filter(draft => !superseded.has(draft.recordId)), ...updated].sort((a, b) => b.editedAt - a.editedAt);
}
export async function openExerciseDraft(userId: string, exerciseId: string, localId?: string) {
  const scope = exerciseScope(exerciseId);
  const drafts = await listFormDrafts(userId, scope);
  const known = localId ? undefined : (remoteArchives.get(userId) ?? await listSharedExercises(userId))
    .filter(row => row.category === scope.category && !drafts.some(draft => draft.recordId === row.recordId));
  const candidates = [...drafts, ...(known ?? [])].sort((a, b) => b.editedAt - a.editedAt);
  const remoteId = localId?.startsWith(remotePrefix) ? localId.slice(remotePrefix.length) : undefined;
  const saved = localId ? drafts.find(draft => draft.localId === localId || (remoteId && draft.recordId === remoteId))
    : candidates.find(draft => exerciseCompletion(draft) === undefined) ?? candidates[0];
  const recordId = saved?.recordId ?? remoteId;
  const existing = saved && saved.exerciseWords === undefined ? engineFor(saved) : undefined;
  if (recordId) {
    const network = await NetInfo.fetch();
    if (network.isConnected === false || network.isInternetReachable === false) {
      if (existing) return existing;
      throw new Error('Bu çalışmayı ilk kez açmak için bağlantı gerekli.');
    }
    await existing?.settle();
    try {
      const query = new URLSearchParams({ category: scope.category, ownerId: userId });
      const { saved: response } = await api<{ saved: RemoteForm }>(`/mobile/tools/exercise/${recordId}?${query}`);
      if (activeAccountId() !== userId) throw new Error('Oturum değişti.');
      const remote = { ...response, data: normalizeForm(response.data) };
      const engine = existing || engineFor({ ...scope, userId, localId: remotePrefix + recordId,
        recordId, version: remote.version, data: remote.data, dirty: false, editedAt: remote.editedAt ?? Date.now(),
        ...remoteExercise(remote) });
      await engine.refresh(remote);
      return engine;
    } catch (error) {
      if (existing && error instanceof ApiError && [0, 404, 429, 500, 502, 503, 504].includes(error.status)) return existing;
      throw error;
    }
  }
  if (localId && !saved) throw new Error('Egzersizin cihaz kopyası bulunamadı.');
  return existing ?? null;
}
export async function copyExerciseToNote(exercise: FormDraft, prompt = '', copyId?: string) {
  const { userId, exerciseRevision = 0, data: { title } } = exercise;
  const scope = { kind: 'personal' } as const;
  const localId = `atelier-note-${exercise.localId}${copyId ? `-copy-${copyId}` : ''}`;
  const drafts = await listFormDrafts(userId, scope);
  // Earlier versions created a separate note ID for each text revision.
  const saved = drafts.find(note => note.localId === localId) ?? (!copyId ? (drafts.find(note => note.localId === `${localId}-${exerciseRevision}`)
    ?? drafts.find(note => note.localId.startsWith(`${localId}-`) && /^\d+$/.test(note.localId.slice(localId.length + 1)))) : undefined);
  const note = saved ? engineFor(saved) : newFormDraft(userId, scope, localId);
  const source = { title, content: (prompt ? italicExercisePrompt(prompt) : '') + exerciseHtml(exercise) };
  const previous = note.draft.exerciseNoteSource;
  // Update a previously transferred copy only while its note text is untouched.
  // The regular version check still protects edits made on another device.
  if (!saved || (previous && !note.draft.conflict && note.draft.data.title === previous.title
    && note.draft.data.content === previous.content && (title !== previous.title || source.content !== previous.content))) {
    await note.editExerciseNote(source);
  } else {
    await note.persist().catch(() => note.keep());
  }
  return note;
}
export const italicExercisePrompt = (prompt: string) => `<p><em>${noteHtmlFromText(prompt).slice(3, -4)}</em></p>`;
export const exerciseHtml = (draft: FormDraft) => draft.exerciseRichText ? draft.data.content : noteHtmlFromText(draft.data.content);
export async function openFormDraft(userId: string, scope: FormScope, recordId: string) {
  const local = (await listFormDrafts(userId, scope)).find(draft => draft.recordId === recordId);
  const existing = local && engineFor(local);
  const network = await NetInfo.fetch();
  if (existing && (network.isConnected === false || network.isInternetReachable === false)) return existing;
  await existing?.settle();
  try {
    const query = new URLSearchParams({ ...(scope.workId ? { workId: scope.workId } : {}), ...(scope.category ? { category: scope.category } : {}) });
    const { saved } = await api<{ saved: RemoteForm }>(`/mobile/tools/${scope.kind}/${recordId}?${query}`);
    const remote = { ...saved, data: normalizeForm(saved.data) };
    const localId = `record-${scope.kind}-${scope.workId || 'self'}-${scope.category || 'all'}-${recordId}`;
    const engine = existing || engineFor({ ...scope, userId, localId, ...remote, dirty: false, editedAt: Date.now() });
    await engine.refresh(remote); return engine;
  } catch (error) {
    if (existing && error instanceof ApiError && [0, 429, 500, 502, 503, 504].includes(error.status)) return existing;
    throw error;
  }
}
export async function migrateLegacyForms(userId: string, scope: FormScope) {
  if (!scope.workId) return;
  const prefix = `tool-form:${userId}:${scope.workId}:${scope.kind}:`;
  const keys = (await listPrivateKeys(userId, prefix)).filter(key => scope.kind !== 'world' || key.endsWith(`:${scope.category}`));
  for (const key of keys) {
    const raw = await readPrivate(userId, key);
    if (!raw) continue;
    const legacy = JSON.parse(raw); const localId = `legacy-${scope.kind}-${scope.workId}-${key.slice(prefix.length)}`;
    if (scope.kind === 'notes' && legacy.body) legacy.body = `<p>${String(legacy.body).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r\n?/g, '\n').replaceAll('\n', '<br>')}</p>`;
    const draft: FormDraft = { ...scope, userId, localId, recordId: legacy._id, version: null, data: normalizeForm(legacy), dirty: true, editedAt: Date.now() };
    if (!await readPrivate(userId, formKey(draft))) await write(formKey(draft), draft);
    if (await readPrivate(userId, formKey(draft))) await removePrivate(userId, [key]);
  }
}
export async function clearFormDrafts(userId: string) {
  await disposeFormEngines(userId);
  await removePrivate(userId, await listPrivateKeys(userId, `form-draft:${userId}:`));
}
export async function disposeFormEngines(userId: string) {
  remoteArchives.delete(userId);
  const owned = [...engines.entries()].filter(([, engine]) => engine.draft.userId === userId);
  await Promise.all(owned.map(([, engine]) => engine.dispose()));
  owned.forEach(([key]) => engines.delete(key)); changed();
}
export async function discardFormRecord(userId: string, scope: FormScope, recordId: string) {
  const drafts = (await listFormDrafts(userId, scope)).filter(draft => draft.recordId === recordId || draft.conflict?.recordId === recordId);
  const prefixes = drafts.map(formKey);
  await Promise.all(prefixes.map(key => engines.get(key)!.dispose()));
  const keys = (await listPrivateKeys(userId, `form-draft:${userId}:`)).filter(key => prefixes.some(prefix => key === prefix || key.startsWith(`${prefix}:backup:`)));
  await removePrivate(userId, keys); prefixes.forEach(key => engines.delete(key)); changed();
}
