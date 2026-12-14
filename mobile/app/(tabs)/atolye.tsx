import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { activeAccountId } from '../../src/api';
import { ExerciseSheet } from '../../src/components/ExerciseSheet';
import { joinAtelier } from '../../src/components/MemberGate';
import { TabHeading } from '../../src/components/TabHeaderActions';
import { emptyRecommendations, nextRecommendedExercise, recommendExercise, rememberExerciseEncounter } from '../../src/exerciseRecommendations';
import { exerciseCompletion, type FormDraft } from '../../src/formDraftEngine';
import { listExerciseDrafts } from '../../src/formDrafts';
import { useSession } from '../../src/session';
import { Button, ErrorBox, Loading, Page, Segments, TextAction, fonts, spacing, useAction, useUI } from '../../src/ui';
import { durationLabel, exerciseById, exerciseCategories, exerciseLevels, exerciseSessionBrief, exerciseSessionDuration, filterExercises,
  type ExerciseCategory, type WritingExercise } from '../../src/writingExercises';
import { noteText } from '../../src/sharedNote';

const allExercises = filterExercises();
const groups = (Object.keys(exerciseCategories) as ExerciseCategory[]).map(id => ({ id, exercises: filterExercises(id) })).filter(group => group.exercises.length);
const icons: Record<ExerciseCategory, React.ComponentProps<typeof Ionicons>['name']> = {
  description: 'image-outline', dialogue: 'chatbubbles-outline', character: 'person-outline', plot: 'git-branch-outline',
  viewpoint: 'eye-outline', world: 'globe-outline', style: 'text-outline', creative: 'sparkles-outline',
};
const views = [{ value: 'catalog', label: 'Katalog' }, { value: 'drafts', label: 'Taslaklar' }, { value: 'history', label: 'Geçmiş' }];
const dateLabel = (time: number) => new Date(time).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
const metadata = (exercise: WritingExercise) => `${exerciseLevels[exercise.level]} · ${durationLabel(exercise.duration)}`;
const exerciseId = (draft: FormDraft) => draft.category?.slice('atelier-'.length) || '';
type Selection = { exercise: WritingExercise; localId?: string; fresh?: boolean; key: number };

function ExerciseRow({ title, detail, description, status, open }: { title: string; detail: string; description?: string; status?: string; open?: () => void }) {
  const { colors, styles } = useUI();
  const content = <><View style={layout.rowBody}>
    <Text style={[styles.text, layout.rowTitle]}>{title}</Text>
    {!!description && <Text style={styles.muted} numberOfLines={2}>{description}</Text>}
    <View style={layout.rowDetails}>
      <Text style={[styles.metadata, layout.wrap]}>{detail}</Text>
      {!!status && <Text style={[styles.metadata, layout.wrap, { color: colors.textSecondary }]}>{status}</Text>}
    </View>
  </View>{open && <Ionicons name="chevron-forward-outline" color={colors.iconSecondary} size={16}/>}</>;
  const row = [layout.row, { borderColor: colors.divider }];
  return open ? <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={[description, detail, status].filter(Boolean).join('. ')} onPress={open}
    style={({ pressed }) => [row, pressed && { backgroundColor: colors.pressedSurface }]}>{content}</Pressable> : <View style={row}>{content}</View>;
}

function ExerciseWorkshop({ userId }: { userId?: string }) {
  const { colors, styles } = useUI();
  const { exercise: requested } = useLocalSearchParams<{ exercise?: string }>();
  const [active, setActive] = useState<Selection>(), [category, setCategory] = useState<ExerciseCategory>();
  const [view, setView] = useState('catalog');
  const [drafts, setDrafts] = useState<FormDraft[]>();
  const [archiveError, setArchiveError] = useState<unknown>(null), [retry, setRetry] = useState(0);
  const selectionKey = useRef(0);
  const recommendation = useAction();
  const group = groups.find(group => group.id === category);
  const pool = group?.exercises ?? allExercises;
  const draftRows = drafts?.filter(item => exerciseCompletion(item) === undefined);
  const history = drafts?.filter(item => exerciseCompletion(item) !== undefined)
    .sort((a, b) => (exerciseCompletion(b) ?? 0) - (exerciseCompletion(a) ?? 0));
  const archive = view === 'history' ? history : draftRows;
  useEffect(() => {
    const exercise = requested && exerciseById(requested);
    if (userId && exercise) {
      setActive({ exercise, key: ++selectionKey.current });
      void rememberExerciseEncounter(userId, exercise).catch(() => {});
    }
  }, [requested, userId]);
  useEffect(() => {
    if (!userId || active) return;
    let mounted = true;
    setArchiveError(null);
    void listExerciseDrafts(userId).then(items => { if (mounted) setDrafts(items); })
      .catch(error => { if (mounted) setArchiveError(error); });
    return () => { mounted = false; };
  }, [active, retry, userId]);
  const open = (exercise: WritingExercise, localId?: string, fresh?: boolean, record = true) => {
    if (userId) {
      if (activeAccountId() !== userId) return;
      setActive({ exercise, localId, fresh, key: ++selectionKey.current });
      if (record) void rememberExerciseEncounter(userId, exercise).catch(() => {});
    }
    else joinAtelier({ pathname: '/atolye', params: { exercise: exercise.id } });
  };
  const pick = async (choices: readonly WritingExercise[], scope?: ExerciseCategory, currentId?: string) => {
    const startedAt = selectionKey.current;
    const exercise = userId ? await nextRecommendedExercise(userId, choices, scope, currentId)
      : recommendExercise(emptyRecommendations, choices, scope, currentId)?.exercise;
    if (exercise && startedAt === selectionKey.current) open(exercise, undefined, true, false);
  };
  const resume = draftRows?.[0];
  const resumedExercise = resume && exerciseById(exerciseId(resume));
  const catalogAction = () => recommendation.run(() => pick(pool, category));

  return <Page safeTop insideTabs scroll={false} header={<View style={[layout.header, { borderColor: colors.divider }]}>
    <TabHeading title="Yazı Atölyesi" style={layout.pageHeading}/>
    <View style={layout.tabs}><Segments value={view} options={views} onChange={setView}/></View>
  </View>}>
    <ScrollView key={view === 'catalog' ? category ?? view : view} contentContainerStyle={[styles.content, layout.page]}>
      {view === 'catalog' ? <>
        <ErrorBox error={recommendation.error} retry={catalogAction}/>
        {!category ? <>
          <TextAction title="Rastgele egzersiz" icon="shuffle-outline" disabled={recommendation.busy || !pool.length} onPress={catalogAction}/>
          {resume && resumedExercise && <View style={layout.resume}><ExerciseRow title="Taslağa devam et"
            detail={exerciseSessionBrief(resumedExercise, resume).title} open={() => open(resumedExercise, resume.localId)}/></View>}
          <Text accessibilityRole="header" style={[styles.heading, layout.categoryHeading]}>Kategoriler</Text>
          {groups.map(({ id, exercises }) => <Pressable key={id} accessibilityRole="button" accessibilityLabel={exerciseCategories[id]}
            accessibilityHint={`${exercises.length} egzersiz`} onPress={() => setCategory(id)}
            style={({ pressed }) => [layout.category, { borderColor: colors.divider, backgroundColor: pressed ? colors.pressedSurface : 'transparent' }]}>
            <Ionicons name={icons[id]} size={17} color={colors.iconSecondary}/>
            <View style={layout.categoryContent}>
              <Text style={[styles.text, layout.categoryTitle]}>{exerciseCategories[id]}</Text>
              <Text style={[styles.metadata, layout.wrap]}>{exercises.length} egzersiz</Text>
            </View>
            <Ionicons name="chevron-forward-outline" size={15} color={colors.iconSecondary}/>
          </Pressable>)}
        </> : <>
          <TextAction title="Kategorilere dön" onPress={() => setCategory(undefined)}/>
          <Text accessibilityRole="header" style={styles.heading}>{exerciseCategories[category]}</Text>
          {!!pool.length && <TextAction title="Bu kategoriden rastgele" icon="shuffle-outline" disabled={recommendation.busy} onPress={catalogAction}/>}
          {pool.map(exercise => <ExerciseRow key={exercise.id} title={exercise.title} description={exercise.prompt}
            detail={metadata(exercise)} status={draftRows?.some(item => exerciseId(item) === exercise.id) ? 'Taslak' :
              history?.some(item => exerciseId(item) === exercise.id) ? 'Tamamlandı' : undefined} open={() => open(exercise)}/>)}
        </>}
      </> : <>
        {!userId && <Button title="Oturum aç" secondary onPress={() => joinAtelier('/atolye')}/>}
        {userId && !archive && !archiveError && <Loading/>}
        <ErrorBox error={archiveError} retry={() => setRetry(value => value + 1)}/>
        {!archiveError && archive?.length === 0 && <Text style={[styles.muted, layout.empty]}>
          {view === 'history' ? 'Henüz tamamlanan egzersiz yok.' : 'Henüz yarım kalan egzersiz yok.'}
        </Text>}
        {archive?.map(item => {
          const exercise = exerciseById(exerciseId(item));
          const body = item.exerciseRichText ? noteText(item.data.content) : item.data.content;
          const words = item.exerciseWords ?? body.trim().split(/\s+/).filter(Boolean).length;
          const duration = exercise ? exerciseSessionDuration(exercise, item) : item.exerciseDuration;
          const timer = item.exerciseTimer;
          const elapsed = item.exerciseElapsedMs ?? (timer?.phase === 'paused' && typeof duration === 'number' ? Math.max(0, duration * 60_000 - timer.remainingMs) : undefined);
          const seconds = Math.floor((elapsed ?? 0) / 1000);
          const elapsedLabel = seconds >= 60 ? `${Math.floor(seconds / 60)} dk` : seconds > 0 ? `${seconds} sn` : '';
          const completed = exerciseCompletion(item);
          const date = dateLabel(completed ?? item.editedAt);
          const detail = completed === undefined ? date
            : [date, `${words} kelime`, elapsedLabel].filter(Boolean).join(' · ');
          const title = exercise ? exerciseSessionBrief(exercise, item).title : item.data.title || 'Yazı egzersizi';
          return <ExerciseRow key={item.localId} title={title} detail={detail} status={completed === undefined && exercise ? 'Devam et' : undefined}
            open={exercise ? () => open(exercise, item.localId) : undefined}/>;
        })}
      </>}
    </ScrollView>
    {userId && active && <ExerciseSheet key={active.key} userId={userId} exercise={active.exercise} localId={active.localId}
      fresh={active.fresh} close={() => setActive(undefined)} startFresh={() => open(active.exercise, undefined, true)}
      another={pool.some(exercise => exercise.id !== active.exercise.id) ? () => pick(pool, category, active.exercise.id) : undefined}/>}
  </Page>;
}

export default function Atolye() {
  const userId = useSession().user?._id;
  return <ExerciseWorkshop key={userId ?? 'guest'} userId={userId}/>;
}

const layout = StyleSheet.create({
  header: { borderBottomWidth: StyleSheet.hairlineWidth },
  pageHeading: { width: '100%', maxWidth: 1180, alignSelf: 'center', paddingLeft: spacing.gutter, paddingRight: 12, paddingVertical: 4 },
  tabs: { width: '100%', maxWidth: 620, alignSelf: 'center', paddingHorizontal: spacing.gutter },
  page: { maxWidth: 620, gap: 0, paddingTop: 4 },
  resume: { marginBottom: 10 },
  categoryHeading: { marginTop: 10, marginBottom: 2 },
  category: { minHeight: 48, paddingVertical: 8, gap: 10, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center' },
  categoryContent: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 10 },
  categoryTitle: { fontFamily: fonts.medium, maxWidth: '100%' },
  row: { minHeight: 54, paddingVertical: 10, gap: 12, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  rowBody: { flex: 1, minWidth: 0, gap: 4 },
  rowTitle: { fontFamily: fonts.semibold },
  rowDetails: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  wrap: { flexShrink: 1 },
  empty: { paddingVertical: spacing.section },
});
