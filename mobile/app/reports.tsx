import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MemberGate } from '../src/components/MemberGate';
import { api, ApiError } from '../src/api';
import { noticeDate } from '../src/notificationInbox';
import { useResource } from '../src/useResource';
import { Button, Empty, ErrorBox, Field, Loading, Page, Title, useAction, useUI } from '../src/ui';

type Decision = { at: string; outcome: string; action: string; rationale?: string };
interface Report { _id: string; revision: number; reason: string; status: string; stage?: string; description?: string; decisions?: Decision[]; canAppeal?: boolean }
const stages: Record<string, string> = { received: 'Alındı', reviewing: 'İncelemede', awaiting_information: 'Ek bilgi bekleniyor', decided: 'Sonuçlandı', appeal_review: 'İtiraz incelemesinde', pending: 'Alındı', dismissed: 'Reddedildi', resolved: 'Sonuçlandı' };
const outcomes: Record<string, string> = { upheld: 'İhlal tespit edildi', dismissed: 'Başvuru reddedildi', inconclusive: 'Kesin sonuca ulaşılamadı' };

function ReportsRoute({ initialId }: { initialId?: string }) {
  const { colors, styles } = useUI();
  const [id, setId] = useState(initialId || '');
  const [text, setText] = useState('');
  const [decisions, setDecisions] = useState(false);
  const action = useAction();
  const list = useResource<{ sikayetler: Report[] }>(decisions ? '/reports/decisions' : '/reports/mine');
  const detail = useResource<{ report: Report }>(id ? `/reports/${id}` : null);
  const report = detail.data?.report;
  const unavailable = detail.error instanceof ApiError && [403, 404].includes(detail.error.status);
  function submit(operation: 'information' | 'appeal') {
    if (!report) return;
    void action.run(async () => {
      await api(`/reports/${id}/${operation}`, 'POST', { text, revision: report.revision });
      setText('');
      await detail.reload();
    });
  }
  return <Page>
    <Title>Başvurularım</Title>
    {!!id && <>
      {detail.loading && !report && <Loading/>}
      {unavailable ? <Empty title="Bu başvuru artık açılamıyor."/> : <ErrorBox error={detail.error} retry={detail.reload}/>}
      {report && <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>Başvuru ayrıntıları</Text>
        <Text style={styles.muted}>{stages[report.stage || report.status] || 'Başvuru durumu'}</Text>
        {!!report.description && <Text style={styles.text}>{report.description}</Text>}
        {report.decisions?.map((decision, index) => <View key={`${decision.at}:${index}`} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingTop: 8, gap: 3 }}>
          <Text style={styles.heading}>{outcomes[decision.outcome] || 'Başvuru kararı'}</Text>
          <Text style={styles.muted}>{[noticeDate(decision.at), decision.action === 'notice' ? 'Uyarı gönderildi' : ''].filter(Boolean).join(' · ')}</Text>
          {!!decision.rationale && <Text style={styles.text}>{decision.rationale}</Text>}
        </View>)}
        {report.reason === 'telif_ihlali' && <>
          <Field label="Ek bilgi veya itiraz gerekçesi" multiline value={text} onChangeText={setText}/>
          <Button secondary title="Ek bilgi gönder" busy={action.busy} disabled={!text.trim() || !['awaiting_information', 'appeal_review'].includes(report.stage || '')} onPress={() => submit('information')}/>
          <Button secondary title="Karara itiraz et" busy={action.busy} disabled={!text.trim() || !report.canAppeal} onPress={() => submit('appeal')}/>
        </>}
      </View>}
      <ErrorBox error={action.error}/>
    </>}
    <View style={styles.row}>
      <Button secondary title="Bildirimlerim" onPress={() => setDecisions(false)}/>
      <Button secondary title="İçeriklerime ilişkin kararlar" onPress={() => setDecisions(true)}/>
    </View>
    <ErrorBox error={list.error} retry={list.reload}/>
    {list.data?.sikayetler.map(entry => <View key={entry._id} style={styles.card}>
      <Text style={styles.text}>{entry.description || 'İçeriğine ilişkin karar'}</Text>
      <Text style={styles.muted}>{stages[entry.stage || entry.status] || 'Başvuru durumu'}</Text>
      <Button secondary title="Dosyayı aç" onPress={() => { if (id !== entry._id) setText(''); setId(entry._id); }}/>
    </View>)}
    {list.data?.sikayetler.length === 0 && <Empty title="Henüz başvuru yok."/>}
  </Page>;
}

export default function Reports() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <MemberGate title="Başvurularım"><ReportsRoute key={id} initialId={id}/></MemberGate>;
}
