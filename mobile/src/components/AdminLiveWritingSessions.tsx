import { useState } from 'react';
import { Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { liveEventDate, workshopNoticeAudiences } from '../../../shared/liveWritingAdmin';
import { participationLabels, type ParticipationStatus } from '../../../shared/liveWritingEvents.js';
import { api } from '../api';
import { useResource } from '../useResource';
import { Button, Chip, ErrorBox, Field, SectionHeading, useUI } from '../ui';
import { AdminLoadState, useAdminAction } from './AdminShared';
import { mobileLiveEventsPath, type LiveEvent } from './AdminLiveWritingForms';

type Slot = { id:string; number:number; startsAt:string; endsAt:string; timeZone:string; status:string; assignable:boolean;
  capacity:number; free:number; pendingConfirmation:number; confirmed:number; waitlisted:number };
type Person = { user:string; username:string; order:number; status:ParticipationStatus; session:string;
  requestedSession:string|null; suggestion:string|null; movable:boolean };
type Sessions = { slots:Slot[]; people:Person[]; activeApplications:number; unassigned:number; estimatedPeak:number;
  overlaps:{left:number;right:number;minutes:number}[]; nextPage:number|null };

export default function AdminLiveWritingSessions({ item, openSession, statusLabels }: {
  item: LiveEvent; openSession: (id:string) => Promise<void>; statusLabels: Record<string,string>;
}) {
  const { styles } = useUI();
  const path = `${mobileLiveEventsPath}/${item._id}`;
  const action = useAdminAction();
  const [page, setPage] = useState(1);
  const resource = useResource<Sessions>(`${path}/sessions?page=${page}`);
  const data = resource.data;
  const [mode, setMode] = useState<'create' | 'notice' | Person>();
  const [audience, setAudience] = useState('applicants');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [requestId, setRequestId] = useState(randomUUID);
  const [startsAt, setStartsAt] = useState('');
  const [values, setValues] = useState(() => ({
    writingMinutes: String(item.settings.writingMinutes), reviewMinutes: String(item.settings.reviewMinutes), totalCapacity: String(item.settings.totalCapacity),
  }));
  function begin(next: typeof mode, suggestion = '') {
    setMode(next); setTarget(suggestion); setReason(''); setAudience('applicants'); setMessage(''); setRequestId(randomUUID());
  }
  async function submit() {
    if (mode === 'create') {
      const input = Object.fromEntries(Object.entries(values).map(([key,value]) => [key, Number(value)]));
      const { id } = await api<{id:string}>(`${path}/sessions`, 'POST', { ...input, requestId, startsAt: startsAt.trim().replace(' ', 'T') });
      await openSession(id);
    } else if (mode === 'notice') {
      const { count } = await api<{count:number}>(`${path}/session-notices`, 'POST', { requestId, audience,
        ...(audience !== 'applicants' && { sessionId: target }) });
      setMessage(`${count} uygulama içi bildirim kaydedildi.`);
    } else if (mode) {
      await api(`${path}/sessions/transfer`, 'POST', { user: mode.user, from: mode.session, target, reason });
      setMessage('Katılımcı aktarıldı ve yeniden onay bekliyor.');
    }
    setMode(undefined);
    resource.reload();
  }
  const slots = data?.slots ?? [];
  const number = (id: string) => slots.find(slot => slot.id === id)?.number;
  const selection = typeof mode === 'object' ? slots.filter(slot => slot.assignable && slot.free > 0 && slot.id !== mode.session) : slots;
  return <View style={styles.card}>
    <SectionHeading title="Oturumlar ve kapasite"/>
    <AdminLoadState {...resource}/>
    {data && <>
      <Text style={styles.text}>{slots.length} oturum · {data.activeApplications} aktif başvuru · {data.unassigned} atama bekleyen · Tahmini eşzamanlı kapasite {data.estimatedPeak}</Text>
      <Text style={styles.muted}>İlk pilot hedefi 15 katılımcı. Gösterilen yoğunluk planlama tahminidir.</Text>
      {data.overlaps.map(row => <Text key={`${row.left}-${row.right}`} style={styles.muted}>
        Oturum {row.left} ve {row.right} arasında {row.minutes} dakika çakışma.
      </Text>)}
      {slots.map(slot => <View key={slot.id} style={{ gap: 4 }}>
        <Text style={styles.heading}>Oturum {slot.number} · {statusLabels[slot.status]}</Text>
        <Text style={styles.muted}>{liveEventDate(slot.startsAt, slot.timeZone)} – {liveEventDate(slot.endsAt, slot.timeZone)}</Text>
        <Text style={styles.text}>{slot.capacity} kontenjan · {slot.confirmed} kesin · {slot.pendingConfirmation} onay bekliyor · {slot.waitlisted} yedek · {slot.free} boş</Text>
        {slot.id !== item._id && <Button secondary title={`Oturum ${slot.number} ayrıntıları`} onPress={() => void action.run(() => openSession(slot.id))}/>}
      </View>)}
      <View style={styles.row}>
        {!['cancelled','completed'].includes(item.status) && <Button secondary title="Oturum ekle" onPress={() => begin('create')}/>}
        {!!item.announcedAt && <Button secondary title="Oturum bildirimi" onPress={() => begin('notice')}/>}
      </View>
      {data.people.map(person => <View key={person.user} style={{ gap: 4 }}>
        <Text style={styles.text}>#{person.order} · {person.username} · Oturum {number(person.session)} · {participationLabels[person.status]}</Text>
        {person.requestedSession && <Text style={styles.muted}>Talep · Oturum {number(person.requestedSession)}</Text>}
        {person.movable && slots.some(slot => slot.id !== person.session && slot.assignable && slot.free > 0) &&
          <Button secondary title={person.suggestion ? 'Önerilen oturuma aktar' : 'Oturumu değiştir'}
            onPress={() => begin(person, person.suggestion ?? '')}/>}
      </View>)}
      {(page > 1 || data.nextPage != null) && <View style={styles.row}>
        <Button secondary title="Önceki" disabled={page <= 1} onPress={() => setPage(page-1)}/>
        <Button secondary title="Sonraki" disabled={!data.nextPage} onPress={() => setPage(data.nextPage ?? page)}/>
      </View>}
    </>}
    {mode && <>
      {mode === 'create' ? <>
        <Field label={`Oturum başlangıcı (${item.timeZone})`} placeholder="YYYY-AA-GG SS:DD" value={startsAt} onChangeText={setStartsAt}/>
        {(Object.entries({ writingMinutes:'Yazma süresi', reviewMinutes:'Değerlendirme süresi', totalCapacity:'Kontenjan' }) as
          [keyof typeof values, string][]).map(([key,label]) => <Field key={key} label={label} keyboardType="number-pad"
            value={values[key]} onChangeText={value => setValues(current => ({ ...current, [key]: value }))}/>)}
        <Text style={styles.muted}>Oturumu kaydettikten sonra egzersizi, açıklama zamanını ve oturum takvimini düzenleyebilirsiniz.</Text>
      </> : <>
        {mode === 'notice' && <View style={styles.row}>{Object.entries(workshopNoticeAudiences).map(([key,label]) =>
          <Chip key={key} title={label} selected={audience === key} onPress={() => setAudience(key)}/>)}</View>}
        {(mode !== 'notice' || audience !== 'applicants') && <View style={styles.row}>{selection.map(slot =>
          <Chip key={slot.id} title={`Oturum ${slot.number}`} selected={target === slot.id} onPress={() => setTarget(slot.id)}/>)}</View>}
        {typeof mode === 'object' && <Field label="Aktarım gerekçesi" multiline maxLength={500} value={reason} onChangeText={setReason}/>}
      </>}
      <View style={styles.row}>
        <Button secondary title="Vazgeç" disabled={action.busy} onPress={() => setMode(undefined)}/>
        <Button title={mode === 'notice' ? 'Uygulama içi bildirimi oluştur' : mode === 'create' ? 'Oturumu kaydet' : 'Aktar ve yeniden onay iste'}
          busy={action.busy} disabled={(mode === 'create' && !startsAt.trim()) ||
            (mode === 'notice' && audience !== 'applicants' && !target) || (typeof mode === 'object' && (!target || !reason.trim()))}
          onPress={() => void action.run(submit)}/>
      </View>
    </>}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.text}>{message}</Text>}
    <ErrorBox error={action.error}/>
  </View>;
}
