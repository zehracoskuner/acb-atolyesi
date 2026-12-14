import { useState } from 'react';
import { Text, View } from 'react-native';
import { meetupBetaPending, meetupBetaSummary } from '../../../shared/liveWritingAdmin';
import type { MeetupBetaPolicy } from '../../../shared/liveWritingOrganization.js';
import { api } from '../api';
import { Button, ErrorBox, Field, SectionHeading, useUI } from '../ui';
import { useResource } from '../useResource';
import { AdminLoadState, useAdminAction } from './AdminShared';
import { mobileLiveEventsPath } from './AdminLiveWritingForms';

const path = `${mobileLiveEventsPath}/meetup-beta`;

export default function AdminLiveWritingBeta() {
  const { styles } = useUI();
  const resource = useResource<MeetupBetaPolicy>(path);
  const policy = resource.data;
  const action = useAdminAction();
  const [form, setForm] = useState<{ target:string; revision:number; reason:string }>();
  const [historyOpen, setHistoryOpen] = useState(false);
  return <View style={styles.card}>
    <SectionHeading title="Birlikte Yazıyoruz beta hedefi"/>
    <Button secondary title="Beta durumunu yenile" disabled={action.busy} onPress={resource.reload}/>
    <AdminLoadState {...resource}/>
    {policy && <>
      <Text style={styles.text} accessibilityLiveRegion="polite">{meetupBetaSummary(policy)}</Text>
      {policy.remaining === 0 && policy.completed < policy.target && <Text style={styles.muted}>{meetupBetaPending}</Text>}
      {!form && <Button secondary title="Beta hedefini artır" onPress={() => setForm({
        target: String(policy.target + 1), revision: policy.revision, reason: '',
      })}/>}
      {!!policy.history?.length && <Button secondary title={historyOpen ? 'Hedef değişikliklerini kapat' : 'Beta hedefi değişiklikleri'}
        onPress={() => setHistoryOpen(!historyOpen)}/>}
      {historyOpen && policy.history?.map(entry => <Text key={entry.target} style={styles.muted}>
        {entry.previousTarget} → {entry.target} · {entry.reason}
      </Text>)}
    </>}
    {form && <>
      <Field label="Yeni beta hedefi" value={form.target} keyboardType="number-pad" editable={!action.busy}
        onChangeText={target => setForm({ ...form, target })}/>
      <Field label="Hedef artışı gerekçesi" value={form.reason} maxLength={500} multiline editable={!action.busy}
        onChangeText={reason => setForm({ ...form, reason })}/>
      <View style={styles.row}>
        <Button secondary title="Vazgeç" disabled={action.busy} onPress={() => { setForm(undefined); resource.reload(); }}/>
        <Button title="Yeni beta hedefini kaydet" busy={action.busy}
          disabled={!form.reason.trim() || !Number.isSafeInteger(Number(form.target)) || Number(form.target) <= (policy?.target ?? 0)}
          onPress={() => void action.run(async () => {
            await api(path, 'PATCH', { ...form, target: Number(form.target) });
            setForm(undefined);
            resource.reload();
          })}/>
      </View>
    </>}
    <ErrorBox error={action.error}/>
  </View>;
}
