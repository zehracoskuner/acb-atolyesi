import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ disk: new Map<string, string>(), online: false }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => state.disk.get(key) ?? null,
  setItem: async (key: string, value: string) => { state.disk.set(key, value); },
  removeItem: async (key: string) => { state.disk.delete(key); },
  getAllKeys: async () => [...state.disk.keys()],
  multiGet: async (keys: string[]) => keys.map(key => [key, state.disk.get(key) ?? null]),
  multiRemove: async (keys: string[]) => { keys.forEach(key => state.disk.delete(key)); },
} }));
vi.mock('@react-native-community/netinfo', () => ({ default: { fetch: async () => ({ isConnected: state.online }) } }));
const selectAccount = async (account = 'author') => (await import('../src/api')).setAccountId(account);
beforeEach(async () => { vi.resetModules(); state.disk.clear(); state.online = false; vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://acb.example.test/api'); await selectAccount(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
describe('form identity and device recovery', () => {
  it('recovers completed legacy exercises and separate current attempts without sharing them between accounts', async () => {
    const { emptyForm, exerciseCompletion, formKey } = await import('../src/formDraftEngine');
    const { exerciseScope } = await import('../src/writingExercises');
    const forms = await import('../src/formDrafts');
    const scope = exerciseScope('room');
    const legacy = { ...scope, localId: 'old', userId: 'author', editedAt: 100, dirty: true, version: null,
      data: { ...emptyForm, title: 'Üç ayrıntıyla bir oda', content: 'Önceden tamamlanan metin.' }, exerciseTimer: { phase: 'finished' } };
    state.disk.set(formKey(legacy), JSON.stringify(legacy));
    const old = await forms.openExerciseDraft('author', 'room');
    expect(old?.draft.data.content).toBe(legacy.data.content);
    await old?.setExerciseTimer({ phase: 'running', endsAt: 200 });
    expect(old && exerciseCompletion(old.draft)).toBe(100);

    const current = forms.newFormDraft('author', scope);
    const character = { characterId: 'ada', name: 'Ada', workId: 'novel', workTitle: 'Yağmur' };
    await current.setExerciseDuration('free');
    await current.setExerciseCharacter(character);
    await current.editExercise('Üç ayrıntıyla bir oda', 'Yeni çalışma yarıda kaldı.');
    await forms.newFormDraft('author', { kind: 'personal' }).edit({ title: 'Not', content: 'Ayrı not.' });
    vi.resetModules();
    await selectAccount();
    const restarted = await import('../src/formDrafts');
    expect(await restarted.listExerciseDrafts('author')).toHaveLength(2);
    expect(await restarted.listExerciseDrafts('other')).toEqual([]);
    const resumed = await restarted.openExerciseDraft('author', 'room');
    expect(resumed?.draft).toMatchObject({ localId: current.draft.localId, exerciseDuration: 'free', exerciseCharacter: character,
      data: { content: 'Yeni çalışma yarıda kaldı.' } });
    expect((await restarted.openExerciseDraft('author', 'room', 'old'))?.draft.exerciseCompletedAt).toBe(100);
    await expect(restarted.openExerciseDraft('author', 'dialogue', 'old')).rejects.toThrow('bulunamadı');
  });

  it('lists a web attempt, hydrates it on demand, and syncs completion without another text edit', async () => {
    const forms = await import('../src/formDrafts');
    const { exerciseCompletion } = await import('../src/formDraftEngine');
    state.online = true;
    const recordId = 'a'.repeat(24);
    const version = 'b'.repeat(64);
    const category = 'atelier-room';
    const body = { title: 'Üç ayrıntıyla bir oda', content: '<p>Web’de başlayan çalışma.</p>' };
    const brief = { title: body.title, prompt: 'Bir odayı anlat.', constraints: 'Üç ayrıntı kullan.' };
    const details = { duration: 5, brief, richText: true, timer: { phase: 'paused', remainingMs: 180000 } };
    const saved = { recordId, version, category, data: body, exercise: details, editedAt: Date.now() };
    const requested: string[] = [];
    const fetchFixture = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      requested.push(path);
      if (init?.method === 'POST') {
        const request = JSON.parse(String(init.body));
        expect(request.expectedVersion).toBe(version);
        expect(request.ownerId).toBe('author');
        expect(request.exercise).toMatchObject({ timer: { phase: 'finished' }, elapsedMs: 120000, brief });
        return Response.json({ saved: { ...saved, version: 'c'.repeat(64), exercise: request.exercise } });
      }
      if (path.endsWith(recordId)) return Response.json({ saved });
      return Response.json({ items: [{ recordId, category, title: body.title, editedAt: saved.editedAt, words: 3 }], nextBefore: null });
    });
    const rows = await forms.listExerciseDrafts('author');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ exerciseWords: 3, recordId });
    expect(requested).toEqual(['/api/mobile/tools/exercise']);
    const engine = await forms.openExerciseDraft('author', 'room', rows[0]!.localId);
    expect(engine?.draft.data.content).toBe(body.content);
    expect(engine?.draft.exerciseTimer).toEqual(details.timer);
    expect(engine?.draft.exerciseBrief).toEqual(brief);
    await engine?.setExerciseTimer({ phase: 'finished' }, 5, 120000);
    await engine?.sync();
    expect(engine?.draft.dirty).toBe(false);
    expect(engine && exerciseCompletion(engine.draft)).toBeDefined();
    expect(fetchFixture).toHaveBeenCalledTimes(3);
  });

  it('keeps the current catalogue brief with an offline attempt across restarts and transfers', async () => {
    const { exerciseById, exerciseScope, exerciseSessionBrief } = await import('../src/writingExercises');
    const { newFormDraft } = await import('../src/formDrafts');
    const exercise = exerciseById('last-ferry')!;
    const brief = exerciseSessionBrief(exercise);
    const engine = newFormDraft('author', exerciseScope(exercise.id));
    const timer = { phase: 'paused', remainingMs: 180_000 } as const;
    await engine.setExerciseTimer(timer, 5, 120_000, brief);
    await engine.editExercise(brief.title, '<p><strong>Özgün</strong> taslak.</p>', true, brief);
    vi.resetModules();
    await selectAccount();
    const { openExerciseDraft, copyExerciseToNote } = await import('../src/formDrafts');
    const restored = (await openExerciseDraft('author', exercise.id, engine.draft.localId))!.draft;
    expect(restored).toMatchObject({ exerciseBrief: brief, exerciseTimer: timer, exerciseElapsedMs: 120_000 });
    expect(exerciseSessionBrief(exercise, restored)).toEqual(brief);
    expect((await copyExerciseToNote(restored, brief.prompt)).draft.data.content).toContain(brief.prompt);
  });

  it('persists separate recommendations across restarts, concurrent requests and account switches offline', async () => {
    const { exerciseById } = await import('../src/writingExercises');
    const pool = ['room', 'key-negotiation', 'last-ferry'].map(id => exerciseById(id)!);
    const { rememberExerciseEncounter, nextRecommendedExercise } = await import('../src/exerciseRecommendations');
    state.online = true;
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network route'));
    await rememberExerciseEncounter('author', pool[0]!);
    const picks = await Promise.all([nextRecommendedExercise('author', pool), nextRecommendedExercise('author', pool)]);
    expect(new Set(picks.map(pick => pick?.id))).toEqual(new Set(['key-negotiation', 'last-ferry']));
    vi.resetModules();
    await selectAccount('other');
    const restarted = await import('../src/exerciseRecommendations');
    expect(await restarted.nextRecommendedExercise('author', pool)).toBeUndefined();
    const { readPrivate } = await import('../src/privateVault');
    expect(await readPrivate('other', 'exercise-recommendations:other')).toBeNull();
    await expect(readPrivate('other', 'exercise-recommendations:author')).rejects.toThrow();
    await selectAccount();
    const saved = JSON.parse((await readPrivate('author', 'exercise-recommendations:author'))!);
    expect(saved.seen).toHaveLength(3);
    expect(saved.suggested).toHaveLength(2);
    expect(await restarted.nextRecommendedExercise('author', pool)).toBeDefined();
    state.online = false;
    expect(await (await import('../src/formDrafts')).listExerciseDrafts('author')).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('prioritizes unfamiliar exercises, varies skills and exhausts the eligible pool before cycling', async () => {
    const { exerciseById, writingExercises } = await import('../src/writingExercises');
    const { emptyRecommendations, recordExerciseEncounter, recommendExercise } = await import('../src/exerciseRecommendations');
    const seen = recordExerciseEncounter(emptyRecommendations, exerciseById('room')!);
    const pool = ['room', 'empty-factory', 'last-ferry'].map(id => exerciseById(id)!);
    const varied = recommendExercise(seen, pool, undefined, 'room', () => 0)!;
    expect(varied.exercise.id).toBe('last-ferry');
    const scoped = recommendExercise(varied.history, pool, 'description', 'room', () => 0)!;
    expect(scoped.exercise.id).toBe('empty-factory');
    expect(recommendExercise(seen, pool.slice(0, 1), 'description', 'room')?.exercise.id).toBe('room');
    expect(recommendExercise(seen, pool, 'style')).toBeUndefined();
    expect(recommendExercise(seen, [])).toBeUndefined();
    let state = emptyRecommendations;
    let previous: string | undefined;
    for (let cycle = 0; cycle < 2; cycle++) {
      const round = new Set<string>();
      for (let index = 0; index < writingExercises.length; index++) {
        const next = recommendExercise(state, writingExercises, undefined, previous, () => 0)!;
        expect(next.exercise.id).not.toBe(previous);
        expect(round.has(next.exercise.id)).toBe(false);
        round.add(next.exercise.id);
        state = next.history;
        previous = next.exercise.id;
      }
      expect(round.size).toBe(writingExercises.length);
    }
  });

  it('reuses one note draft per exercise across simultaneous transfers, edits and restarts', async () => {
    const forms = await import('../src/formDrafts');
    const source = forms.newFormDraft('author', { kind: 'personal', category: 'atelier-room' });
    await source.editExercise('Oda', 'Birinci satır.\n<İkinci> & son.');
    const [one, two] = await Promise.all([forms.copyExerciseToNote(source.draft), forms.copyExerciseToNote(source.draft)]);
    expect(one).toBe(two);
    expect(one.draft.data.content).toBe('<p>Birinci satır.<br>&lt;İkinci&gt; &amp; son.</p>');

    await source.editExercise('Oda', 'Bir sonraki yazım.');
    vi.resetModules();
    await selectAccount();
    const restarted = await import('../src/formDrafts');
    const exercise = await restarted.openExerciseDraft('author', 'room');
    const transferred = await restarted.copyExerciseToNote(exercise!.draft);
    expect(transferred.draft.localId).toBe(one.draft.localId);
    expect(transferred.draft.data.content).toBe('<p>Bir sonraki yazım.</p>');
    await transferred.edit({ content: '<p>Not Defteri’nde düzenlendi.</p>' });
    await exercise!.editExercise('Oda', 'Bir değişiklik daha.');
    expect(await restarted.copyExerciseToNote(exercise!.draft)).toBe(transferred);
    expect(transferred.draft.data.content).toBe('<p>Not Defteri’nde düzenlendi.</p>');
    expect(await restarted.listFormDrafts('author', { kind: 'personal' })).toHaveLength(1);
  });

  it('finds a legacy revision-based note without duplicating or rewriting it', async () => {
    const forms = await import('../src/formDrafts');
    const source = forms.newFormDraft('author', { kind: 'personal', category: 'atelier-bag' });
    await source.editExercise('Çanta', 'İlk sürüm.');
    const legacyId = `atelier-note-${source.draft.localId}-${source.draft.exerciseRevision}`;
    const legacy = forms.newFormDraft('author', { kind: 'personal' }, legacyId);
    await legacy.edit({ title: 'Çanta notu', content: '<p>Önceden düzenlenmiş kopya.</p>' });
    await source.editExercise('Çanta', 'Yeni sürüm.');
    expect((await forms.copyExerciseToNote(source.draft)).draft).toMatchObject({ localId: legacyId,
      data: { title: 'Çanta notu', content: '<p>Önceden düzenlenmiş kopya.</p>' } });
    expect(await forms.listFormDrafts('author', { kind: 'personal' })).toHaveLength(1);
  });

  it('keeps the editable exercise introduction and rich text, with a separate receipt for deliberate copies', async () => {
    const forms = await import('../src/formDrafts');
    const source = forms.newFormDraft('author', { kind: 'personal', category: 'atelier-room' });
    const html = '<p>' + '<strong>Uzun bir bölüm.</strong> '.repeat(800) + '</p>';
    await source.editExercise('Egzersiz başlığı', html, true);
    const note = await forms.copyExerciseToNote(source.draft, 'Metne <ilk> satırdan başla.');
    expect(note.draft.data).toMatchObject({ title: 'Egzersiz başlığı', content: '<p><em>Metne &lt;ilk&gt; satırdan başla.</em></p>' + html });
    await note.edit({ title: 'Kendi başlığım', content: html });
    const copy = await forms.copyExerciseToNote(source.draft, 'Metne <ilk> satırdan başla.', 'explicit-1');
    expect(await forms.copyExerciseToNote(source.draft, 'Metne <ilk> satırdan başla.', 'explicit-1')).toBe(copy);
    expect(note.draft.data.title).toBe('Kendi başlığım');
    expect(note.draft.data.content).toBe(html);
    expect(copy.draft.localId).not.toBe(note.draft.localId);
  });

  it('keeps separate scene drafts across restart, record switches, work scopes and accounts', async () => {
    const { newFormDraft } = await import('../src/formDrafts');
    const one = newFormDraft('author', { kind: 'scenes', workId: 'work' });
    const two = newFormDraft('author', { kind: 'scenes', workId: 'work' });
    const other = newFormDraft('other', { kind: 'scenes', workId: 'work' });
    await one.edit({ title: 'Sabah', draftText: 'Birinci metin' }); await two.edit({ title: 'Akşam', draftText: 'İkinci metin' });
    await selectAccount('other'); await other.edit({ title: 'Özel kayıt' });
    vi.resetModules();
    await selectAccount();
    const { listFormDrafts, restoreFormDraft } = await import('../src/formDrafts');
    const scope = { kind: 'scenes' as const, workId: 'work' };
    expect(await listFormDrafts('author', scope)).toHaveLength(2); expect(await listFormDrafts('author', { ...scope, workId: 'another' })).toHaveLength(0);
    expect((await restoreFormDraft('author', scope, one.draft.localId)).draft.data.draftText).toBe('Birinci metin');
    expect((await restoreFormDraft('author', scope, two.draft.localId)).draft.data.draftText).toBe('İkinci metin');
    await expect(restoreFormDraft('author', scope, other.draft.localId)).rejects.toThrow('bulunamadı');
  });
  it.each(['scenes', 'notes'] as const)('migrates legacy shared %s forms without discarding their local edits', async kind => {
    const oldKey = `tool-form:author:work:${kind}:locations`;
    state.disk.set(oldKey, JSON.stringify({ _id: 'scene', title: 'Eski taslak', draftText: 'Korunacak metin', body: 'İlk satır\n<İkinci> & satır' }));
    const { migrateLegacyForms, listFormDrafts } = await import('../src/formDrafts');
    const scope = { kind, workId: 'work' }; await migrateLegacyForms('author', scope);
    const drafts = await listFormDrafts('author', scope);
    expect(drafts).toHaveLength(1); expect(drafts[0]).toMatchObject({ recordId: 'scene', dirty: true, version: null, data: { draftText: 'Korunacak metin' } });
    expect(state.disk.has(oldKey)).toBe(false);
    if (kind === 'notes') expect(drafts[0]?.data.body).toBe('<p>İlk satır<br>&lt;İkinci&gt; &amp; satır</p>');
  });
  it('opens a cached server record offline after restart without calling the API', async () => {
    const client = await import('../src/api'); client.configureSession('token'); client.setAccountId('author'); state.online = true;
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ saved: { recordId: 'note', version: 'one', data: { title: 'Öykü', content: '<p><strong>İlk</strong> metin.</p>' } } }) } as Response);
    const { openFormDraft } = await import('../src/formDrafts'); await openFormDraft('author', { kind: 'personal' }, 'note');
    vi.resetModules(); state.online = false; fetch.mockClear();
    await selectAccount();
    const restarted = await import('../src/formDrafts'); const opened = await restarted.openFormDraft('author', { kind: 'personal' }, 'note');
    expect(opened.draft.data.content).toContain('<strong>İlk</strong>'); expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps world categories separate and clears only the selected account', async () => {
    const { newFormDraft, listFormDrafts, clearFormDrafts } = await import('../src/formDrafts');
    for (const user of ['author', 'other']) {
      await selectAccount(user);
      for (const category of ['locations', 'notes']) await newFormDraft(user, { kind: 'world', workId: 'work', category }).edit({ name: `${user} ${category}` });
    }
    await selectAccount();
    expect(await listFormDrafts('author', { kind: 'world', workId: 'work', category: 'notes' })).toHaveLength(1);
    await clearFormDrafts('author'); expect(await listFormDrafts('author', { kind: 'world', workId: 'work', category: 'notes' })).toHaveLength(0);
    await selectAccount('other');
    expect(await listFormDrafts('other', { kind: 'world', workId: 'work', category: 'notes' })).toHaveLength(1);
  });
  it('compares a migrated record before sending any unversioned replacement', async () => {
    const client = await import('../src/api'); client.configureSession('token'); client.setAccountId('author'); state.online = true;
    state.disk.set('tool-form:author:work:scenes:locations', JSON.stringify({ _id: 'scene', title: 'Eski taslak', draftText: 'Cihazdaki özgün yazı' }));
    const forms = await import('../src/formDrafts'); const scope = { kind: 'scenes' as const, workId: 'work' };
    await forms.migrateLegacyForms('author', scope); const drafts = await forms.listFormDrafts('author', scope);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ saved: { recordId: 'scene', version: 'current-version', data: { title: 'Sunucu kaydı', draftText: 'Başka cihazın yazısı' } } }) } as Response);
    const opened = await forms.restoreFormDraft('author', scope, drafts[0]!.localId); await opened.sync();
    expect(fetch).toHaveBeenCalledOnce(); expect(fetch.mock.calls[0]?.[1]?.method).toBe('GET');
    expect(opened.draft.data.draftText).toBe('Cihazdaki özgün yazı'); expect(opened.draft.conflict?.data.draftText).toBe('Başka cihazın yazısı');
  });
  it('removes a deleted record and its backups without deleting another cached record', async () => {
    const client = await import('../src/api'); client.configureSession('token'); client.setAccountId('author'); state.online = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => ({ ok: true, json: async () => ({ saved: { recordId: String(url).split('?')[0]!.split('/').at(-1), version: 'version', data: { title: 'Not', content: '<p>Metin</p>' } } }) }) as Response);
    const forms = await import('../src/formDrafts');
    const one = await forms.openFormDraft('author', { kind: 'personal' }, 'one');
    const two = await forms.openFormDraft('author', { kind: 'personal' }, 'two');
    const { formKey } = await import('../src/formDraftEngine');
    state.disk.set(formKey(one.draft) + ':backup:1', JSON.stringify(one.draft));
    await forms.discardFormRecord('author', { kind: 'personal' }, 'one');
    expect(state.disk.has(formKey(one.draft))).toBe(false); expect(state.disk.has(formKey(one.draft) + ':backup:1')).toBe(false);
    expect(state.disk.has(`vault.v1:${formKey(two.draft)}`)).toBe(true);
    expect((await forms.listFormDrafts('author', { kind: 'personal' })).map(draft => draft.recordId)).toEqual(['two']);
  });
});
