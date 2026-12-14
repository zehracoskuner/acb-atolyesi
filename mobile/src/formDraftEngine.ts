import type { ExerciseTimer } from './exerciseTimer';
import type { ExerciseBrief, ExerciseDuration } from './writingExercises';
import type { EditorPosition } from './editorDocument';

export type FormKind = 'personal' | 'notes' | 'characters' | 'scenes' | 'world';
export interface FormValues {
  title: string; content: string; body: string; name: string; description: string; notes: string;
  role: string; tagline: string; goal: string; act: string; status: string; draftText: string; characters: string[]; volume: string;
}
export const emptyForm: FormValues = { title: '', content: '', body: '', name: '', description: '', notes: '', role: '', tagline: '', goal: '', act: 'giris', status: 'idea', draftText: '', characters: [], volume: '' };
export type FormScope = { kind: FormKind; workId?: string; category?: string };
type ExerciseDetails = {
  timer?: ExerciseTimer; brief?: ExerciseBrief; duration?: ExerciseDuration | 3 | 7;
  completedAt?: number; elapsedMs?: number; richText?: boolean;
};
export type RemoteForm = { recordId: string; version: string; data: FormValues; exercise?: ExerciseDetails; editedAt?: number };
export type ExerciseCharacter = { workId: string; workTitle: string; characterId: string; name: string };
export interface FormDraft extends FormScope {
  localId: string; userId: string; recordId?: string; version: string | null; data: FormValues;
  dirty: boolean; editedAt: number; conflict?: RemoteForm; baseData?: FormValues;
  exerciseTimer?: ExerciseTimer;
  exerciseBrief?: ExerciseBrief;
  exerciseRevision?: number;
  exerciseDuration?: ExerciseDuration | 3 | 7;
  exerciseCharacter?: ExerciseCharacter;
  exerciseCompletedAt?: number;
  exerciseElapsedMs?: number;
  exerciseRichText?: boolean;
  exercisePosition?: EditorPosition;
  exerciseNoteSource?: Pick<FormValues, 'title' | 'content'>;
  exerciseShared?: boolean;
  exerciseWords?: number;
}
export const exerciseCompletion = (draft: FormDraft) => draft.exerciseCompletedAt
  ?? (draft.exerciseTimer?.phase === 'finished' ? draft.editedAt : undefined);
export const formKey = (d: Pick<FormDraft, 'userId' | 'localId'>) => `form-draft:${d.userId}:${d.localId}`;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const same = (a: FormValues, b: FormValues) => JSON.stringify(a) === JSON.stringify(b);
const isExercise = (draft: FormDraft) => draft.kind === 'personal' && !!draft.category?.startsWith('atelier-');
export const exerciseDetails = (draft: FormDraft): ExerciseDetails => ({
  timer: draft.exerciseTimer, brief: draft.exerciseBrief, duration: draft.exerciseDuration,
  completedAt: exerciseCompletion(draft), elapsedMs: draft.exerciseElapsedMs, richText: draft.exerciseRichText ?? false,
});
const sameExercise = (left: ExerciseDetails, right: ExerciseDetails) => {
  const keys = ['timer', 'brief', 'duration', 'completedAt', 'elapsedMs', 'richText'] as const;
  return keys.every(key => {
    const a = left[key], b = right[key];
    return JSON.stringify(a, a && typeof a === 'object' ? Object.keys(a).sort() : undefined)
      === JSON.stringify(b, b && typeof b === 'object' ? Object.keys(b).sort() : undefined);
  });
};
export function remoteExercise(remote: RemoteForm, draft?: FormDraft): Partial<FormDraft> {
  const details = remote.exercise;
  if (!details) {
    // Old records have no timer or history fields. A local legacy copy is authoritative for those fields.
    const rich = /<(?:p|div|br|h[1-3]|ul|ol|li|blockquote|span|strong|b|i|em|u|s|strike|del)(?:\s|\/?>)/i.test(remote.data.content);
    return { exerciseRichText: draft?.data.content === remote.data.content ? draft.exerciseRichText : rich, exerciseShared: false };
  }
  return { exerciseTimer: details.timer, exerciseBrief: details.brief, exerciseDuration: details.duration,
    exerciseCompletedAt: details.completedAt, exerciseElapsedMs: details.elapsedMs, exerciseRichText: details.richText,
    exerciseShared: true };
}
export const normalizeForm = (data: Partial<FormValues>): FormValues => Object.fromEntries(
  Object.entries(emptyForm).map(([key, fallback]) => [key, data[key as keyof FormValues] ?? fallback]),
) as unknown as FormValues;
export const formComplete = (d: FormDraft) => !!(['characters', 'world'].includes(d.kind) ? d.data.name : d.data.title).trim();

export class FormDraftEngine {
  diskError: unknown = null;
  error: unknown = null;
  pendingWrites = 0;
  private disk: Promise<void> = Promise.resolve();
  private flight: Promise<void> | null = null;
  private disposed = false;
  private sequence = 0;
  constructor(public draft: FormDraft, private write: (key: string, value: FormDraft) => Promise<void>,
    private send: (draft: FormDraft) => Promise<RemoteForm>, private changed: () => void = () => {}) {}
  get busy() { return !!this.flight; }
  get status() {
    return this.diskError ? 'Cihaz kaydı başarısız · ekranı kapatma' : this.pendingWrites ? 'Kaydediliyor…'
      : this.draft.conflict ? 'Sürüm çakışması · iki metin de korunuyor' : this.busy ? 'Senkronize ediliyor…'
      : this.draft.dirty ? this.error ? 'Senkronizasyon bekleniyor' : 'Cihazda kayıtlı' : 'Kaydedildi';
  }
  private commit(draft: FormDraft) {
    if (this.disposed) return Promise.reject(new Error('Bu cihaz taslağı silindi. Kaydı yeniden aç.'));
    this.draft = clone(draft); const snapshot = clone(draft); const sequence = ++this.sequence;
    this.pendingWrites++; this.changed();
    const task = this.disk.catch(() => {}).then(() => this.write(formKey(draft), snapshot));
    this.disk = task.then(() => { if (sequence === this.sequence) this.diskError = null; }, error => { this.diskError = error; throw error; })
      .finally(() => { this.pendingWrites--; this.changed(); });
    return this.disk;
  }
  edit(patch: Partial<FormValues>) { return this.commit({ ...this.draft, data: normalizeForm({ ...this.draft.data, ...patch }), dirty: true, editedAt: Date.now() }); }
  editExercise(title: string, content: string, richText = this.draft.exerciseRichText, exerciseBrief = this.draft.exerciseBrief) {
    const { data, exerciseRevision = 0 } = this.draft;
    return this.commit({ ...this.draft, data: { ...data, title, content }, dirty: true, editedAt: Date.now(), exerciseRichText: richText, exerciseBrief,
      exerciseRevision: exerciseRevision + Number(data.content !== content), exerciseCompletedAt: exerciseCompletion(this.draft) });
  }
  setExerciseTimer(exerciseTimer: ExerciseTimer, exerciseDuration = this.draft.exerciseDuration, exerciseElapsedMs?: number, exerciseBrief = this.draft.exerciseBrief) {
    const editedAt = Date.now();
    const exerciseCompletedAt = exerciseCompletion(this.draft) ?? (exerciseTimer.phase === 'finished' ? editedAt : undefined);
    const data = this.draft.data.title || !exerciseBrief ? this.draft.data : { ...this.draft.data, title: exerciseBrief.title };
    return this.commit({ ...this.draft, data, exerciseTimer, exerciseDuration, exerciseCompletedAt, exerciseElapsedMs, exerciseBrief, dirty: true, editedAt });
  }
  rememberExercisePosition(exercisePosition: EditorPosition) {
    if (JSON.stringify(exercisePosition) === JSON.stringify(this.draft.exercisePosition)) return this.disk;
    return this.commit({ ...this.draft, exercisePosition });
  }
  setExerciseDuration(exerciseDuration: ExerciseDuration, exerciseBrief = this.draft.exerciseBrief) {
    const data = this.draft.data.title || !exerciseBrief ? this.draft.data : { ...this.draft.data, title: exerciseBrief.title };
    return this.commit({ ...this.draft, data, exerciseDuration, exerciseBrief, exerciseTimer: undefined, exerciseElapsedMs: undefined, dirty: true,
      exerciseCompletedAt: exerciseCompletion(this.draft), editedAt: Date.now() });
  }
  setExerciseCharacter(exerciseCharacter?: ExerciseCharacter) {
    return this.commit({ ...this.draft, exerciseCharacter, exerciseCompletedAt: exerciseCompletion(this.draft), editedAt: Date.now() });
  }
  editExerciseNote(exerciseNoteSource: Pick<FormValues, 'title' | 'content'>) {
    return this.commit({ ...this.draft, exerciseNoteSource, data: { ...this.draft.data, ...exerciseNoteSource }, dirty: true, editedAt: Date.now() });
  }
  persist() { return this.disk; }
  keep() { return this.commit(this.draft); }
  publishExerciseDetails() { return this.commit({ ...this.draft, dirty: true }); }
  async settle() { if (this.flight) await this.flight.catch(() => {}); }
  async refresh(remote: RemoteForm) {
    remote = { ...remote, data: normalizeForm(remote.data) };
    const exercise = isExercise(this.draft);
    const sameDetails = !exercise || (remote.exercise && sameExercise(exerciseDetails(this.draft), remote.exercise));
    if (this.draft.dirty && (!same(this.draft.data, remote.data) || !sameDetails)) {
      if (this.draft.version !== remote.version) await this.commit({ ...this.draft, conflict: remote });
      return;
    }
    const { recordId, version, data, editedAt } = remote;
    await this.commit({ ...this.draft, ...(exercise ? remoteExercise(remote, this.draft) : {}), recordId, version, data,
      editedAt: editedAt ?? this.draft.editedAt, baseData: data, dirty: false, conflict: undefined });
  }
  sync(): Promise<void> {
    if (this.flight) return this.flight.then(() => this.sync());
    const task = async () => {
      await this.disk;
      if (this.disposed || !this.draft.dirty || this.draft.conflict || !formComplete(this.draft)) return;
      const sent = clone(this.draft); this.error = null;
      try {
        const saved = await this.send(sent); const current = this.draft;
        const exercise = isExercise(current);
        const unchanged = same(current.data, sent.data) && (!exercise || sameExercise(exerciseDetails(current), exerciseDetails(sent)));
        if (!this.disposed) await this.commit({ ...current, recordId: saved.recordId, version: saved.version,
          ...(exercise && unchanged ? remoteExercise(saved, current) : {}),
          data: unchanged ? saved.data : current.data, baseData: saved.data, dirty: !unchanged, conflict: undefined });
      } catch (error) {
        const failure = error as { status?: number; body?: { current?: RemoteForm } };
        if (failure.status === 409 && failure.body?.current) await this.refresh(failure.body.current);
        else { this.error = error; throw error; }
      }
    };
    this.flight = task().finally(() => { this.flight = null; this.changed(); }); this.changed();
    return this.flight;
  }
  async resolve(choice: 'local' | 'remote') {
    const remote = this.draft.conflict;
    if (!remote) return;
    await this.write(`${formKey(this.draft)}:backup:${Date.now()}`, clone(this.draft));
    await this.commit({ ...this.draft, recordId: remote.recordId, version: remote.version,
      ...(choice === 'remote' && isExercise(this.draft) ? remoteExercise(remote, this.draft) : {}),
      data: choice === 'remote' ? remote.data : this.draft.data, baseData: remote.data, dirty: choice !== 'remote', conflict: undefined });
    this.error = null;
  }
  async dispose() { this.disposed = true; await this.settle(); await this.disk.catch(() => {}); }
}
