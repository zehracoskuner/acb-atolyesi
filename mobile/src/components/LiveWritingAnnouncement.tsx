import { useCallback, useEffect, useState } from 'react';
import { AppState, Switch, Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { router, useFocusEffect } from 'expo-router';
import { liveWritingParticipationApi, workshopHasClosed, type MemberAnnouncement,
  type ParticipationCommand, type ParticipationRequest } from '../../../shared/liveWritingEvents.js';
import { liveWritingLeaderboardNotice, liveWritingPrivacyNotice, type LiveWritingVisibility } from '../../../shared/liveWritingPrivacy.js';
import { constructiveReviewNotice, contestCommunityNotice, workshopBetaNotice, workshopPublicationNotice } from '../../../shared/liveWritingOrganization.js';
import { communityTimeRemaining } from '../../../shared/liveWritingEvaluationClient';
import { officialMobilePath } from '../../../shared/liveWritingPublication';
import { canApplyToWorkshop, workshopApplicationLabel, workshopConditions, workshopFeedAction, workshopFeedSchedule, workshopSubtitle, workshopTime } from '../../../shared/liveWritingAnnouncement';
import { workshopMobilePath } from '../../../shared/liveWritingLobby';
import { personalResultMobilePath } from '../../../shared/liveWritingPersonalResult';
import { api } from '../api';
import { useSession } from '../session';
import { Button, Chip, ErrorBox, Loading, TextAction, useUI } from '../ui';
import { useAdminAction } from './AdminShared';

const endpoint = liveWritingParticipationApi(api);
const anonymous: LiveWritingVisibility = { text: 'anonymous', feedback: 'anonymous' };

export default function LiveWritingAnnouncement() {
  const account = useSession().user?._id;
  return account ? <WorkshopCard key={account}/> : null;
}

function WorkshopCard() {
  const { styles } = useUI();
  const [announcements, setAnnouncements] = useState<MemberAnnouncement[]>([]);
  const [recent, setRecent] = useState<string|null>();
  const [supplement, setSupplement] = useState<Omit<Awaited<ReturnType<typeof endpoint.pinned>>, 'item'|'announcements'|'recentParticipationId'> | null>(null);
  const [highlightOpen, setHighlightOpen] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    let latest = 0;
    const refresh = () => {
      if (AppState.currentState === 'background') return;
      const request = ++latest;
      void endpoint.pinned(true).then(async ({ item, announcements, recentParticipationId, ...rest }) => {
        let cards = announcements ?? (item ? [item] : []);
        if (!announcements) {
          const page = await endpoint.list().catch(() => null);
          if (page) cards = item ? [item, ...page.items.filter(row => row.id !== item.id)] : page.items;
        }
        if (active && request === latest) { setAnnouncements(cards); setRecent(recentParticipationId); setSupplement(rest); }
      }).catch(() => { if (active && request === latest) { setAnnouncements([]); setRecent(null); setSupplement(null); } });
    };
    refresh();
    const timer = setInterval(refresh, 20000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { active = false; clearInterval(timer); listener.remove(); };
  }, []));
  const resultNotice = supplement?.resultNotice;
  return <>
    {announcements.filter(item => !workshopHasClosed(item.status)).map(item => <WorkshopSummary key={item.id} item={item}/>)}
    {supplement?.contests?.map(contest => <View style={styles.card} key={contest.id}>
      <Text style={styles.label}>{contest.name} #{contest.number} · Oturum {contest.sessionNumber}</Text>
      <Text style={styles.text}>Topluluk değerlendirmesi başladı · {communityTimeRemaining(contest.endsAt)}</Text>
      <Button secondary title="Değerlendirmeye katıl" onPress={() => router.push({ pathname:'/workshop-review/[id]', params:{ id:contest.id, community:'1' } })}/>
    </View>)}
    {supplement?.contestResult && <View style={styles.card}><Text style={styles.label}>{supplement.contestResult.name} #{supplement.contestResult.seriesNumber ?? supplement.contestResult.eventNumber}</Text>
      <TextAction title="Resmî yarışma sonucu" onPress={() => router.push(officialMobilePath(supplement.contestResult!._id))}/></View>}
    {supplement?.reviews?.map(review => <View style={styles.card} key={review.id}>
      <Text style={styles.text}>{review.name} · Oturum {review.sessionNumber ?? 1} · {review.completed}/{review.assigned} tamamlandı</Text>
      {!!review.deadline && <Text style={styles.muted}>Son değerlendirme {new Date(review.deadline).toLocaleString('tr-TR')}</Text>}
      <TextAction title="Değerlendirmeye devam et" onPress={() => {
        void api(`/live-writing-events/${review.id}/reviews/return`, 'POST', {}).catch(() => {});
        router.push({ pathname:'/workshop-review/[id]', params:{ id:review.id } });
      }}/>
    </View>)}
    {supplement?.highlight && <View style={styles.card}>
      <TextAction title={`${supplement.highlight.name} #${supplement.highlight.eventNumber} · Öne çıkan metin`} onPress={() => setHighlightOpen(!highlightOpen)}/>
      {highlightOpen && <><Text style={styles.muted}>{supplement.highlight.username ?? 'Anonim yazar'}</Text><Text style={styles.text}>{supplement.highlight.text}</Text></>}
    </View>}
    {resultNotice?.canOpen && <View style={styles.card}>
      <Text style={styles.text}>{resultNotice.name} #{resultNotice.eventNumber} · Oturum {resultNotice.sessionNumber ?? 1} tamamlandı.</Text>
      {resultNotice.canOpen && <TextAction title="Kişisel sonucunu aç" onPress={() => router.push(personalResultMobilePath(resultNotice._id))}/>}
    </View>}
    {recent && !announcements.some(item => item.id === recent || item.assignedSession?.id === recent) &&
      <TextAction title="Oturumun iptal edildi" onPress={() => router.push(workshopMobilePath(recent))}/>}
  </>;
}

function WorkshopSummary({ item }: {item:MemberAnnouncement}) {
  const { styles } = useUI();
  const label = workshopApplicationLabel(item);
  return <View style={styles.card}>
    <Text style={styles.muted}>ACB Atölyesi · {workshopSubtitle(item)} · {item.activeApplications} başvuru</Text>
    <Text accessibilityRole="header" style={styles.heading}>{item.name}{item.beta && ' · Beta'}</Text>
    <Text style={styles.muted}>{workshopFeedSchedule(item)}</Text>
    {label && <Text style={styles.text}>{label}</Text>}
    <Button secondary title={workshopFeedAction(item)} onPress={() => router.push({ pathname:'/workshop/[id]',
      params:{ id:item.id, ...(canApplyToWorkshop(item) && { apply:'1' }) } })}/>
  </View>;
}

export function WorkshopApplicationDetails({ id, onApplied }: {id:string;onApplied:()=>void}) {
  const [item,setItem] = useState<MemberAnnouncement>();
  const [error,setError] = useState<unknown>();
  useEffect(() => {
    let active = true;
    void endpoint.read(id).then(({ item }) => { if (active) setItem(item); })
      .catch(error => { if (active) setError(error); });
    return () => { active = false; };
  }, [id]);
  if (error) return <ErrorBox error={error}/>;
  if (!item) return <Loading/>;
  return <WorkshopApplicationCard item={item} onUpdate={next => {
    setItem(next);
    if (!canApplyToWorkshop(next)) onApplied();
  }}/>;
}

function WorkshopApplicationCard({ item,onUpdate }: {item:MemberAnnouncement;onUpdate:(next:MemberAnnouncement)=>void}) {
  const { styles,colors } = useUI();
  const [exerciseOpen, setExerciseOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [constructive, setConstructive] = useState(false);
  const [community, setCommunity] = useState(false);
  const [visibility, setVisibility] = useState(anonymous);
  const [target, setTarget] = useState('');
  const action = useAdminAction();
  const person = item.participation;
  const participationLabel = workshopApplicationLabel(item);
  const slot = item.assignedSession;
  const exercise = slot ? slot.exercise : item.exercise;
  const join = canApplyToWorkshop(item);
  const notice = item.requiresPublicationConsent || item.automaticFlow ? workshopPublicationNotice : liveWritingLeaderboardNotice;
  const alternatives = (item.sessions ?? []).filter(row => row.id !== slot?.id && ['approved','gathering'].includes(row.status));
  const run = (task: () => Promise<unknown>) => void action.run(async () => {
    await task();
    onUpdate((await endpoint.read(item.id)).item);
  });
  const command = (kind: ParticipationCommand) => {
    const applying = kind === 'join';
    const request: ParticipationRequest = { requestId: randomUUID(), scheduleVersion: applying ? item.scheduleVersion : slot?.scheduleVersion ?? item.scheduleVersion,
      ...(kind === 'confirm' && person?.offer && { offerVersion: person.offer.version }),
      ...(applying && { visibility, leaderboardConsent: consent,
        ...((item.requiresPublicationConsent || (item.automaticFlow && consent)) && { publicationNoticeVersion: notice.version }),
        ...((constructive || item.automaticFlow) && { constructiveNoticeVersion: constructiveReviewNotice.version }),
        ...(community && item.contestCommunityNoticeVersion && { contestCommunityVersion:contestCommunityNotice.version }) }) };
    run(() => endpoint.command(applying ? item.id : slot?.id ?? item.id, kind, request));
  };
  return <View style={styles.card}>
    <Text style={styles.muted}>ACB Atölyesi · {workshopSubtitle(item)} · {item.activeApplications} başvuru</Text>
    <View style={styles.row}><Text accessibilityRole="header" style={styles.heading}>{item.name}</Text>
      {item.beta && <Text style={[styles.metadata,{ borderColor:colors.border, borderWidth:1,borderRadius:4,paddingHorizontal:5 }]}>Beta</Text>}</View>
    {!!(item.description || item.shortDescription) && <Text style={styles.text}>{item.description || item.shortDescription}</Text>}
    <Text style={styles.muted}>{workshopTime(slot?.startsAt ?? item.startsAt, slot?.timeZone ?? item.timeZone)} · {slot?.writingMinutes ?? item.writingMinutes} dk yazma · {slot?.reviewMinutes ?? item.reviewMinutes} dk değerlendirme</Text>
    {exercise ? <TextAction title={exercise.title} onPress={() => setExerciseOpen(!exerciseOpen)}/> :
      <Text style={styles.text}>Sürpriz yazı egzersizi</Text>}
    {exercise && exerciseOpen && <>
      <Text style={styles.text}>{exercise.prompt}</Text>
      {!!exercise.constraints && <Text style={styles.muted}>{exercise.constraints}</Text>}
    </>}
    {participationLabel && <Text style={styles.text}>{participationLabel}{slot && person?.status !== 'waitlisted' && ` · Oturum ${slot.number}`}</Text>}
    <View style={styles.row}>
      {person && <Button secondary title="Katılım durumum" onPress={() => router.push(workshopMobilePath(item.id))}/>}
      {!workshopHasClosed(item.assignedSession?.status ?? item.status) && person?.canWithdraw &&
        <Button secondary title="Başvuruyu geri çek" disabled={action.busy} onPress={() => command('withdraw')}/>}
      {!join && person?.leaderboardConsent.allowed && <Button secondary title="Yayım iznini geri çek" disabled={action.busy}
        onPress={() => run(() => endpoint.consent(slot?.id ?? item.id, false, item.publicationNoticeVersion))}/>}
    </View>
    {person?.canWithdraw && alternatives.length > 0 && <View>
      <Text style={styles.muted}>Başka oturum</Text>
      <View style={styles.row}>{alternatives.map(row => <Chip key={row.id} title={workshopTime(row.startsAt, row.timeZone)}
        selected={target === row.id} onPress={() => setTarget(row.id)}/>)}</View>
      <Button secondary title="Oturum talep et" disabled={action.busy || !target} onPress={() => run(() => endpoint.requestSession(item.id, target))}/>
      {!!person.requestedSession && <Text style={styles.muted}>Oturum talebin alındı.</Text>}
    </View>}
    {!join && !person && <Text style={styles.text}>Bu etkinliğe şu anda başvuru alınmıyor.</Text>}
    {join && <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={styles.heading}>Katılım tercihleri</Text>
      <Text style={styles.text}>{workshopConditions(item)}</Text>
      {item.beta && <Text style={styles.text}>{workshopBetaNotice}</Text>}
      {(['text', 'feedback'] as const).map(field => <View key={field}>
        <Text style={styles.muted}>{field === 'text' ? 'Metin görünürlüğü' : 'Geri bildirim görünürlüğü'}</Text>
        <View style={styles.row}>{(['anonymous', 'username'] as const).map(value => <Chip key={value}
          title={value === 'anonymous' ? 'Anonim' : 'Kullanıcı adı'} selected={visibility[field] === value}
          onPress={() => setVisibility(current => ({ ...current, [field]: value }))}/>)}</View>
      </View>)}
      <Agreement label={notice.label} value={consent} change={setConsent}/>
      <Text style={styles.muted}>{item.automaticFlow ? 'Paylaşım isteğe bağlıdır. İznini daha sonra geri alabilirsin.' : notice.detail} {liveWritingPrivacyNotice}</Text>
      {!!item.constructiveNoticeVersion && !item.automaticFlow && <Agreement label={constructiveReviewNotice.label} value={constructive} change={setConstructive}/>}
      {!!item.contestCommunityNoticeVersion && <><Agreement label={contestCommunityNotice.label} value={community} change={setCommunity}/>
        <Text style={styles.muted}>{contestCommunityNotice.detail}</Text></>}
      {item.automaticFlow && <Text style={styles.muted}>Katılarak diğer yazarlara saygılı ve yapıcı geri bildirim vermeyi kabul edersin.</Text>}
      <Button title={item.automaticFlow ? 'Katıl' : 'Başvuruyu gönder'} busy={action.busy} disabled={(item.requiresPublicationConsent && !consent) ||
        (!!item.constructiveNoticeVersion && !item.automaticFlow && !constructive)} onPress={() => command('join')}/>
    </View>}
    <ErrorBox error={action.error}/>
  </View>;
}

export function WorkshopPublicationPreferences() {
  const { styles } = useUI();
  const [preferences, setPreferences] = useState<{ official:number; profile:number; showcase:number } | null>(null);
  const [message, setMessage] = useState('');
  const action = useAdminAction();
  const update = (withdraw = false) => void action.run(async () => {
    if (withdraw) await api('/live-writing-events/publication-preferences', 'PATCH', { allowed:false });
    setPreferences(await api('/live-writing-events/publication-preferences'));
    setMessage(withdraw ? 'Herkese açık atölye paylaşımların kapatıldı.' : '');
  });
  return <View style={styles.card}>
    <TextAction title="Atölye yayım izinlerim" disabled={action.busy} onPress={() => preferences ? setPreferences(null) : update()}/>
    {preferences && <>
      <Text style={styles.muted}>Resmî izin {preferences.official} · Profil kaydı {preferences.profile} · Vitrin metni {preferences.showcase}</Text>
      <Text style={styles.muted}>Bu işlem kişisel arşivini ve geçerli ödüllerini saklar.</Text>
      <Button secondary title="Tüm atölye yayımlarımı kapat" disabled={!(preferences.official + preferences.profile + preferences.showcase)}
        busy={action.busy} onPress={() => update(true)}/>
    </>}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.muted}>{message}</Text>}
    <ErrorBox error={action.error}/>
  </View>;
}

function Agreement({ label, value, change }: { label: string; value: boolean; change: (value: boolean) => void }) {
  const { styles } = useUI();
  return <View style={styles.row}>
    <Switch accessibilityLabel={label} value={value} onValueChange={change}/>
    <Text style={[styles.text, { flex: 1 }]}>{label}</Text>
  </View>;
}
