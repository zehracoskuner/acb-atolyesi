import { useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { liveWritingPath, type Announcement, type ParticipationStats } from '../../../shared/liveWritingEvents.js';
import { Switch, Text, View } from 'react-native';
import { filterLiveExercises, liveScheduleFields as scheduleFields, localEventTime, workshopRevealOptions } from '../../../shared/liveWritingAdmin';
import { constructiveReviewNotice, defaultWorkshopWelcome, meetupPilotDefaults, workshopOrganizations, type ExerciseReveal, type MeetupBetaProgress, type OrganizationKind } from '../../../shared/liveWritingOrganization.js';
import { Button, Chip, ErrorBox, Field, SearchField, SectionHeading, TextAction, useUI } from '../ui';
import { durationLabel, randomExercise, type WritingExercise } from '../writingExercises';
import { useAdminAction, AdminEntry } from './AdminShared';

export type LiveExercise = Pick<WritingExercise, 'id' | 'title' | 'category' | 'level' | 'duration' | 'prompt' | 'constraints' | 'hint' | 'gain' | 'examples'> & {
  recommended?: boolean; capturedAt?: string;
};
export type Scoring = { version: number; criteria: { id: string; label: string }[]; minScore: number; maxScore: number; minTotal: number; maxTotal: number };
export type LiveCatalog = {
  items: LiveExercise[]; categories: Record<string, string>; levels: Record<string, string>; durations: LiveExercise['duration'][];
  eventTypes: Record<string, string>; eventStatusLabels: Record<string, string>;
  eventBuckets: Record<string, { label: string; statuses: string[] }>;
  numberSettings: Record<string, { label: string; min: number; max: number; default: number; scoredOnly?: boolean }>;
  booleanSettings: Record<string, string>; defaultTimeZone: string; scoring: Scoring;
  initialTotalCapacity: number; recommendedAttendance: number;
  adminAccessEnabled?: boolean; memberAccessEnabled?: boolean;
  tournament?:{ capacity:number; limits:Record<keyof ContestSettings,{ min:number; max:number; default:number }> };
};
type ContestSettings = { communityDays:number; minimum:number; ideal:number };
export const mobileLiveEventsPath = `/admin${liveWritingPath}`;
type ScheduleKey = keyof typeof scheduleFields;
type Schedule = Record<ScheduleKey, string> & { timeZone: string };
export type LiveRow = { _id: string; name: string; shortDescription: string; type: string; status: string; startsAt: string; timeZone: string;
  organizationKind?: OrganizationKind; seriesNumber?: number; sessionNumber?: number; parentEvent?: string; beta?: boolean };
export type LiveAction = 'announce' | 'approve' | 'postpone' | 'cancel';
export type LiveEvent = LiveRow & Schedule & {
  automaticFlow?: boolean;
  description: string; welcomeMessage?: string; settings: Record<string, number | boolean>; exercise?: LiveExercise | null; scoring?: Scoring;
  technicalDraft?:{ message:string; feed:boolean }; technicalNotice?:{ message:string; feed:boolean; at:string }; technicalEnd?:{ at:string; reason:string };
  contestPolicy?:boolean; contestSettings?:ContestSettings; contestWithoutTrophy?:boolean;
  betaProgress?: MeetupBetaProgress; constructiveNoticeVersion?: number;
  rankingEnabled?: boolean; trophyEnabled?: boolean; criterionAwardsEnabled?: boolean; reviewResultVersion?: number; reviewsFinalizedAt?: string;
  awardApproval?: { version: number }; exerciseReveal?: ExerciseReveal; exerciseRevealedAt?: string;
  resultExtrasEnabled?: boolean; resultsPublication?: {version:number}; leaderboardPublication?: {version:number};
  resultThemeId?: string;
  publicCategory?: string; publicLevel?: string;
  preview?: Announcement; stats?: ParticipationStats; canManageParticipation?: boolean;
  announcedAt?: string; followUpFrom?: string; preparedInvitations?: number;
  confirmation?: { opensAt: string; closesAt: string; offerMinutes: number; priorityMinutes: number };
  revision: number; canEdit: boolean; canDelete: boolean; actions: LiveAction[]; reviewEnabled?: boolean;
  history: { action: string; at: string; by?: string; to?: string; reason?: string; previousExercise?: LiveExercise; previousSchedule?: Schedule }[];
};
const scheduleKeys = Object.keys(scheduleFields) as ScheduleKey[];

function localDate(value: string | undefined, timeZone: string) {
  return localEventTime(value, timeZone).replace('T', ' ');
}

export function validWorkshopDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return false;
  const iso = value.replace(' ', 'T');
  const date = new Date(`${iso}:00.000Z`);
  return Number.isFinite(+date) && date.toISOString().startsWith(iso);
}

export function WorkshopDateFields({ label, value, onChange, editable }: {
  label: string; value: string; onChange: (value: string) => void; editable: boolean;
}) {
  const { styles } = useUI();
  const [date = '', time = ''] = value.split(' ');
  return <View style={{ gap: 6 }}>
    <Text style={styles.muted}>{label}</Text>
    <View style={styles.row}>
      <View style={{ flex: 2, minWidth: 115 }}><Field label="Tarih" accessibilityLabel={`${label} tarihi`} value={date} placeholder="YYYY-AA-GG"
        keyboardType="number-pad" editable={editable} onChangeText={text => {
          const digits = text.replace(/\D/g, '').slice(0, 8);
          const formatted = [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)].filter(Boolean).join('-');
          onChange(`${formatted} ${time}`);
        }}/></View>
      <View style={{ flex: 1, minWidth: 75 }}><Field label="Saat" accessibilityLabel={`${label} saati`} value={time} placeholder="SS:DD"
        keyboardType="number-pad" editable={editable} onChangeText={text => {
          const digits = text.replace(/\D/g, '').slice(0, 4);
          const formatted = [digits.slice(0, 2), digits.slice(2)].filter(Boolean).join(':');
          onChange(`${date} ${formatted}`);
        }}/></View>
    </View>
  </View>;
}

export function ExercisePreview({ exercise, catalog }: { exercise: LiveExercise; catalog: LiveCatalog }) {
  const { styles } = useUI();
  return <View style={styles.card}>
    <SectionHeading title={exercise.title} detail={exercise.id === 'custom' ? 'Özel egzersiz' :
      `${catalog.categories[exercise.category]} · ${catalog.levels[exercise.level]} · ${durationLabel(exercise.duration)}`}/>
    {Object.entries({ 'Ana yönlendirme': exercise.prompt, 'Yazım kuralları': exercise.constraints, Kazanım: exercise.gain, İpucu: exercise.hint })
      .map(([label, value]) => <View key={label}><Text style={styles.muted}>{label}</Text><Text style={styles.text}>{value}</Text></View>)}
    <Text style={styles.muted}>Örnek fikirler</Text>
    {exercise.examples.slice(0, 3).map((example, index) => <Text key={example} style={styles.text}>{index + 1}. {example}</Text>)}
  </View>;
}

export function ScoringPreview({ scoring }: { scoring: Scoring }) {
  const { styles } = useUI();
  return <View style={styles.card}>
    <SectionHeading title="Puanlama ölçütleri" detail={`Her ölçüt ${scoring.minScore}–${scoring.maxScore} puan · Toplam ${scoring.minTotal}–${scoring.maxTotal} puan · Sürüm ${scoring.version}`}/>
    {scoring.criteria.map(criterion => <Text key={criterion.id} style={styles.text}>{criterion.label}</Text>)}
  </View>;
}

function Choices({ label, items, value, change }: { label: string; items: Record<string, string>; value: string; change: (value: string) => void }) {
  const { styles } = useUI();
  return <View style={{ gap: 6 }}><Text style={styles.muted}>{label}</Text><View style={styles.row}>
    {Object.entries(items).map(([id, name]) => <Chip key={id} selected={id === value} title={name} onPress={() => change(id)}/>)}
  </View></View>;
}

const pageSize = 8;
function Picker({ catalog, choose, close }: { catalog: LiveCatalog; choose: (exercise: LiveExercise) => void; close: () => void }) {
  const { styles } = useUI();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [level, setLevel] = useState('');
  const [duration, setDuration] = useState('');
  const [recommended, setRecommended] = useState(false);
  const [filters, setFilters] = useState(false);
  const [candidate, setCandidate] = useState<LiveExercise>();
  const [random, setRandom] = useState(false);
  const [count, setCount] = useState(pageSize);
  const reset = (change: (value: string) => void) => (value: string) => { change(value); setCandidate(undefined); setCount(pageSize); };
  const pool = filterLiveExercises(catalog.items, { query, category, level, duration, recommended });

  return <View style={{ gap: 12 }}>
    <SectionHeading title="Egzersiz kataloğu" action="Kapat" onPress={close}/>
    <SearchField placeholder="Egzersiz adı" value={query} onChangeText={reset(setQuery)}/>
    <View style={styles.row}>
      <Chip title="Filtreler" selected={filters} onPress={() => setFilters(!filters)}/>
      <Chip title="Canlı etkinliğe önerilenler" selected={recommended} onPress={() => { setRecommended(!recommended); setCandidate(undefined); setCount(pageSize); }}/>
    </View>
    {filters && <>
      <Choices label="Kategori" items={{ '': 'Tümü', ...catalog.categories }} value={category} change={reset(setCategory)}/>
      <Choices label="Zorluk" items={{ '': 'Tümü', ...catalog.levels }} value={level} change={reset(setLevel)}/>
      <Choices label="Önerilen süre" items={{ '': 'Tümü', ...Object.fromEntries(catalog.durations.map(value => [String(value), durationLabel(value)])) }}
        value={duration} change={reset(setDuration)}/>
    </>}
    <Button secondary title={candidate ? 'Başka bir egzersiz getir' : 'Rastgele egzersiz getir'}
      disabled={!pool.some(exercise => exercise.id !== candidate?.id)}
      onPress={() => {
        setRandom(true);
        setCandidate(randomExercise(pool, candidate?.id ?? ''));
      }}/>
    {candidate && random && <><ExercisePreview exercise={candidate} catalog={catalog}/><View style={styles.row}>
      <Button title="Bu egzersizi seç" onPress={() => choose(candidate)}/>
      <Button secondary title="Adayı reddet" onPress={() => setCandidate(undefined)}/>
    </View></>}
    <Text accessibilityLiveRegion="polite" style={styles.muted}>{pool.length} egzersiz</Text>
    {pool.slice(0, count).map(exercise => <AdminEntry key={exercise.id} title={exercise.title} detail={`${catalog.categories[exercise.category]} · ${durationLabel(exercise.duration)}`}>
      {candidate?.id === exercise.id && !random ? <><ExercisePreview exercise={exercise} catalog={catalog}/><View style={styles.row}>
        <Button title="Bu egzersizi seç" onPress={() => choose(exercise)}/>
        <Button secondary title="Adayı reddet" onPress={() => setCandidate(undefined)}/>
      </View></> : <Button secondary title="İçeriğini incele" onPress={() => { setRandom(false); setCandidate(exercise); }}/>}
    </AdminEntry>)}
    {count < pool.length && <Button secondary title="Daha fazla egzersiz göster" onPress={() => setCount(count + pageSize)}/>}
  </View>;
}

function initial(catalog: LiveCatalog, item?: LiveEvent) {
  const timeZone = item?.timeZone ?? catalog.defaultTimeZone;
  return {
    name: item?.name ?? workshopOrganizations.meetup.name, shortDescription: item?.shortDescription ?? '', description: item?.description ?? '',
    welcomeMessage: item?.welcomeMessage ?? defaultWorkshopWelcome,
    type: item?.type ?? 'unscored', timeZone, reason: '', publicCategory: item?.publicCategory ?? '', publicLevel: item?.publicLevel ?? '',
    startsAt: localDate(item?.startsAt, timeZone), registrationOpensAt: localDate(item?.registrationOpensAt, timeZone),
    registrationClosesAt: localDate(item?.registrationClosesAt, timeZone),
    settings: {
      ...Object.fromEntries(Object.entries(catalog.numberSettings).map(([key, field]) => [key, field.default])),
      ...Object.fromEntries(Object.keys(catalog.booleanSettings).map(key => [key, true])),
      ...(!item && meetupPilotDefaults),
      ...item?.settings,
    } as Record<string, number | boolean | string>,
  };
}

export function EventForm({ item, source, catalog, close, save, reload }: {
  item?: LiveEvent; source?: LiveEvent; catalog: LiveCatalog; close: () => void; save: (body: unknown) => Promise<void>; reload: () => void;
}) {
  const { styles, colors } = useUI();
  const automaticFlow = item ? item.automaticFlow === true : !source;
  const [advanced, setAdvanced] = useState(false);
  const [editTimeZone, setEditTimeZone] = useState(false);
  const action = useAdminAction();
  const [requestId] = useState(randomUUID);
  const [form, setForm] = useState(() => ({ ...initial(catalog, item ?? source),
    ...(source && { startsAt: '', registrationOpensAt: '', registrationClosesAt: '' }) }));
  const [exercise, setExercise] = useState((item ?? source)?.exercise);
  const [randomizeExercise, setRandomizeExercise] = useState(false);
  const [kind, setKind] = useState<OrganizationKind | undefined>((item ?? source) ? (item ?? source)?.organizationKind : 'meetup');
  const showSettings = (!kind && !item) || advanced;
  const tournament = kind === 'contest' && catalog.tournament && (!(item ?? source) || (item ?? source)?.contestPolicy);
  const [contestSettings,setContestSettings] = useState<Record<string,string>>(() => Object.fromEntries(Object.entries((item ?? source)?.contestSettings ??
    Object.fromEntries(Object.entries(catalog.tournament?.limits ?? {}).map(([key,field]) => [key,field.default]))).map(([key,value]) => [key,String(value)])));
  const [prizes, setPrizes] = useState({ rankingEnabled: (item ?? source)?.rankingEnabled ?? true,
    trophyEnabled: (item ?? source)?.trophyEnabled ?? true, criterionAwardsEnabled: (item ?? source)?.criterionAwardsEnabled ?? true });
  const [custom, setCustom] = useState<{title:string;prompt:string;constraints?:string;hint?:string;gain?:string} | null>(() =>
    exercise?.id === 'custom' ? { title: exercise.title, prompt: exercise.prompt, constraints: exercise.constraints, hint: exercise.hint, gain: exercise.gain } : null);
  const originalReveal = (item ?? source)?.exerciseReveal;
  const [reveal, setReveal] = useState(originalReveal?.mode === 'offset' ? String(originalReveal.minutes) : originalReveal?.mode ?? 'start');
  const [revealAt, setRevealAt] = useState(originalReveal?.mode === 'scheduled' ? originalReveal.at : '');
  const [picker, setPicker] = useState(false);
  const field = (key: Exclude<keyof typeof form, 'settings'>) => (value: string) => setForm(previous => ({ ...previous, [key]: value }));
  const setting = (key: string, value: string | boolean) => setForm(previous => ({ ...previous, settings: { ...previous.settings, [key]: value } }));
  const scored = form.type === 'scored';
  const policyLocked = !!(kind && (item?.announcedAt || item?.parentEvent));
  const exerciseLocked = !!item?.exerciseRevealedAt;
  const canEditSchedule = !item || item.status === 'draft';
  const canSaveSchedule = !canEditSchedule || (form.timeZone.trim() &&
    scheduleKeys.every(key => (automaticFlow && key !== 'startsAt') || validWorkshopDate(form[key])));
  const numberFields = Object.entries(catalog.numberSettings).filter(([key, option]) => (scored || !option.scoredOnly) &&
    !(kind === 'meetup' && ['targetReviews','minRankingReviews'].includes(key)) && !(tournament && ['targetReviews','minRankingReviews','groupCapacity'].includes(key)));

  async function submit() {
    if (!exercise && !kind) throw new Error('Etkinlik için bir egzersiz seçin.');
    const schedule = Object.fromEntries(scheduleKeys.map(key => [key, form[key].trim().replace(' ', 'T')]));
    const numbers = Object.fromEntries(numberFields.map(([key]) => [key, form.settings[key] === '' ? null : Number(form.settings[key])]));
    await save({ ...form, ...schedule, ...(automaticFlow && { automaticFlow: true, ...(randomizeExercise && { randomizeExercise: true }) }), exerciseId: exercise?.id,
      ...(tournament && { contestSettings:Object.fromEntries(Object.entries(contestSettings).map(([key,value]) => [key,Number(value)])) }),
      ...(kind && { organizationKind: kind,
        ...(kind === 'contest' && { ...prizes, trophyEnabled: prizes.rankingEnabled && prizes.trophyEnabled }),
        ...(custom && { customExercise: custom }),
        exerciseReveal: reveal === 'scheduled' ? { mode: reveal, at: revealAt } :
          ['start','manual'].includes(reveal) ? { mode: reveal } : { mode: 'offset', minutes: Number(reveal) } }),
      settings: { ...form.settings, ...numbers }, ...(item ? { revision: item.revision } : { requestId }) });
  }

  if (picker) return <Picker catalog={catalog} close={() => setPicker(false)} choose={next => {
    setCustom(null); setRandomizeExercise(false); setExercise(next.id === item?.exercise?.id ? item.exercise : next); setPicker(false);
  }}/>;

  return <>
    <SectionHeading title={source ? 'Yedekler için yeni etkinlik' : item ? 'Etkinliği düzenle' : 'Etkinlik oluştur'}/>
    <Field label="Etkinlik adı" value={form.name} onChangeText={field('name')} maxLength={120} editable={!action.busy && !item?.parentEvent}/>
    {kind && !(item || source) && <Choices label="Organizasyon türü"
      items={Object.fromEntries(Object.entries(workshopOrganizations).map(([key,{label}]) => [key,label]))} value={kind} change={value => {
        const next = value as OrganizationKind;
        setForm(current => ({ ...current, name: current.name === workshopOrganizations[kind].name ? workshopOrganizations[next].name : current.name,
          type: next === 'contest' ? 'scored' : 'unscored', settings:{ ...current.settings,
            ...Object.fromEntries((Object.keys(meetupPilotDefaults) as (keyof typeof meetupPilotDefaults)[]).map(key =>
              [key, next === 'meetup' ? meetupPilotDefaults[key] : catalog.numberSettings[key]!.default])) } }));
        setKind(next);
      }}/>}
    {kind && (item || source) && <Text style={styles.muted}>{workshopOrganizations[kind].label}</Text>}
    {showSettings && <>{kind === 'contest' || policyLocked ? <Text style={styles.text}>{catalog.eventTypes[form.type]}</Text> :
      <Choices label="Puanlama" items={catalog.eventTypes} value={form.type} change={field('type')}/>}
    {kind === 'meetup' && <Text style={styles.muted}>Sıralama ve yarışma ödülleri kapalıdır.</Text>}
    {kind === 'contest' && !tournament && <View style={styles.row}>{([
      ['rankingEnabled', 'Grup sıralaması'], ['trophyEnabled', 'Kupalar'], ['criterionAwardsEnabled', 'Ölçüt başarıları'],
    ] as const).map(([key,label]) => <Chip key={key} title={label}
      selected={prizes[key] && (key !== 'trophyEnabled' || prizes.rankingEnabled)}
      disabled={policyLocked || (key === 'trophyEnabled' && !prizes.rankingEnabled)}
      onPress={() => setPrizes(current => ({ ...current, [key]: !current[key] }))}/>)}</View>}
    <Field label="Kısa açıklama" value={form.shortDescription} onChangeText={field('shortDescription')} maxLength={300} multiline editable={!action.busy}/>
    <Field label="Ayrıntılı açıklama (isteğe bağlı)" value={form.description} onChangeText={field('description')} maxLength={5000} multiline editable={!action.busy}/>
    {kind === 'meetup' && <Field label="Bekleme odası karşılama mesajı" value={form.welcomeMessage}
      onChangeText={field('welcomeMessage')} maxLength={2500} multiline editable={!action.busy}/>}
    <Choices label="Duyurudaki genel kategori" items={{ '': 'Paylaşma', ...catalog.categories }} value={form.publicCategory} change={field('publicCategory')}/>
    <Choices label="Duyurudaki zorluk" items={{ '': 'Paylaşma', ...catalog.levels }} value={form.publicLevel} change={field('publicLevel')}/></>}
    {canEditSchedule && <>
      {scheduleKeys.filter(key => !automaticFlow || key === 'startsAt').map(key => <WorkshopDateFields key={key}
        label={key === 'startsAt' ? 'Başlangıç' : scheduleFields[key]} value={form[key]} onChange={field(key)} editable={!action.busy}/>)}
      <TextAction title={`Saat dilimi · ${form.timeZone || catalog.defaultTimeZone}`} icon="globe-outline" onPress={() => setEditTimeZone(!editTimeZone)}/>
      {editTimeZone && <Field label="Saat dilimi" value={form.timeZone} onChangeText={field('timeZone')} autoCorrect={false} autoCapitalize="none" editable={!action.busy}/>}
    </>}
    {(kind || item) && <TextAction title={advanced ? 'Ek ayarları gizle' : 'Ek ayarlar'} onPress={() => setAdvanced(!advanced)}/>}
    {showSettings && <><SectionHeading title="Etkinlik egzersizi"/>
    {exercise && !custom && <ExercisePreview exercise={exercise} catalog={catalog}/>}
    <Button secondary title={exercise ? 'Egzersizi değiştir' : 'Katalogdan egzersiz seç'} disabled={action.busy || exerciseLocked} onPress={() => setPicker(true)}/>
    {kind && <>
      <View style={styles.row}>
        <Button secondary title="Özel egzersiz yaz" disabled={exerciseLocked} onPress={() => { setExercise(null); setRandomizeExercise(false); setCustom({ title: '', prompt: '' }); }}/>
        <Button secondary title={automaticFlow ? 'Sistem seçsin' : 'Sonra seç'} disabled={exerciseLocked}
          onPress={() => { setExercise(null); setCustom(null); setRandomizeExercise(automaticFlow); }}/>
      </View>
      {automaticFlow && !exercise && !custom && <Text style={styles.muted}>Sistem katalogdan bir egzersiz seçecek.</Text>}
      {custom && (Object.entries({ title:'Başlık', prompt:'Yazma yönlendirmesi', constraints:'Yazım kuralları', hint:'İpucu' }) as
        [keyof typeof custom, string][]).map(([key,label]) => <Field key={key} label={label} value={custom[key] ?? ''} multiline
          editable={!exerciseLocked} onChangeText={value => setCustom(current => current && { ...current, [key]: value })}/>)}
      {exerciseLocked ? <Text style={styles.muted}>Açıklanan egzersiz kilitli.</Text> :
        !automaticFlow && <Choices label="Egzersizin açıklanma zamanı" items={workshopRevealOptions} value={reveal} change={setReveal}/>}
      {!automaticFlow && reveal === 'scheduled' && <Field label="Açıklama zamanı (saat dilimi ofsetiyle)" value={revealAt}
        placeholder="2027-01-20T19:55:00+03:00" editable={!exerciseLocked} onChangeText={setRevealAt}/>}
      <Text style={styles.muted}>Erken açıklanan egzersiz sonraki oturumlar için de öğrenilebilir. Gerekirse oturumlara ayrı egzersiz seçin.</Text>
    </>}
    <SectionHeading title="Etkinlik ayarları"/>
    {numberFields.map(([key, option]) => <Field key={key} label={option.label} value={String(form.settings[key] ?? '')}
      onChangeText={value => setting(key, value)} keyboardType="number-pad" editable={!action.busy && (canEditSchedule || key !== 'totalCapacity')}/>)}
    <Text style={styles.muted}>{catalog.initialTotalCapacity} kişilik üst sınır ilk yapılandırma değeridir. Üretim kapasitesi yük testleriyle belirlenecek.</Text>
    <Text style={Number(form.settings.totalCapacity) < Math.max(catalog.recommendedAttendance, Number(form.settings.recommendedMinimumParticipants)) ? [styles.text, { color: colors.accent }] : styles.muted}>
      En az {catalog.recommendedAttendance} katılımcı önerilir. Daha küçük bir etkinlik planlayabilirsiniz.
    </Text>
    {Object.entries(catalog.booleanSettings).map(([key, label]) => <View key={key} style={[styles.row, { justifyContent: 'space-between' }]}>
      <Text style={styles.text}>{label}</Text>
      <Switch accessibilityLabel={label} value={form.settings[key] === true} disabled={action.busy} onValueChange={value => setting(key, value)}/>
    </View>)}
    <Text style={styles.muted}>{automaticFlow ? 'Kişisel sonuçlar değerlendirme bittiğinde açılır.' : 'Değerlendirmeler anonim yapılır. Sonuçlar yönetici onayıyla yayımlanır.'}</Text>
    {tournament && Object.entries({ communityDays:'Topluluk turu (gün)', minimum:'Asgari farklı değerlendirici', ideal:'İdeal farklı değerlendirici hedefi' }).map(([key,label]) =>
      <Field key={key} label={label} value={contestSettings[key] ?? ''} editable={!policyLocked && !action.busy} keyboardType="number-pad"
        onChangeText={value => setContestSettings(current => ({ ...current,[key]:value }))}/>)}
    {kind && <Text style={styles.muted}>İki geri bildirim alanı toplam en fazla {Math.min(500, Number(form.settings.feedbackLimit))} karakter. Yapıcı değerlendirme onayı sürüm {constructiveReviewNotice.version}.</Text>}
    {scored && <ScoringPreview scoring={item?.scoring || catalog.scoring}/>}</>}
    {item && !automaticFlow && <Field label={canEditSchedule ? 'Değişiklik gerekçesi (isteğe bağlı)' : 'Değişiklik gerekçesi'} value={form.reason} maxLength={500} multiline onChangeText={field('reason')} editable={!action.busy}/>}
    <ErrorBox error={action.error}/>
    {!!action.error && item && <Button secondary title="Etkinliği yenile" onPress={reload}/>}
    <View style={styles.row}>
      <Button secondary title="Vazgeç" disabled={action.busy} onPress={close}/>
      <Button title={item ? 'Değişiklikleri kaydet' : automaticFlow ? 'Planla ve duyur' : 'Taslağı kaydet'} busy={action.busy} disabled={!canSaveSchedule} onPress={() => {
        const changedDate = item && canEditSchedule && (item.timeZone !== form.timeZone ||
          scheduleKeys.some(key => (!automaticFlow || key === 'startsAt') && localDate(item[key], item.timeZone) !== form[key].trim()));
        if (changedDate) action.confirm('Tarihleri değiştirmek istediğine emin misin?', `Başlangıç · ${form.startsAt} · ${form.timeZone}`, submit);
        else void action.run(submit);
      }}/>
    </View>
  </>;
}
