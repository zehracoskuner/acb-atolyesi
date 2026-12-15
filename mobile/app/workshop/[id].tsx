import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import NetInfo from '@react-native-community/netinfo';
import { randomUUID } from 'expo-crypto';
import { workshopSubtitle, workshopTime } from '../../../shared/liveWritingAnnouncement';
import { workshopOrganizations } from '../../../shared/liveWritingOrganization.js';
import { personalResultMobilePath, workshopHasResultLink } from '../../../shared/liveWritingPersonalResult';
import { officialMobilePath } from '../../../shared/liveWritingPublication';
import { createWorkshopLobby, lobbyConnectionText, lobbyCountdown, workshopLobbyPath, workshopLobbyView,
  type LobbySnapshot, type WorkshopLobby } from '../../../shared/liveWritingLobby';
import { workshopHasClosed, type ParticipationCommand } from '../../../shared/liveWritingEvents.js';
import { activeAccountId, api, ApiError } from '../../src/api';
import { WorkshopApplicationDetails } from '../../src/components/LiveWritingAnnouncement';
import { useSession } from '../../src/session';
import { Button, Chip, ErrorBox, Page, SectionHeading, TextAction, Title, useAction, useUI } from '../../src/ui';
import { useResource } from '../../src/useResource';

const idle:LobbySnapshot = { sample:null, time:null, connection:'checking', error:null, visited:false };

export default function LiveWritingLobby() {
  const { id, room, apply, highlight } = useLocalSearchParams<{id:string;room?:string;apply?:string;highlight?:string}>();
  const account = useSession().user?._id;
  return id && account ? <Workshop key={`${account}:${id}`} id={id} account={account} visiting={room === '1'}
    applying={apply === '1'} highlighted={highlight === '1'}/> :
    <Page><Title>Canlı Yazı Atölyesi</Title><SectionHeading title="Katılım durumunu görmek için giriş yap."/></Page>;
}

function Workshop({ id, account, visiting, applying, highlighted }: {id:string;account:string;visiting:boolean;applying:boolean;highlighted:boolean}) {
  const { styles, colors } = useUI();
  const [state, setState] = useState(idle);
  const [target, setTarget] = useState('');
  const [exerciseOpen, setExerciseOpen] = useState(false);
  const action = useAction();
  const controller = useRef<ReturnType<typeof createWorkshopLobby>|null>(null);
  const visitRef = useRef(visiting);
  useEffect(() => {
    visitRef.current = visiting;
    controller.current?.setVisit(visiting);
  }, [visiting]);
  useFocusEffect(useCallback(() => {
    const current = createWorkshopLobby(visit => api<WorkshopLobby>(`${workshopLobbyPath(id)}${visit ? '?room=1' : ''}`));
    controller.current = current;
    current.setVisit(visitRef.current);
    const update = current.subscribe(setState);
    const onApp = () => current.setActive(!['background','inactive'].includes(AppState.currentState));
    onApp();
    const app = AppState.addEventListener('change',onApp);
    const network = NetInfo.addEventListener(value => current.setConnected(value.isConnected !== false && value.isInternetReachable !== false));
    return () => { update(); current.close(); app.remove(); network(); };
  },[id]));
  const { sample, connection, time, visited } = state;
  const member = sample?.participation;
  const room = sample?.room;
  const available = connection === 'ready' && !action.busy;
  const entered = visiting && visited && room?.admitted;
  const closed = sample && workshopHasClosed(sample.status);
  const writing = visiting && visited && connection === 'ready' && (room?.writingReady || (sample?.status === 'writing_paused' && room?.writingAccess));
  const writingId = writing ? sample?.schedule.id : undefined;
  useEffect(() => {
    if (writingId && activeAccountId() === account) router.replace({ pathname:'/workshop-write/[id]', params:{ id:writingId } });
  }, [account, writingId]);
  const detail = sample && workshopLobbyView(sample,time);
  const option = sample?.options.find(row => row.id === target);
  const countdown = lobbyCountdown(time,sample?.schedule.startsAt);
  const organization = sample?.organizationKind ? workshopOrganizations[sample.organizationKind].label : 'Canlı Yazı Atölyesi';
  const run = (work:() => Promise<unknown>) => void action.run(async () => {
    if (!available || activeAccountId() !== account) return;
    try { await work(); }
    finally { await controller.current?.refresh(); }
  });
  const command = (kind:ParticipationCommand) => {
    if (!sample) return Promise.resolve();
    return api(`/live-writing-events/${sample.schedule.id}/participation/${kind}`,'POST',{
      requestId:randomUUID(), scheduleVersion:sample.scheduleVersion,
      ...(kind === 'confirm' && member?.offer && { offerVersion:member.offer.version }),
    });
  };
  function enter() {
    run(async () => {
      if (!room?.admitted) await command('check-in');
      if (activeAccountId() !== account) return;
      router.setParams({ room:'1' });
    });
  }
  if (applying || (!visiting && connection === 'denied' && state.error instanceof ApiError && state.error.status === 404)) {
    return <Page contentStyle={{ maxWidth:680 }}>
      <WorkshopApplicationDetails id={id} onApplied={() => {
        router.setParams({ apply:'0' });
        void controller.current?.refresh();
      }}/>
      {highlighted && <WorkshopHighlight id={id}/>}
    </Page>;
  }
  return <Page contentStyle={{ maxWidth:680 }}>
    {highlighted && <WorkshopHighlight id={id}/>}
    {sample && <Text style={styles.label}>{`${organization} · ${workshopSubtitle(sample)}`.toLocaleUpperCase('tr')}</Text>}
    <View style={styles.row}><Text accessibilityRole="header" style={[styles.title,{ flexShrink:1 }]}>{sample?.name ?? 'Canlı Yazı Atölyesi'}</Text>
      {sample?.beta && <Text style={[styles.metadata,{ borderColor:colors.border, borderWidth:1,borderRadius:4,paddingHorizontal:5 }]}>Beta</Text>}
    </View>
    <Text accessibilityLiveRegion="polite" style={styles.muted}>{lobbyConnectionText[connection]}</Text>
    {connection === 'denied' && <ErrorBox error={state.error}/>}
    {!sample && connection === 'unavailable' && <Button secondary title="Tekrar dene" onPress={() => void controller.current?.refresh()}/>}
    {sample && member && room && detail && <>
      <SectionHeading title={writing ? 'Yazma başladı' : entered ? 'Bekleme odası' : detail.title}
        detail={`${sample.assigned ? `Oturum ${sample.schedule.number} · ` : 'Etkinlik saati · '}${workshopTime(sample.schedule.startsAt,sample.schedule.timeZone)}`}/>
      <Text style={styles.muted}>{sample.schedule.writingMinutes} dk yazma · {sample.schedule.reviewMinutes} dk okuma ve değerlendirme</Text>
      {!!sample.exerciseTitle && !sample.exercise && <Text style={styles.text}>Yazı egzersizi · {sample.exerciseTitle}</Text>}
      {!!(sample.technicalNotice || sample.technicalEnd) && <Text accessibilityLiveRegion="polite" style={styles.text}>{sample.technicalNotice || sample.technicalEnd}</Text>}
      {sample.lobbyAnnouncement && <View style={styles.card}>
        <SectionHeading title="Oda duyurusu"/><Text accessibilityLiveRegion="polite" style={styles.text}>{sample.lobbyAnnouncement.message}</Text>
      </View>}
      {sample.publicationAllowed && <TextAction title="Resmî metin yayım iznimi geri çek" disabled={!available} onPress={() => run(() =>
        api(`/live-writing-events/${sample.schedule.id}/leaderboard-consent`, 'PATCH', { allowed:false }))}/>}
      {sample.contestCommunityAllowed && <TextAction title="Topluluk değerlendirmesi iznimi geri çek" disabled={!available} onPress={() => run(() =>
        api(`/live-writing-events/${sample.schedule.id}/community-consent`, 'DELETE'))}/>}
      {entered && !writing ? <>
        <Text style={styles.text}>Yoklaman tamamlandı.{member.attendance?.kind === 'late' && ' Geç giriş yaptın. Ortak süre herkes için aynı.'}</Text>
        <View style={styles.card}>
          {sample.status === 'writing_paused' ? <Text style={styles.text}>Yazmaya ara verildi.</Text> : countdown === '0:00'
            ? <Text style={styles.text}>Ortak başlangıç için sunucu onayı bekleniyor.</Text>
            : <><Text style={styles.muted}>Planlanan başlangıca kalan</Text><Text style={styles.title}>{countdown ?? '—'}</Text></>}
        </View>
        {sample.organizationKind === 'contest' ? <View style={{ gap:5 }}>
          <Text style={styles.text}>Değerlendirme anonimdir{sample.rankingEnabled ? ' ve derece grup içinde hesaplanır' : ''}. Ortak süreyi takip et.</Text>
          {sample.criteria.map(label => <Text key={label} style={styles.muted}>{label}</Text>)}
          {(sample.trophyEnabled || sample.criterionAwardsEnabled) &&
            <Text style={styles.text}>Ödüller önceden açıklanan koşullara göre yönetici onayıyla verilir.</Text>}
        </View> : !!sample.welcomeMessage && <View style={styles.card}>
          <Text style={styles.text}>{sample.welcomeMessage}</Text><Text style={styles.label}>{sample.workshopRules}</Text>
        </View>}
        <Text style={styles.muted}>Yazarken kendi sesini, değerlendirirken başka bir yazarın emeğini hatırla.</Text>
      </> : !writing && <>
        <Text style={styles.text}>{detail.detail}</Text>
        {sample.previousSchedule && <Text style={styles.muted}>Önceki saat · {workshopTime(sample.previousSchedule.startsAt,sample.previousSchedule.timeZone)}</Text>}
        {!!sample.scheduleNote && <Text style={styles.text}>{sample.scheduleNote}</Text>}
        {!closed && member.status === 'confirmed' && !room.checkInOpen && !room.admitted && time !== null && time < Date.parse(room.opensAt) &&
          <Text style={styles.muted}>Oda açılışı · {workshopTime(room.opensAt,sample.schedule.timeZone)}</Text>}
        {sample.reviewAccess ? <Button title="Değerlendirmeye geç" disabled={!available}
          onPress={() => router.push({ pathname:'/workshop-review/[id]', params:{ id:sample.schedule.id } })}/> :
          !closed && room.writingAccess && ['writing','writing_paused','submission'].includes(sample.status) ? <Button title="Yazma ekranına dön" disabled={!available}
            onPress={() => router.push({ pathname:'/workshop-write/[id]', params:{ id:sample.schedule.id } })}/> :
            !closed && (room.checkInOpen || room.admitted) && <Button title={room.writingReady ? 'Yazmaya geç' : 'Bekleme odasına gir'} disabled={!available} onPress={enter}/>}
        <View style={styles.row}>
          {!closed && member.canWithdraw && <TextAction title="Katılımımı geri çek" disabled={!available} onPress={() => run(() => command('withdraw'))}/>}
          {(sample.hasPersonalResult ?? workshopHasResultLink(sample)) && <TextAction title="Kişisel sonucum" onPress={() => router.push(personalResultMobilePath(sample.schedule.id))}/>}
          {!!sample.technicalEnd && !!member.attendance && <>
            <TextAction title="Cihazdaki taslağı kurtar" onPress={() => router.push({ pathname:'/workshop-write/[id]', params:{ id:sample.schedule.id } })}/>
            <TextAction title="Atölye Çalışmalarımı aç" onPress={() => router.push({ pathname:'/workshop-archive/[id]', params:{ id:sample.schedule.id } })}/>
          </>}
          {sample.officialPublished && <TextAction title="Resmî yarışma sonuçları" onPress={() => router.push(officialMobilePath(sample.schedule.id))}/>}
        </View>
        {!!sample.options.length && <View style={{ gap:6 }}>
          <SectionHeading title="Başka oturum"/>
          <View style={styles.row}>{sample.options.map(row => <Chip key={row.id} title={workshopTime(row.startsAt,row.timeZone)}
            selected={target === row.id} disabled={!available} onPress={() => setTarget(row.id)}/>)}</View>
          <Button secondary title="Başka oturum talep et" disabled={!available || !option}
            onPress={() => { if (option) run(() => api(`/live-writing-events/${sample.rootId}/session-request`,'POST',{ target:option.id })); }}/>
          {member.requestedSession && <Text style={styles.muted}>Oturum talebin alındı.</Text>}
        </View>}
      </>}
      {(entered || sample.exercise) && (sample.exercise ? <View style={styles.card}>
        <TextAction title={sample.exercise.title} onPress={() => setExerciseOpen(!exerciseOpen)}/>
        {exerciseOpen && <><Text style={styles.prose}>{sample.exercise.prompt}</Text>
          {!!sample.exercise.constraints && <Text style={styles.muted}>{sample.exercise.constraints}</Text>}</>}
      </View> : <Text style={styles.text}>Sürpriz yazı egzersizi</Text>)}
    </>}
    <ErrorBox error={action.error}/>
  </Page>;
}

function WorkshopHighlight({ id }: {id:string}) {
  const { styles } = useUI();
  const { data, error } = useResource<{ text:string;username?:string }>(`/live-writing-events/${id}/highlight`);
  if (error) return <ErrorBox error={error}/>;
  if (!data) return null;
  return <View style={styles.card}>
    <SectionHeading title="Öne çıkan metin" detail={data.username ?? 'Anonim yazar'}/>
    <Text style={styles.prose}>{data.text}</Text>
  </View>;
}
