import { useRef, useState } from 'react';
import { Clipboard, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { personalResultMobilePath, resultDate, resultNumber } from '../../../shared/liveWritingPersonalResult';
import { recoveryNoteApi, workshopWorkApi, type WorkshopWorkDetail } from '../../../shared/liveWritingPublication';
import { activeAccountId, api } from '../../src/api';
import { useSession } from '../../src/session';
import { useWorkshopView } from '../../src/useWorkshopView';
import { MemberGate } from '../../src/components/MemberGate';
import { WorkshopManuscript, WorkshopReadState } from '../../src/components/LiveWritingPublic';
import { ResultHeading, ResultPanel } from '../../src/components/LiveWritingResult';
import Disclosure from '../../src/components/ResultDisclosure';
import { Button, Page, useUI } from '../../src/ui';

export default function WorkshopArchive() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useSession().user?._id;
  return id && <MemberGate title="Atölye arşivi" returnTo={`/workshop-archive/${encodeURIComponent(id)}`}>
    {account && <WorkshopWork key={`${account}:${id}`} id={id} account={account}/>}
  </MemberGate>;
}

function WorkshopWork({ id, account }: { id: string; account: string }) {
  const { styles } = useUI();
  const view = useWorkshopView<WorkshopWorkDetail>(workshopWorkApi(id));
  const work = view.data;
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function openNote(key: string) {
    if (pending.current || activeAccountId() !== account) return;
    pending.current = true; setBusy(true); setMessage('');
    try {
      const { noteId } = await api<{ noteId: string }>(recoveryNoteApi(id), 'POST', { key });
      if (activeAccountId() === account) router.push({ pathname: '/notes', params: { note: noteId } });
    } catch { setMessage('Çalışma kopyası açılamadı. Yeniden deneyebilirsin.'); }
    finally { pending.current = false; setBusy(false); }
  }
  const manuscript = (title: string, text: string, key: string) => <View style={{ gap: 8 }} key={key}>
    <WorkshopManuscript title={title} text={text}/>
    <ResultPanel>
      <Button secondary title="Metni kopyala" onPress={() => {
        Clipboard.setString(text); setMessage('Metin kopyalandı.');
      }}/>
      <Button secondary disabled={busy} title="Not Defteri’nde çalışma kopyasını aç" onPress={() => void openNote(key)}/>
    </ResultPanel>
  </View>;
  return <Page contentStyle={{ maxWidth: 740, gap: 12 }}>
    <Button secondary title="Not Defteri’ne dön" onPress={() => router.replace('/notes')}/>
    {!work ? <WorkshopReadState {...view}/> : <>
      <ResultPanel><ResultHeading>{work.event.name}</ResultHeading>
        <Text style={styles.muted}>{resultNumber(work.event)}{work.event.beta ? ' · Beta' : ''} · {resultDate(work.event.startsAt, work.event.timeZone)}</Text>
        {work.ready && <Button secondary title="Kişisel sonuç, geri bildirim ve PNG seçenekleri" onPress={() => router.push(personalResultMobilePath(id))}/>}
        {!!work.reason && <Text style={styles.text}>{work.reason}</Text>}
        {work.technicalNotes?.map(note => <Button key={note.id} secondary title={note.title} onPress={() => router.push({ pathname:'/notes', params:{ note:note.id } })}/>)}
      </ResultPanel>
      {!!message && <Text style={styles.muted} accessibilityLiveRegion="polite">{message}</Text>}
      {work.exercise && <ResultPanel><Disclosure title="Yazı egzersizi">
        <Text style={styles.text}>{work.exercise.title}</Text><Text style={styles.prose}>{work.exercise.prompt}</Text>
        {!!work.exercise.constraints && <Text style={styles.text}>{work.exercise.constraints}</Text>}
        {!!work.exercise.hint && <Text style={styles.text}>{work.exercise.hint}</Text>}
        {work.exercise.examples?.map((text, index) => <Text key={index} style={styles.text}>{text}</Text>)}
      </Disclosure></ResultPanel>}
      {work.manuscript && manuscript('Orijinal teslim', work.manuscript.text, 'original')}
      {work.copies.map((copy, index) => manuscript(`Kişisel kurtarma metni ${index + 1}`, copy.text, copy.key))}
      {!!work.feedback?.length && <ResultPanel><ResultHeading>Alınan geri bildirimler</ResultHeading>
        {work.feedback.map((text,index) => <Text key={index} style={styles.prose}>{text}</Text>)}</ResultPanel>}
    </>}
  </Page>;
}
