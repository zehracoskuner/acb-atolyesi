import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { liveEventDate as eventDate, liveScheduleFields as scheduleFields, localEventTime, meetupBetaPending, meetupBetaSummary, workshopAdminSections } from '../../../shared/liveWritingAdmin';
import { api } from '../api';
import { Button, Chip, ErrorBox, Field, MenuRow, SectionHeading, TextAction, useUI } from '../ui';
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
  EventForm, ExercisePreview, mobileLiveEventsPath as path, ScoringPreview, validWorkshopDate, WorkshopDateFields,
  type LiveAction, type LiveCatalog, type LiveEvent, type LiveRow,
} from './AdminLiveWritingForms';

function WorkshopIncident({ item, reload }: { item:LiveEvent; reload:()=>void }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [message,setMessage] = useState(item.technicalDraft?.message ?? '');
  const [reason,setReason] = useState('');
  const [preview,setPreview] = useState(false);
  const [notice,setNotice] = useState('');
  const send = (name:string) => void action.run(async () => {
    setNotice('');
    await api(`${path}/${item._id}/incident`, 'PATCH', { action:name, revision:item.revision, reason, message });
    setNotice(name === 'end' ? 'Oturum sonlandırıldı. Mevcut sunucu kopyaları kaydedildi.' : name === 'publish' ? 'Açıklama yayımlandı.' : 'Taslak kaydedildi.');
    setPreview(false); reload();
  });
  return <View style={styles.card}><SectionHeading title="Teknik aksaklık yönetimi"/>
    {!!item.technicalEnd && <Text style={styles.text}>{item.technicalEnd.reason}</Text>}
    <Field label="Açıklama ve özür mesajı" multiline maxLength={1800} value={message} editable={!action.busy}
      onChangeText={value => { setMessage(value); setPreview(false); }}/>
    <View style={styles.row}>
      <Button secondary title="Taslağı kaydet" disabled={action.busy || !message.trim()} onPress={() => send('save')}/>
      <Button secondary title="Önizle" disabled={action.busy || !message.trim()} onPress={() => setPreview(true)}/>
    </View>
    {preview && <View style={styles.card}><SectionHeading title="Açıklama önizlemesi"/>
      <Text style={styles.text}>{message}</Text><Text style={styles.muted}>Etkinlik odası ve katılımcıların bildirim kutusu</Text>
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
  deleted: 'Taslak silindi', result_theme: 'Sonuç teması güncellendi', lobby_announcement: 'Bekleme odasına duyuru gönderildi',
  automatic_flow: 'Otomatik katılıma geçildi' };
const scheduleKeys = Object.keys(scheduleFields) as (keyof typeof scheduleFields)[];
type ManagementSection = keyof typeof workshopAdminSections;
const sectionIcons = {
  session: 'time-outline', participation: 'people-outline', appearance: 'color-palette-outline',
  results: 'trophy-outline', records: 'folder-outline', deletion: 'archive-outline',
} as const;

function EventDetail({ item, catalog, edit, save, reload, followUp, saved }: {
  item: LiveEvent; catalog: LiveCatalog; edit: () => void; save: (body: Record<string, unknown>) => Promise<void>;
  reload: () => void; followUp: () => void; saved: (id: string) => Promise<void>;
}) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [next, setNext] = useState<LiveAction>();
  const [reason, setReason] = useState('');
  const [allowSmall, setAllowSmall] = useState(false);
  const [publicReason, setPublicReason] = useState('');
  const [showDateMessage, setShowDateMessage] = useState(false);
  const [confirmDate, setConfirmDate] = useState(false);
  const [editTimeZone, setEditTimeZone] = useState(false);
  const [newTimeZone, setNewTimeZone] = useState(item.timeZone);
  const [schedule, setSchedule] = useState(() => Object.fromEntries(scheduleKeys.map(key => [key, localEventTime(item[key], item.timeZone).replace('T', ' ')])));
  const [previous, setPrevious] = useState<number>();
  const [section, setSection] = useState<ManagementSection | 'menu'>();
  const [exercisePreview, setExercisePreview] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showIncident, setShowIncident] = useState(false);
  const hasResults = evaluationStages.includes(item.status);
  const canTrack = item.status === 'approved' || liveWritingStages.includes(item.status) || (item.automaticFlow && item.status === 'reviewing');
  const needsReason = !item.automaticFlow && !!next && next !== 'postpone';
  const canChangeDate = Boolean(newTimeZone.trim()) &&
    (newTimeZone !== item.timeZone || schedule.startsAt !== localEventTime(item.startsAt, item.timeZone).replace('T', ' ')) &&
    scheduleKeys.every(key => (item.automaticFlow && key !== 'startsAt') || validWorkshopDate(schedule[key] ?? ''));

  function begin(value: LiveAction) {
    setReason('');
    setPublicReason('');
    setShowDateMessage(false);
    setEditTimeZone(false);
    setConfirmDate(false);
    setAllowSmall(false);
    setNext(value);
    if (value === 'postpone') {
      setNewTimeZone(item.timeZone);
      setSchedule(Object.fromEntries(scheduleKeys.map(key => [key, localEventTime(item[key], item.timeZone).replace('T', ' ')])));
    }
  }

  function submit() {
    const times = Object.fromEntries(Object.entries(schedule).map(([key, value]) => [key, value.trim().replace(' ', 'T')]));
    return save({ action: next, reason, ...(next === 'approve' && { allowSmall }),
      ...(next === 'postpone' && { ...times, timeZone: newTimeZone, publicReason }) }).then(() => setNext(undefined));
  }

  return <>
    {!section && <View style={styles.card}>
      <SectionHeading title={`${item.organizationKind ? workshopTitle(item) : item.name}${item.beta ? ' · Beta' : ''}`}
        detail={item.automaticFlow && item.status === 'approved' ? 'Planlandı' : catalog.eventStatusLabels[item.status]}/>
      <Text style={styles.text}>{eventDate(item.startsAt, item.timeZone)}</Text>
      {item.stats && <Text style={styles.muted}>{item.automaticFlow ? `${item.stats.committed} / ${item.stats.capacity} yer dolu` : `${item.stats.activeApplications} başvuru`}
        {item.stats.waitlisted > 0 && ` · ${item.stats.waitlisted} yedek`}</Text>}
      {!!item.preview?.registration.open && <Text style={styles.muted}>Son başvuru · {eventDate(item.registrationClosesAt, item.timeZone)}</Text>}
      {!item.announcedAt && item.betaProgress?.remaining === 0 && item.betaProgress.completed < item.betaProgress.target &&
        <Text style={styles.muted}>{meetupBetaPending}</Text>}
      <View style={styles.row}>
        {item.status === 'draft' && item.canEdit && <Button secondary title="Tarihi düzenle" disabled={action.busy} onPress={edit}/>}
        {item.actions.filter(value => value === 'announce' || value === 'approve' || (value === 'postpone' && item.status !== 'draft'))
          .map(value => <Button secondary key={value} title={value === 'postpone' ? 'Tarihi değiştir' : value === 'approve' ? 'Etkinliği onayla' : 'Duyur'}
            disabled={action.busy} onPress={() => begin(value)}/>)}
      </View>
      <MenuRow title="Yönetim seçenekleri" icon="options-outline" disabled={action.busy} onPress={() => { setNext(undefined); setSection('menu'); }}/>
    </View>}
    {section === 'menu' && <>
      <TextAction title="Etkinliğe dön" icon="arrow-back-outline" onPress={() => setSection(undefined)}/>
      <SectionHeading title="Yönetim seçenekleri"/>
      <View style={styles.card}>
        {(Object.keys(workshopAdminSections) as ManagementSection[]).filter(key => key !== 'results' || hasResults || item.organizationKind)
          .map(key => <MenuRow key={key} title={workshopAdminSections[key]} icon={sectionIcons[key]} onPress={() => setSection(key)}/>)}
      </View>
    </>}
    {section && section !== 'menu' && <>
      <TextAction title="Yönetim seçeneklerine dön" icon="arrow-back-outline" onPress={() => { setNext(undefined); setSection('menu'); }}/>
      <SectionHeading title={workshopAdminSections[section]}/>
    </>}
    {next && <View style={styles.card}>
      {next === 'approve' && <><Text style={styles.muted}>Etkinlik planlanan etkinlikler listesine alınacak.</Text>
        {item.stats?.belowRecommendedMinimum && <Chip title="Önerilen katılım sayısının altında da onayla" selected={allowSmall} disabled={action.busy} onPress={() => setAllowSmall(!allowSmall)}/>}
      </>}
      {next === 'postpone' && (confirmDate ? <>
        <SectionHeading title="Tarihi değiştirmek istediğine emin misin?"/>
        <Text style={styles.muted}>Mevcut · {eventDate(item.startsAt, item.timeZone)}</Text>
        <Text style={styles.text}>Yeni · {eventDate(`${(schedule.startsAt ?? '').replace(' ', 'T')}Z`, 'UTC')} · {newTimeZone}</Text>
        {item.automaticFlow && <Text style={styles.muted}>Mevcut katılımlar korunur. Yeni saat katılımcılara bildirilir.</Text>}
      </> : <>
        <SectionHeading title="Tarihi değiştir"/>
        {scheduleKeys.filter(key => !item.automaticFlow || key === 'startsAt').map(key => <WorkshopDateFields key={key} label={scheduleFields[key]} value={schedule[key] || ''}
          onChange={value => setSchedule(current => ({ ...current, [key]: value }))} editable={!action.busy}/>)}
        <TextAction title={`Saat dilimi · ${newTimeZone || item.timeZone}`} icon="globe-outline" onPress={() => setEditTimeZone(!editTimeZone)}/>
        {editTimeZone && <Field label="Saat dilimi" value={newTimeZone} onChangeText={setNewTimeZone} autoCorrect={false} autoCapitalize="none" editable={!action.busy}/>}
        <TextAction title={showDateMessage ? 'Notu gizle' : 'Katılımcılara not ekle'} onPress={() => setShowDateMessage(!showDateMessage)}/>
        {showDateMessage && <Field label="Not" value={publicReason} maxLength={240} multiline onChangeText={setPublicReason} editable={!action.busy}/>}
      </>)}
      {needsReason && <Field label="İşlem gerekçesi" value={reason} maxLength={500} multiline onChangeText={setReason} editable={!action.busy}/>}
      <View style={styles.row}>
        <Button secondary title={next === 'postpone' && confirmDate ? 'Geri' : 'Vazgeç'} disabled={action.busy}
          onPress={() => next === 'postpone' && confirmDate ? setConfirmDate(false) : setNext(undefined)}/>
        <Button title={next === 'postpone' ? (confirmDate ? 'Yeni tarihi onayla' : 'Tarihi kaydet') : `${actions[next]} işlemini onayla`} busy={action.busy}
          disabled={(next === 'postpone' && !canChangeDate) || (needsReason && !reason.trim()) || (next === 'approve' && item.stats?.belowRecommendedMinimum && !allowSmall)}
          onPress={() => {
            if (next === 'postpone' && !confirmDate) setConfirmDate(true);
            else void action.run(submit);
          }}/>
      </View>
    </View>}
    <ErrorBox error={action.error}/>
    {!!action.error && <Button secondary title="Etkinliği yenile" onPress={reload}/>}
    {(section === 'session' || canTrack) && <AdminLiveWritingMonitor id={item._id} statusLabels={catalog.eventStatusLabels}
      changed={reload} automatic={item.automaticFlow} showOptions={section === 'session'} showSummary={!section} eventStatus={item.status}
      openOptions={() => { setNext(undefined); setSection('session'); }}/>}
    {section === 'participation' && <>
    <View style={styles.card}>
      <Text style={styles.muted}>Başvuru açılışı · {eventDate(item.registrationOpensAt, item.timeZone)}</Text>
      <Text style={styles.muted}>Son başvuru · {eventDate(item.registrationClosesAt, item.timeZone)}</Text>
    </View>
    <MobileParticipationOverview item={item} catalog={catalog}/>
    <MobileParticipationControls key={item.revision} item={item} refresh={reload} followUp={followUp} saved={saved}/>
    <MobileParticipantList item={item}/>
    </>}
    {section === 'session' && <>
    {item.actions.includes('cancel') && !liveWritingStages.includes(item.status) &&
      <TextAction title="Etkinliği iptal et" danger disabled={action.busy} onPress={() => begin('cancel')}/>}
    {item.organizationKind && (item.parentEvent ? <Button secondary title="Ana etkinliği aç"
      onPress={() => void action.run(() => saved(item.parentEvent!))}/> :
      <><TextAction title={showSessions ? 'Oturumları gizle' : 'Oturumları yönet'} onPress={() => setShowSessions(!showSessions)}/>
        {showSessions && <AdminLiveWritingSessions item={item} openSession={saved} statusLabels={catalog.eventStatusLabels}/>}
      </>)}
    {item.organizationKind && item.announcedAt && item.reviewEnabled && <>
      <TextAction title={showIncident ? 'Aksaklık işlemlerini gizle' : 'Aksaklık işlemleri'} onPress={() => setShowIncident(!showIncident)}/>
      {showIncident && <WorkshopIncident item={item} reload={reload}/>}
    </>}
    </>}
    {section === 'appearance' && <>
    <View style={styles.card}>
      <SectionHeading title="Egzersiz" detail={item.exercise?.title ?? (item.automaticFlow ? 'Sistem katalogdan bir egzersiz seçecek.' : 'Egzersiz henüz seçilmedi.')}/>
      {item.canEdit && <TextAction title="Etkinliği düzenle" onPress={edit}/>}
      {item.exercise && <TextAction title={exercisePreview ? 'Egzersizi kapat' : 'Egzersizi oku'} onPress={() => setExercisePreview(!exercisePreview)}/>}
      {exercisePreview && item.exercise && <ExercisePreview exercise={item.exercise} catalog={catalog}/>}
    </View>
    {item.organizationKind && <AdminLiveWritingResultTheme key={item._id} item={item} reload={reload}/>}
    <TextAction title={showSettings ? 'Ayarları gizle' : 'Etkinlik ayarlarını gör'} onPress={() => setShowSettings(!showSettings)}/>
    {showSettings && <>
    <View style={styles.card}>
      {!!item.shortDescription && <Text style={styles.text}>{item.shortDescription}</Text>}
      {!!item.description && <Text style={styles.text}>{item.description}</Text>}
      {item.betaProgress && <Text style={styles.muted}>{meetupBetaSummary(item.betaProgress)}</Text>}
      {Object.entries(item.settings).map(([key, value]) => <Text key={key} style={styles.text}>
        {catalog.numberSettings[key]?.label || catalog.booleanSettings[key]} · {typeof value === 'boolean' ? (value ? 'Açık' : 'Kapalı') : value}
      </Text>)}
    </View>
    {item.scoring && <ScoringPreview scoring={item.scoring}/>}
    </>}
    </>}
    {section === 'results' && <>
      {item.organizationKind && <AdminLiveWritingResultPolicy item={item} reload={reload}/>}
      {hasResults && <AdminLiveWritingEvaluation item={item} reload={reload} statusLabels={catalog.eventStatusLabels}/>}
    </>}
    {section === 'records' && <>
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
    </>}
    {section === 'deletion' && <>
      <Text style={styles.muted}>ZIP yedeği indirmek ve etkinliği kalıcı olarak silmek için web yönetim panelini kullan.</Text>
    </>}
  </>;
}

export function AdminLiveWritingEvents() {
  const { styles } = useUI();
  const { event } = useLocalSearchParams<{event?:string}>();
  const [bucket, setBucket] = useState('planned');
  const [showFilters, setShowFilters] = useState(false);
  const [showBeta, setShowBeta] = useState(false);
  const [organization, setOrganization] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'list' | 'detail' | 'create' | 'edit' | 'follow-up'>('list');
  const [item, setItem] = useState<LiveEvent>();
  const [linkError, setLinkError] = useState<unknown>(null);
  const catalog = useResource<LiveCatalog>(`${path}/catalog`);
  const data = catalog.data;
  const list = useResource<{ items: LiveRow[]; pages: number }>(data && data.adminAccessEnabled !== false && view === 'list' ?
    `${path}?bucket=${bucket}&page=${page}${organization && `&organization=${organization}`}` : null);
  const action = useAdminAction();
  useEffect(() => {
    if (!data || data.adminAccessEnabled === false || !event || !/^[a-f\d]{24}$/i.test(event)) return;
    let active = true;
    setLinkError(null);
    api<{ item:LiveEvent }>(`${path}/${event}`).then(({ item:linkedEvent }) => {
      if (!active) return;
      setItem(linkedEvent);
      setView('detail');
    }).catch(error => { if (active) setLinkError(error); });
    return () => { active = false; };
  }, [data, event]);
  if (!data) return <AdminLoadState {...catalog}/>;
  if (data.adminAccessEnabled === false) return <Text accessibilityLiveRegion="polite" style={styles.muted}>Canlı Yazı Atölyesi yönetimi bu sunucuda kapalı.</Text>;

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
    {view === 'detail' && <TextAction title="Etkinlik listesi" icon="arrow-back-outline" disabled={action.busy} onPress={() => setView('list')}/>}
    <ErrorBox error={linkError || action.error}/>
    {view === 'list' && <>
      <Button title="Etkinlik oluştur" icon="add" disabled={action.busy} onPress={() => setView('create')}/>
      <SectionHeading title={data.eventBuckets[bucket]?.label || 'Etkinlikler'} action={showFilters ? 'Filtreleri gizle' : 'Filtreler'}
        onPress={() => setShowFilters(!showFilters)}/>
      {showFilters && <>
      <View style={styles.row}>{Object.entries(data.eventBuckets).filter(([key]) => key !== 'closed' || !data.eventBuckets.cancelled).map(([key, group]) => <Chip key={key}
        title={group.label} selected={key === bucket} onPress={() => { setBucket(key); setPage(1); }}/>)}</View>
      <View style={styles.row}>{Object.entries({ '': {name:'Tümü'}, ...workshopOrganizations }).map(([key,group]) => <Chip key={key}
        title={group.name} selected={key === organization} onPress={() => { setOrganization(key); setPage(1); }}/>)}</View>
      <AdminRefresh onPress={list.reload} busy={list.loading}/>
      </>}
      <AdminLoadState {...list} empty={list.data?.items.length === 0 ? 'Bu bölümde etkinlik bulunmuyor.' : undefined}/>
      {!!list.data?.items.length && <View style={styles.card}>{list.data.items.map(row => <MenuRow key={row._id} icon="calendar-outline"
        title={`${row.organizationKind ? workshopTitle(row) : row.name}${row.beta ? ' · Beta' : ''}`}
        detail={`${eventDate(row.startsAt, row.timeZone)} · ${row.status === 'approved' ? 'Planlandı' : data.eventStatusLabels[row.status]}`}
        disabled={action.busy} onPress={() => open(row._id)}/>)}</View>}
      <AdminPager page={page} pages={list.data?.pages ?? 1} change={setPage} busy={list.loading || action.busy}/>
      <TextAction title={showBeta ? 'Beta ayarlarını gizle' : 'Beta ayarları'} onPress={() => setShowBeta(!showBeta)}/>
      {showBeta && <AdminLiveWritingBeta/>}
    </>}
    {['create', 'edit', 'follow-up'].includes(view) && <EventForm catalog={data} item={view === 'edit' ? item : undefined}
      source={view === 'follow-up' ? item : undefined}
      close={() => setView(view === 'create' ? 'list' : 'detail')} reload={() => { if (item) open(item._id); }} save={async body => {
        const target = view === 'follow-up' && item ? `${path}/${item._id}/follow-ups` : path;
        const response = view === 'edit' && item ? await api<{ item: LiveEvent }>(`${path}/${item._id}`, 'PUT', body)
          : await api<{ item: LiveEvent }>(target, 'POST', body);
        if (view !== 'edit' && response.item.automaticFlow && !response.item.announcedAt) {
          await api(`${path}/${response.item._id}/status`, 'PATCH', { action: 'announce', revision: response.item.revision });
        }
        await read(response.item._id);
      }}/>}
    {view === 'detail' && item && <EventDetail key={item._id} item={item} catalog={data}
      edit={() => setView('edit')} reload={() => open(item._id)} followUp={() => setView('follow-up')} saved={read} save={async body => {
        await api(`${path}/${item._id}/status`, 'PATCH', { ...body, revision: item.revision });
        await read(item._id);
      }}/>}
  </>;
}
