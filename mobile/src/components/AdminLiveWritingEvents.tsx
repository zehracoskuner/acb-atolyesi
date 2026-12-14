import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Switch, Text, View } from 'react-native';
import { liveEventDate as eventDate, liveScheduleFields as scheduleFields, localEventTime, meetupBetaPending, meetupBetaSummary } from '../../../shared/liveWritingAdmin';
import { api } from '../api';
import { Button, Chip, ErrorBox, Field, SectionHeading, useUI } from '../ui';
import { useResource } from '../useResource';
import AdminLiveWritingArchive from './AdminLiveWritingArchive';
import { AdminLiveWritingModerators, LiveWritingCases } from './LiveWritingModeration';
import { workflowLabels } from '../../../shared/liveWritingArchiveAdmin';
import AdminLiveWritingEvaluation from './AdminLiveWritingEvaluation';
import { evaluationActions, evaluationStages, type EvaluationAction } from '../../../shared/liveWritingEvaluationAdmin';
import { AdminEntry, AdminLoadState, AdminPager, AdminRefresh, useAdminAction } from './AdminShared';
import AdminLiveWritingMonitor from './AdminLiveWritingMonitor';
import AdminLiveWritingSessions from './AdminLiveWritingSessions';
import AdminLiveWritingResultPolicy from './AdminLiveWritingResultPolicy';
import AdminLiveWritingResultTheme from './AdminLiveWritingResultTheme';
import AdminLiveWritingBeta from './AdminLiveWritingBeta';
import { workshopCanEndForTechnical, workshopOrganizations, workshopTitle } from '../../../shared/liveWritingOrganization.js';
import { liveActionLabels, liveWritingStages } from '../../../shared/liveWriting.js';
import { participationAdminActions } from '../../../shared/liveWritingEvents.js';
import { MobileParticipantList, MobileParticipationControls, MobileParticipationOverview } from './AdminLiveWritingParticipation';
import {
  EventForm, ExercisePreview, mobileLiveEventsPath as path, ScoringPreview,
  type LiveAction, type LiveCatalog, type LiveEvent, type LiveRow,
} from './AdminLiveWritingForms';

function WorkshopIncident({ item, reload }: { item:LiveEvent; reload:()=>void }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [message,setMessage] = useState(item.technicalDraft?.message ?? '');
  const [feed,setFeed] = useState(!!item.technicalDraft?.feed);
  const [reason,setReason] = useState('');
  const [preview,setPreview] = useState(false);
  const [notice,setNotice] = useState('');
  const send = (name:string) => void action.run(async () => {
    setNotice('');
    await api(`${path}/${item._id}/incident`, 'PATCH', { action:name, revision:item.revision, reason, message, feed });
    setNotice(name === 'end' ? 'Oturum sonlandırıldı. Mevcut sunucu kopyaları kaydedildi.' : name === 'publish' ? 'Açıklama yayımlandı.' : 'Taslak kaydedildi.');
    setPreview(false); reload();
  });
  return <View style={styles.card}><SectionHeading title="Teknik aksaklık yönetimi"/>
    {!!item.technicalEnd && <Text style={styles.text}>{item.technicalEnd.reason}</Text>}
    <Field label="Açıklama ve özür mesajı" multiline maxLength={1800} value={message} editable={!action.busy}
      onChangeText={value => { setMessage(value); setPreview(false); }}/>
    <View style={styles.row}><Text style={styles.text}>Akış’ta da yayımla</Text><Switch accessibilityLabel="Akış’ta da yayımla" value={feed}
      disabled={action.busy} onValueChange={value => { setFeed(value); setPreview(false); }}/></View>
    <View style={styles.row}>
      <Button secondary title="Taslağı kaydet" disabled={action.busy || !message.trim()} onPress={() => send('save')}/>
      <Button secondary title="Önizle" disabled={action.busy || !message.trim()} onPress={() => setPreview(true)}/>
    </View>
    {preview && <View style={styles.card}><SectionHeading title="Açıklama önizlemesi"/>
      <Text style={styles.text}>{message}</Text><Text style={styles.muted}>Etkinlik odası ve katılımcı kutusu{feed && ' · Akış'}</Text>
      <Button title="Açıklamayı yayımla" disabled={action.busy} onPress={() => send('publish')}/>
    </View>}
    {workshopCanEndForTechnical(item.status) && <><Field label="Sonlandırma gerekçesi" multiline maxLength={500} value={reason} editable={!action.busy} onChangeText={setReason}/>
      <Button secondary title="Teknik nedenle sonlandır ve metinleri kurtar" disabled={action.busy || !reason.trim()} onPress={() => send('end')}/>
    </>}
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.text}>{notice}</Text>}
    <ErrorBox error={action.error}/>
  </View>;
}

const actions = participationAdminActions;
const historyLabels: Record<string, string> = { created: 'Taslak oluşturuldu', edited: 'Etkinlik düzenlendi',
  deleted: 'Taslak silindi', result_theme: 'Sonuç teması güncellendi' };
const scheduleKeys = Object.keys(scheduleFields) as (keyof typeof scheduleFields)[];

function EventDetail({ item, catalog, edit, save, remove, reload, followUp, saved }: {
  item: LiveEvent; catalog: LiveCatalog; edit: () => void; save: (body: Record<string, unknown>) => Promise<void>;
  remove: () => Promise<void>; reload: () => void; followUp: () => void; saved: (id: string) => Promise<void>;
}) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [next, setNext] = useState<LiveAction | 'delete'>();
  const [reason, setReason] = useState('');
  const [allowSmall, setAllowSmall] = useState(false);
  const [publicReason, setPublicReason] = useState('');
  const [newTimeZone, setNewTimeZone] = useState(item.timeZone);
  const [schedule, setSchedule] = useState(() => Object.fromEntries(scheduleKeys.map(key => [key, localEventTime(item[key], item.timeZone).replace('T', ' ')])));
  const [previous, setPrevious] = useState<number>();
  const needsReason = !!next && next !== 'delete' && next !== 'postpone';

  function submit() {
    if (next === 'delete') return remove();
    const times = Object.fromEntries(Object.entries(schedule).map(([key, value]) => [key, value.trim().replace(' ', 'T')]));
    return save({ action: next, reason, ...(next === 'approve' && { allowSmall }),
      ...(next === 'postpone' && { ...times, timeZone: newTimeZone, publicReason }) });
  }

  return <>
    <SectionHeading title={`${item.organizationKind ? workshopTitle(item) : item.name}${item.beta ? ' · Beta' : ''}`}
      detail={`${catalog.eventStatusLabels[item.status]} · ${item.organizationKind ? `${workshopOrganizations[item.organizationKind].label} · ` : ''}${catalog.eventTypes[item.type]}`}/>
    {item.betaProgress && <Text style={styles.muted}>{meetupBetaSummary(item.betaProgress)}</Text>}
    {!item.announcedAt && item.betaProgress?.remaining === 0 && item.betaProgress.completed < item.betaProgress.target &&
      <Text style={styles.muted}>{meetupBetaPending}</Text>}
    <Text style={styles.text}>{item.shortDescription}</Text>
    {!!item.description && <Text style={styles.text}>{item.description}</Text>}
    <View style={styles.card}>
      <SectionHeading title="Etkinlik takvimi" detail={item.timeZone}/>
      {Object.entries(scheduleFields).map(([key, label]) => <View key={key}>
        <Text style={styles.muted}>{label}</Text><Text style={styles.text}>{eventDate(item[key as keyof typeof scheduleFields], item.timeZone)}</Text>
      </View>)}
    </View>
    <View style={styles.row}>
      {item.canEdit && <Button secondary title="Etkinliği düzenle" disabled={action.busy} onPress={edit}/>}
      {item.actions.filter(value => Object.hasOwn(actions, value) &&
        (value !== 'cancel' || !liveWritingStages.includes(item.status))).map(value => <Button secondary key={value} title={actions[value]} disabled={action.busy}
          onPress={() => { setReason(''); setPublicReason(''); setAllowSmall(false); setNext(value); }}/>)}
      {item.canDelete && <Button secondary title="Taslağı sil" disabled={action.busy} onPress={() => setNext('delete')}/>}
    </View>
    {next && <View style={styles.card}>
      {next === 'approve' && <><Text style={styles.muted}>Etkinlik planlanan etkinlikler listesine alınacak.</Text>
        {item.stats?.belowRecommendedMinimum && <Chip title="Önerilen katılım sayısının altında da onayla" selected={allowSmall} disabled={action.busy} onPress={() => setAllowSmall(!allowSmall)}/>}
      </>}
      {next === 'postpone' && <>
        {scheduleKeys.map(key => <Field key={key} label={scheduleFields[key]} value={schedule[key] || ''} maxLength={16} placeholder="YYYY-AA-GG SS:DD"
          onChangeText={value => setSchedule(current => ({ ...current, [key]: value }))} editable={!action.busy}/>)}
        <Field label="Saat dilimi (IANA)" value={newTimeZone} onChangeText={setNewTimeZone} autoCapitalize="none" editable={!action.busy}/>
        <Field label="Katılımcılara açıklama (isteğe bağlı)" value={publicReason} maxLength={240} multiline
          onChangeText={setPublicReason} editable={!action.busy}/>
      </>}
      {next === 'delete' && <Text style={styles.muted}>Bu taslak listeden kaldırılacak ve geri alınamayacak.</Text>}
      {next !== 'delete' && <Field label="İşlem gerekçesi" value={reason} maxLength={500} multiline onChangeText={setReason} editable={!action.busy}/>}
      <View style={styles.row}>
        <Button secondary title="Vazgeç" disabled={action.busy} onPress={() => setNext(undefined)}/>
        <Button title={next === 'delete' ? 'Silmeyi onayla' : `${actions[next]} işlemini onayla`} busy={action.busy}
          disabled={(needsReason && !reason.trim()) || (next === 'approve' && item.stats?.belowRecommendedMinimum && !allowSmall)}
          onPress={() => void action.run(submit)}/>
      </View>
    </View>}
    <ErrorBox error={action.error}/>
    {!!action.error && <Button secondary title="Güncel ayrıntıları aç" onPress={reload}/>}
      <AdminLiveWritingMonitor id={item._id} statusLabels={catalog.eventStatusLabels} changed={reload}
        onPoolReady={evaluationStages.includes(item.status) ? undefined : reload}/>
    <MobileParticipationOverview item={item} catalog={catalog}/>
    <MobileParticipationControls item={item} refresh={reload} followUp={followUp} saved={saved}/>
    <MobileParticipantList item={item}/>
    {item.organizationKind && (item.parentEvent ? <Button secondary title="Ana etkinliği aç"
      onPress={() => void action.run(() => saved(item.parentEvent!))}/> :
      <AdminLiveWritingSessions item={item} openSession={saved} statusLabels={catalog.eventStatusLabels}/>)}
    <SectionHeading title="Sabitlenmiş egzersiz" detail={item.exercise?.capturedAt ? `Kaydedildi · ${eventDate(item.exercise.capturedAt, item.timeZone)}` : undefined}/>
    {item.exercise ? <ExercisePreview exercise={item.exercise} catalog={catalog}/> : <Text style={styles.muted}>Egzersiz açıklanmadan önce seçilebilir.</Text>}
    {!!item.exerciseRevealedAt && <Text style={styles.muted}>Açıklandı · {eventDate(item.exerciseRevealedAt, item.timeZone)}</Text>}
    {item.organizationKind && item.announcedAt && item.reviewEnabled && <WorkshopIncident key={item._id} item={item} reload={reload}/>}
    {item.organizationKind && <AdminLiveWritingResultPolicy item={item} reload={reload}/>}
    {item.organizationKind && <AdminLiveWritingResultTheme key={item._id} item={item} reload={reload}/>}
    <View style={styles.card}>
      <SectionHeading title="Etkinlik ayarları"/>
      {Object.entries(item.settings).map(([key, value]) => <Text key={key} style={styles.text}>
        {catalog.numberSettings[key]?.label || catalog.booleanSettings[key]} · {typeof value === 'boolean' ? (value ? 'Açık' : 'Kapalı') : value}
      </Text>)}
    </View>
    {item.scoring && <ScoringPreview scoring={item.scoring}/>}
    <Text style={styles.muted}>Değerlendirmeler anonim yapılır. Sonuçlar yönetici onayıyla yayımlanır.</Text>
    {evaluationStages.includes(item.status) && <AdminLiveWritingEvaluation item={item} reload={reload} statusLabels={catalog.eventStatusLabels}/>}
    {item.reviewEnabled && <>
      <AdminLiveWritingArchive key={item._id} id={item._id}/>
      <AdminLiveWritingModerators key={`staff-${item._id}`} id={item._id}/>
      {!item.canDelete && <LiveWritingCases key={`cases-${item._id}`} id={item._id} admin changed={reload}/>}
    </>}
    <SectionHeading title="Yönetici işlem geçmişi"/>
    {[...item.history].reverse().map((entry, index) => <AdminEntry key={index}
      title={evaluationActions[entry.action.replace(/^reviews_/, '') as EvaluationAction] || actions[entry.action as keyof typeof actions] || liveActionLabels[entry.action as keyof typeof liveActionLabels] || historyLabels[entry.action] || workflowLabels[entry.action] || (entry.to && catalog.eventStatusLabels[entry.to]) || entry.action}
      detail={eventDate(entry.at, item.timeZone)}>
      {!!entry.by && <Text style={styles.muted}>Yönetici kimliği {entry.by}</Text>}
      {!!entry.reason && <Text style={styles.text}>{entry.reason}</Text>}
      {entry.previousSchedule && <Text style={styles.muted}>Önceki başlangıç · {eventDate(entry.previousSchedule.startsAt, entry.previousSchedule.timeZone)}</Text>}
      {entry.previousExercise && <Button secondary title="Önceki egzersiz" onPress={() => setPrevious(previous === index ? undefined : index)}/>}
      {entry.previousExercise && previous === index && <ExercisePreview catalog={catalog} exercise={entry.previousExercise}/>}
    </AdminEntry>)}
  </>;
}

export function AdminLiveWritingEvents() {
  const { styles } = useUI();
  const { event } = useLocalSearchParams<{event?:string}>();
  const [bucket, setBucket] = useState('drafts');
  const [organization, setOrganization] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'list' | 'detail' | 'create' | 'edit' | 'follow-up'>('list');
  const [item, setItem] = useState<LiveEvent>();
  const [linkError, setLinkError] = useState<unknown>(null);
  const catalog = useResource<LiveCatalog>(`${path}/catalog`);
  const list = useResource<{ items: LiveRow[]; pages: number }>(view === 'list' ?
    `${path}?bucket=${bucket}&page=${page}${organization && `&organization=${organization}`}` : null);
  const action = useAdminAction();
  const data = catalog.data;
  useEffect(() => {
    if (!event || !/^[a-f\d]{24}$/i.test(event)) return;
    let active = true;
    setLinkError(null);
    api<{ item:LiveEvent }>(`${path}/${event}`).then(({ item:linkedEvent }) => {
      if (!active) return;
      setItem(linkedEvent);
      setView('detail');
    }).catch(error => { if (active) setLinkError(error); });
    return () => { active = false; };
  }, [event]);
  if (!data) return <AdminLoadState {...catalog}/>;

  function show(saved: LiveEvent) {
    setItem(saved);
    setBucket(Object.keys(data?.eventBuckets || {}).find(key => data?.eventBuckets[key]?.statuses.includes(saved.status)) || 'drafts');
    setPage(1);
    setView('detail');
  }

  const read = async (id: string) => show((await api<{ item: LiveEvent }>(`${path}/${id}`)).item);
  const open = (id: string) => void action.run(() => read(id));

  return <>
    {data.memberAccessEnabled === false && <Text style={styles.muted}>Canlı Yazı Atölyesi bu ortamda üyelere kapalı. Yayımlanan etkinlikler Akış’ta görünmez.</Text>}
    {view !== 'list' && <Button secondary title="Etkinlik listesi" disabled={action.busy} onPress={() => setView('list')}/>}
    <ErrorBox error={linkError || action.error}/>
    {view === 'list' && <>
      <Button title="Etkinlik oluştur" icon="add" disabled={action.busy} onPress={() => setView('create')}/>
      <AdminLiveWritingBeta/>
      <View style={styles.row}>{Object.entries(data.eventBuckets).map(([key, group]) => <Chip key={key}
        title={group.label} selected={key === bucket} onPress={() => { setBucket(key); setPage(1); }}/>)}</View>
      <View style={styles.row}>{Object.entries({ '': {name:'Tümü'}, ...workshopOrganizations }).map(([key,group]) => <Chip key={key}
        title={group.name} selected={key === organization} onPress={() => { setOrganization(key); setPage(1); }}/>)}</View>
      <SectionHeading title={data.eventBuckets[bucket]?.label || 'Etkinlikler'}/>
      <AdminRefresh onPress={list.reload} busy={list.loading}/>
      <AdminLoadState {...list} empty={list.data?.items.length === 0 ? 'Bu bölümde etkinlik bulunmuyor.' : undefined}/>
      {list.data?.items.map(row => <AdminEntry key={row._id} title={`${row.organizationKind ? workshopTitle(row) : row.name}${row.beta ? ' · Beta' : ''}`}
        detail={`${data.eventStatusLabels[row.status]} · ${eventDate(row.startsAt, row.timeZone)} · ${row.timeZone}`}>
        <Text style={styles.text}>{row.shortDescription}</Text>
        <Button secondary title="Ayrıntıları aç" disabled={action.busy} onPress={() => open(row._id)}/>
      </AdminEntry>)}
      <AdminPager page={page} pages={list.data?.pages ?? 1} change={setPage} busy={list.loading || action.busy}/>
    </>}
    {['create', 'edit', 'follow-up'].includes(view) && <EventForm catalog={data} item={view === 'edit' ? item : undefined}
      source={view === 'follow-up' ? item : undefined}
      close={() => setView(view === 'create' ? 'list' : 'detail')} reload={() => { if (item) open(item._id); }} save={async body => {
        const target = view === 'follow-up' && item ? `${path}/${item._id}/follow-ups` : path;
        const response = view === 'edit' && item ? await api<{ item: LiveEvent }>(`${path}/${item._id}`, 'PUT', body)
          : await api<{ item: LiveEvent }>(target, 'POST', body);
        await read(response.item._id);
      }}/>}
    {view === 'detail' && item && <EventDetail key={`${item._id}-${item.revision}`} item={item} catalog={data}
      edit={() => setView('edit')} reload={() => open(item._id)} followUp={() => setView('follow-up')} saved={read} save={async body => {
        await api(`${path}/${item._id}/status`, 'PATCH', { ...body, revision: item.revision });
        await read(item._id);
      }} remove={async () => { await api(`${path}/${item._id}?revision=${item.revision}`, 'DELETE'); setView('list'); }}/>}
  </>;
}
