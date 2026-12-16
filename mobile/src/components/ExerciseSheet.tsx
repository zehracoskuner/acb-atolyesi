import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { activeAccountId } from '../api';
import { createAutosave } from '../autosave';
import { orderedChapters } from '../chapterOrder';
import { exerciseTime, type ExerciseTimer } from '../exerciseTimer';
import type { FormDraft, FormDraftEngine } from '../formDraftEngine';
import { copyExerciseToNote, exerciseHtml, italicExercisePrompt, newFormDraft, openExerciseDraft, subscribeForms } from '../formDrafts';
import { openDraft, useSync } from '../sync';
import type { Chapter, Work } from '../types';
import { Button, Chip, Empty, ErrorBox, IconButton, Loading, TextAction, ThemedModal, spacing, typography, useAction, useUI } from '../ui';
import { KeyboardViewport } from './KeyboardViewport';
import { RichEditor, type EditorHandle } from './RichEditor';
import { useResource } from '../useResource';
import { noteHtmlFromText, noteText } from '../sharedNote';
import { durationLabel, exerciseDurations, exerciseScope, exerciseSessionBrief, exerciseSessionDuration,
  type ExerciseBrief, type ExerciseDuration, type WritingExercise } from '../writingExercises';

function TransferDestination({ brief, userId, draft, close, done }: {
  brief: ExerciseBrief; userId: string; draft: FormDraft; close: () => void; done: (chapterId: string, workId: string) => void;
}) {
  const { colors, styles } = useUI();
  const action = useAction();
  const [work, setWork] = useState<Work>(), [chapter, setChapter] = useState<Chapter>();
  const [heading, setHeading] = useState(false), [prompt, setPrompt] = useState(false);
  const works = useResource<{ items: Work[] }>('/works');
  const chapters = useResource<{ items: Chapter[] }>(work ? `/works/${work._id}/chapters` : null);
  const transfer = useRef(`${draft.localId}-${draft.exerciseRevision ?? 0}-${Date.now().toString(36)}`);
  const append = () => action.run(async () => {
    if (!work || !chapter || activeAccountId() !== userId) return;
    const target = await openDraft(userId, chapter._id, work._id);
    if (activeAccountId() !== userId) throw new Error('Oturum değişti. Egzersiz metni korunuyor.');
    const title = heading ? noteHtmlFromText(brief.title).replace(/^<p>/, '<h2>').replace(/<\/p>$/, '</h2>') : '';
    const introduction = prompt ? italicExercisePrompt(brief.prompt) : '';
    await target.appendExercise(transfer.current, title + introduction + exerciseHtml(draft));
    done(chapter._id, work._id);
  });
  return <View style={{ flex: 1 }}>
    <View style={[layout.header, { borderColor: colors.divider }]}>
      <IconButton icon="arrow-back-outline" label="Egzersize dön" onPress={close}/>
      <Text accessibilityRole="header" style={[styles.heading, layout.flex]}>Bölüme aktar</Text>
    </View>
    <ScrollView contentContainerStyle={layout.destination}>
      <ErrorBox error={action.error}/>
      {!work ? <>
        <Text style={styles.text}>Eser seç</Text>
        {works.loading && <Loading/>}<ErrorBox error={works.error} retry={works.reload}/>
        {works.data?.items.length === 0 && <Empty title="Aktarım için mevcut bir eser gerekli."/>}
        {works.data?.items.map(item => <TextAction key={item._id} title={item.title} icon="chevron-forward-outline" onPress={() => setWork(item)}/>)}
      </> : <>
        <TextAction title="Eseri değiştir" onPress={() => { setWork(undefined); setChapter(undefined); }}/>
        <Text style={styles.heading}>{work.title}</Text>
        {chapters.loading && <Loading/>}<ErrorBox error={chapters.error} retry={chapters.reload}/>
        {chapters.data?.items.length === 0 && <Empty title="Bu eserde aktarılabilecek bölüm yok."/>}
        {orderedChapters(chapters.data?.items || []).map(item => <Chip key={item._id}
          selected={chapter?._id === item._id} title={item.title || 'Başlıksız bölüm'} onPress={() => setChapter(item)}/>)}
      </>}
      {chapter && <>
        <Text style={styles.text}>Yazı, “{chapter.title}” bölümünün cihaz taslağında metnin sonuna eklenecek.</Text>
        <View style={styles.row}>
          <Chip title="Egzersiz başlığını ekle" selected={heading} onPress={() => setHeading(value => !value)}/>
          <Chip title="Yönergeyi ekle" selected={prompt} onPress={() => setPrompt(value => !value)}/>
        </View>
        <Button title="Metnin sonuna ekle" busy={action.busy} onPress={append}/>
      </>}
    </ScrollView>
  </View>;
}

function GuidanceToggle({ title, expanded, onPress }: { title: string; expanded: boolean; onPress: () => void }) {
  const { colors } = useUI();
  return <Pressable accessibilityRole="button" accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress}
    style={({ pressed }) => [layout.toggle, pressed && { backgroundColor: colors.pressedSurface }]}>
    <Text style={[typography.action, layout.wrap, { color: colors.accent }]}>{title}</Text>
    <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color={colors.accent} size={15}/>
  </Pressable>;
}

function ExerciseGuidancePanel({ brief, exercise, hidden, showPrompt, togglePrompt }: {
  brief: ExerciseBrief; exercise: WritingExercise; hidden: boolean; showPrompt: boolean; togglePrompt: () => void;
}) {
  const { colors, styles } = useUI();
  const { height } = useWindowDimensions();
  const [hintOpen, setHintOpen] = useState(false);
  const [example, setExample] = useState<number>();
  const scroll = useRef<ScrollView>(null);
  const reveal = useRef<'hint' | 'example' | undefined>(undefined);
  const showExample = () => {
    reveal.current = 'example';
    if (example !== undefined) scroll.current?.scrollToEnd({ animated: false });
    setExample(index => index === undefined ? 0 : (index + 1) % exercise.examples.length);
  };
  if (hidden) return null;
  return <View style={[layout.guidance, { borderColor: colors.divider }]}>
    {(showPrompt || hintOpen) && <ScrollView ref={scroll} nestedScrollEnabled keyboardShouldPersistTaps="handled"
      style={{ maxHeight: Math.min(238, height * 0.31) }} contentContainerStyle={layout.guidanceContent}>
      {showPrompt && <View style={layout.instructions}>
        <Text style={[styles.prose, layout.prompt]}>{brief.prompt}</Text>
        {!!brief.constraints && <View style={[layout.rules, { borderColor: colors.divider }]}>
          <Text accessibilityRole="header" style={styles.metadata}>Yazım kuralları</Text>
          <Text style={styles.muted}>{brief.constraints}</Text>
        </View>}
        <Text style={styles.metadata}>Önerilen süre · {durationLabel(exercise.duration)}</Text>
      </View>}
      {hintOpen && <View style={[layout.hint, showPrompt && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider }]}
        onLayout={event => {
          if (reveal.current !== 'hint') return;
          reveal.current = undefined;
          scroll.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: false });
        }}>
        <Text style={styles.muted}>{exercise.hint}</Text>
        {example === undefined ? <TextAction title="Örnek fikir" onPress={showExample}/> :
          <View style={[layout.example, { borderColor: colors.selectedBorder }]}
            onLayout={() => {
              if (reveal.current !== 'example') return;
              reveal.current = undefined;
              scroll.current?.scrollToEnd({ animated: false });
            }}>
            <Text accessibilityRole="header" style={styles.metadata}>Örnek fikir</Text>
            <Text accessibilityLiveRegion="polite" style={styles.muted}>{exercise.examples[example]}</Text>
            <TextAction title="Başka bir örnek" icon="refresh-outline" onPress={showExample}/>
          </View>}
      </View>}
    </ScrollView>}
    <View style={layout.guideActions}>
      <GuidanceToggle title={showPrompt ? 'Yönergeyi küçült' : 'Yönergeyi göster'} expanded={showPrompt} onPress={() => {
        reveal.current = undefined;
        togglePrompt();
        if (!showPrompt) scroll.current?.scrollTo({ y: 0, animated: false });
      }}/>
      <GuidanceToggle title="İpucu" expanded={hintOpen} onPress={() => {
        reveal.current = hintOpen ? undefined : 'hint';
        setHintOpen(!hintOpen);
      }}/>
    </View>
  </View>;
}

export function ExerciseSheet({ exercise, userId, localId, fresh, close, another, startFresh }: {
  exercise: WritingExercise; userId: string; localId?: string; fresh?: boolean;
  close: () => void; another?: () => void | Promise<void>; startFresh: () => void;
}) {
  const { colors, styles } = useUI();
  const { top } = useSafeAreaInsets();
  const action = useAction();
  const { online } = useSync();
  const { id } = exercise;
  const draft = useRef<FormDraftEngine | null>(null), editor = useRef<EditorHandle>(null);
  const latestEdit = useRef(0), syncCurrent = useRef<() => void>(() => {});
  const copyIntent = useRef<string | undefined>(undefined);
  const [autosave] = useState(() => createAutosave(() => syncCurrent.current()));
  const [html, setHtml] = useState<string>(), [error, setError] = useState<unknown>();
  const [brief, setBrief] = useState<ExerciseBrief>();
  const [clock, setClock] = useState<ExerciseTimer>(), [minutes, setMinutes] = useState<ExerciseDuration | 3 | 7>(exercise.duration);
  const [now, setNow] = useState(Date.now), [attempt, setAttempt] = useState(0), [epoch, setEpoch] = useState(0);
  const [focusMode, setFocusMode] = useState(false);
  const [showPrompt, setShowPrompt] = useState(true), [tools, setTools] = useState(false), [keyboard, setKeyboard] = useState(false);
  const [chooser, setChooser] = useState(false), [noteStatus, setNoteStatus] = useState(''), [noteLocal, setNoteLocal] = useState<string>();
  const [destination, setDestination] = useState<FormDraft>(), [chapterLink, setChapterLink] = useState<{ chapterId: string; workId: string }>();
  const [, render] = useState(0);
  const duration = minutes === 'free' ? 0 : minutes * 60_000;
  const { phase, remainingMs } = exerciseTime(clock, duration, now);
  const currentText = html ? noteText(html) : '';
  syncCurrent.current = () => {
    const engine = draft.current;
    if (online && engine?.draft.dirty && engine.draft.data.title)
      void engine.sync().catch(() => {});
  };
  useEffect(() => {
    const unsubscribe = subscribeForms(() => render(n => n + 1));
    const subscriptions = [
      Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => { setKeyboard(true); setShowPrompt(false); setTools(false); setChooser(false); }),
      Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(false)),
      AppState.addEventListener('change', state => {
        const engine = draft.current;
        if (state !== 'active' && engine) void engine.persist().catch(() => engine.keep()).catch(setError);
      }),
    ];
    return () => { autosave.cancel(); unsubscribe(); subscriptions.forEach(subscription => subscription.remove()); };
  }, [autosave]);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const engine = fresh ? null : await openExerciseDraft(userId, id, localId);
        if (!active) return;
        const saved = engine?.draft;
        draft.current = engine;
        setBrief(exerciseSessionBrief(exercise, saved));
        setHtml(saved ? exerciseHtml(saved) : '');
        setClock(saved?.exerciseTimer);
        setMinutes(exerciseSessionDuration(exercise, saved));
        setNow(Date.now());
      } catch (failure) { if (active) setError(failure); }
    };
    void load();
    return () => { active = false; };
  }, [attempt, exercise, fresh, id, localId, userId]);
  useEffect(() => {
    if (phase !== 'running') return;
    const tick = () => setNow(Date.now());
    const interval = setInterval(tick, 250);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') tick(); });
    return () => { clearInterval(interval); subscription.remove(); };
  }, [phase]);
  const saveDraft = (write: (engine: FormDraftEngine) => Promise<void>) => {
    const change = ++latestEdit.current;
    const engine = draft.current ??= newFormDraft(userId, exerciseScope(id));
    void write(engine).then(() => { if (change === latestEdit.current) setError(null); })
      .catch(failure => { if (change === latestEdit.current) setError(failure); });
  };
  const changeBody = (next: string) => {
    if (!brief || next === (draft.current ? exerciseHtml(draft.current.draft) : html) || html === undefined) return;
    setHtml(next); setNoteStatus(''); setShowPrompt(false);
    saveDraft(engine => engine.editExercise(brief.title, next, true, brief));
    if (online) autosave.schedule();
  };
  const flush = async () => {
    await editor.current?.flush();
    const engine = draft.current;
    if (engine) await engine.persist().catch(() => engine.keep());
    syncCurrent.current();
  };
  const leave = (next: () => void | Promise<void>) => action.run(async () => { await flush(); await next(); });
  const transfer = (newCopy = false) => action.run(async () => {
    await flush();
    const engine = draft.current;
    if (!engine || !noteText(exerciseHtml(engine.draft)).trim() || activeAccountId() !== userId) return;
    if (newCopy && !copyIntent.current) copyIntent.current = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const note = await copyExerciseToNote(engine.draft, brief?.prompt, newCopy ? copyIntent.current : undefined);
    if (activeAccountId() !== userId) return;
    Keyboard.dismiss();
    setNoteLocal(note.draft.localId);
    setNoteStatus('Not taslağı cihazda kayıtlı.');
    if (online) {
      await note.sync();
      setNoteStatus(note.draft.dirty ? 'Not taslağı cihazda kayıtlı.' : 'Not Defteri’ne kaydedildi.');
    }
    copyIntent.current = undefined;
  });
  const changeTimer = (next: ExerciseTimer, at = Date.now()) => {
    if (!brief) return;
    const elapsed = duration ? duration - exerciseTime(clock, duration, at).remainingMs : undefined;
    setClock(next); setNow(at);
    saveDraft(engine => engine.setExerciseTimer(next, minutes,
      elapsed === undefined ? undefined : Math.max(0, elapsed), brief));
    if (online) autosave.schedule();
  };
  const toggleTimer = () => {
    const at = Date.now(), current = exerciseTime(clock, duration, at);
    if (minutes === 'free') { setChooser(value => !value); return; }
    changeTimer(current.phase === 'running' ? { phase: 'paused', remainingMs: current.remainingMs }
      : { phase: 'running', endsAt: at + (current.remainingMs || duration) }, at);
    setChooser(false);
  };
  const resolve = (choice: 'local' | 'remote') => action.run(async () => {
    const engine = draft.current;
    if (!engine) return;
    await engine.resolve(choice);
    setBrief(exerciseSessionBrief(exercise, engine.draft));
    setClock(engine.draft.exerciseTimer);
    setMinutes(exerciseSessionDuration(exercise, engine.draft));
    setNow(Date.now());
    setHtml(exerciseHtml(engine.draft)); setEpoch(value => value + 1);
    if (online) await engine.sync();
  });
  const seconds = Math.ceil(remainingMs / 1000);
  const time = phase === 'finished' ? 'Bitti' : phase === 'expired' ? 'Süre doldu' : minutes === 'free' ? 'Serbest'
    : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const timerLabel = minutes === 'free' ? 'Süreyi seç' : phase === 'running' ? 'Duraklat' : phase === 'paused' ? 'Sürdür' : phase === 'expired' ? 'Süreyi yeniden başlat' : 'Süreyi başlat';
  const closeScreen = () => {
    if (Keyboard.isVisible()) { Keyboard.dismiss(); return; }
    if (destination) { setDestination(undefined); return; }
    if (focusMode) { setFocusMode(false); return; }
    leave(close);
  };
  return <ThemedModal animationType="slide" onRequestClose={closeScreen}>
    <SafeAreaView style={[styles.page, { backgroundColor: colors.modalSurface }]}>
      <KeyboardViewport androidWindowTop={top}>
        {destination && brief ? <TransferDestination brief={brief} userId={userId} draft={destination} close={() => setDestination(undefined)}
          done={(chapterId, workId) => { setDestination(undefined); setChapterLink({ chapterId, workId }); setNoteStatus('Egzersiz bölüm taslağının sonuna eklendi.'); }}/> : <>
          <View style={[layout.header, focusMode && layout.focusHeader, { borderColor: colors.divider }]}>
            {!focusMode && <IconButton icon="arrow-back-outline" label="Egzersizi kapat" onPress={closeScreen}/>}
            <View style={layout.flex}>
              {!focusMode && <Text accessibilityRole="header" numberOfLines={2} style={[styles.text, typography.subtitle]}>{brief?.title ?? exercise.title}</Text>}
              {!!draft.current && !keyboard && <Text numberOfLines={1} accessibilityLiveRegion="polite" style={styles.metadata}>{draft.current.status}</Text>}
            </View>
            <Text accessibilityLiveRegion={phase === 'expired' ? 'polite' : 'none'} style={[styles.metadata, layout.timer, { fontVariant: ['tabular-nums'],
              color: phase === 'expired' ? colors.warning : phase === 'finished' ? colors.success : colors.textHelper }]}>{time}</Text>
            {minutes !== 'free' && <IconButton icon={phase === 'running' ? 'pause-outline' : 'play-outline'} label={timerLabel} onPress={toggleTimer}/>}
            {html !== undefined && <TextAction title={focusMode ? 'Odaktan çık' : 'Odak modu'} onPress={() => setFocusMode(value => !value)}/>}
          </View>
          {brief && <ExerciseGuidancePanel brief={brief} exercise={exercise} hidden={keyboard || focusMode} showPrompt={showPrompt}
            togglePrompt={() => setShowPrompt(value => !value)}/>}
          <ErrorBox error={error} retry={() => { if (draft.current) saveDraft(engine => engine.keep()); else { setError(undefined); setAttempt(value => value + 1); } }}/>
          <ErrorBox error={action.error || draft.current?.error} retry={syncCurrent.current}/>
          {html === undefined && !error && <Loading/>}
          {html !== undefined && <RichEditor key={epoch} ref={editor} initial={html} position={draft.current?.draft.exercisePosition}
            onChange={changeBody} onBlur={syncCurrent.current} onPosition={position => {
              const engine = draft.current;
              if (engine) void engine.rememberExercisePosition(position).catch(setError);
            }}/>}
          {!!draft.current?.draft.conflict && <View style={{ paddingHorizontal: 16 }}>
            <Text style={styles.heading}>Sunucuda farklı bir egzersiz metni var</Text>
            <TextAction title="Cihazdaki metni koru" onPress={() => resolve('local')}/>
            <TextAction title="Sunucudaki metinle devam et" onPress={() => resolve('remote')}/>
          </View>}
          {!keyboard && !focusMode && <View style={[layout.footer, { borderColor: colors.divider }]}>
            {!!noteStatus && <Text accessibilityLiveRegion="polite" style={[styles.muted, { color: colors.success }]}>{noteStatus}</Text>}
            {!!noteLocal && <TextAction title="Notu aç" icon="open-outline" onPress={() => leave(() => { close(); router.push({ pathname: '/notes', params: { local: noteLocal } }); })}/>}
            {!!chapterLink && <TextAction title="Bölüm taslağını aç" icon="open-outline" onPress={() => leave(() => {
              close(); router.push({ pathname: '/write/[id]', params: { id: chapterLink.chapterId, workId: chapterLink.workId } });
            })}/>}
            {chooser && <View style={styles.row}>{exerciseDurations.map(option => <Chip key={option} title={durationLabel(option)} selected={option === minutes}
              onPress={() => { if (brief) { setMinutes(option); setClock(undefined); setChooser(false); saveDraft(engine => engine.setExerciseDuration(option, brief)); if (online) autosave.schedule(); } }}/>)}</View>}
            {tools && <View style={styles.row}>
              {phase !== 'running' && <TextAction title="Süreyi değiştir" onPress={() => setChooser(value => !value)}/>}
              {another && <TextAction title="Başka rastgele egzersiz" icon="shuffle-outline" onPress={() => leave(another)}/>}
              <TextAction title="Yeni oturum" onPress={() => leave(startFresh)}/>
              {!!currentText && <TextAction title="Yeni not kopyası" onPress={() => transfer(true)}/>}
              {!!currentText && <TextAction title="Bölüme aktar" onPress={() => action.run(async () => {
                await flush(); if (draft.current) setDestination(draft.current.draft);
              })}/>}
            </View>}
            <View style={styles.row}>
              <TextAction title="Not Defteri’ne aktar" icon="document-text-outline" disabled={!currentText || action.busy} onPress={() => transfer()}/>
              {phase !== 'finished' && !!currentText && <TextAction title="Bitir" disabled={action.busy} onPress={() => changeTimer({ phase: 'finished' })}/>}
              <IconButton icon="ellipsis-horizontal" label="Egzersiz işlemleri" active={tools} expanded={tools} onPress={() => setTools(value => !value)}/>
            </View>
          </View>}
        </>}
      </KeyboardViewport>
    </SafeAreaView>
  </ThemedModal>;
}

const layout = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingRight: 6, paddingVertical: 4, minHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth },
  focusHeader: { paddingLeft: spacing.section },
  guidance: { paddingHorizontal: spacing.section, borderBottomWidth: StyleSheet.hairlineWidth },
  guidanceContent: { paddingTop: 12, paddingBottom: 4, gap: 8 },
  instructions: { gap: 7 },
  prompt: { lineHeight: 26 },
  rules: { borderLeftWidth: 2, paddingLeft: 10, gap: 2 },
  hint: { paddingTop: 8, gap: 4 },
  example: { borderLeftWidth: 2, paddingLeft: 10, gap: 3 },
  guideActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.section },
  toggle: { minHeight: spacing.touch, flexDirection: 'row', flexShrink: 1, alignItems: 'center', gap: spacing.fine },
  wrap: { flexShrink: 1 },
  timer: { textAlign: 'right', flexShrink: 1 },
  footer: { paddingHorizontal: 14, borderTopWidth: StyleSheet.hairlineWidth },
  destination: { padding: 18, gap: 10 },
});
