import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { liveWritingPath } from '../../../shared/liveWritingEvents.js';
import { archiveQuery, archiveRowKey, caseActions, type CasePage, type ModeratorPage, type WorkshopModerator } from '../../../shared/liveWritingArchiveAdmin';
import { api, message } from '../api';
import { Button, Field, SectionHeading, useUI } from '../ui';
import { ArchiveEntry } from './AdminLiveWritingArchive';
import { mobileLiveEventsPath } from './AdminLiveWritingForms';

export const moderatorWorkshopPath = `/moderator${liveWritingPath}`;
const permissions = { pause: 'Duraklatabilir', resume: 'Devam ettirebilir', extend: 'Ortak süreyi uzatabilir' } as const;
const keys = Object.keys(permissions) as (keyof typeof permissions)[];

export function AdminLiveWritingModerators({ id }: { id: string }) {
  const { styles } = useUI();
  const path = `${mobileLiveEventsPath}/${id}/moderators`;
  const [data, setData] = useState<ModeratorPage>();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<WorkshopModerator>();
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(next = 1, query = '') {
    setBusy(true); setError('');
    try { setData(await api<ModeratorPage>(`${path}?${archiveQuery({ page: next, search: query })}`)); setPage(next); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function change(action: 'assign' | 'revoke') {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      const { user, pause, resume, extend } = selected;
      await api(`${path}/${user}`, 'PATCH', { action, pause: !!pause, resume: !!resume, extend: !!extend, reason });
      setSelected(undefined); setReason('');
      await load(page);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  function choose(row: WorkshopModerator) { setSelected(row); setReason(''); }
  return <View style={styles.card}>
    <SectionHeading title="Etkinlik moderatörleri"/>
    {!data && <Button secondary title="Moderatörleri yönet" disabled={busy} onPress={() => void load()}/>}
    {!!error && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
    {data && <>
      <Field label="Moderatör kullanıcı adı" maxLength={64} value={search} onChangeText={setSearch}/>
      <Button secondary title="Moderatör ara" disabled={busy || !search.trim()} onPress={() => void load(1, search)}/>
      {data.candidates.map(row => <Button secondary key={row.user} disabled={busy} title={`${row.username ?? row.user} · seç`}
        onPress={() => choose(data.items.find(item => item.user === row.user) ?? row)}/>)}
      {data.items.map(row => <ArchiveEntry key={row.user} record={{ username: row.username ?? row.user }}>
        <Text style={styles.muted}>{row.active ? 'Etkin atama' : 'Genel moderatör yetkisi yok'} · {keys.filter(key => row[key]).map(key => permissions[key]).join(', ') || 'Standart yetkiler'}</Text>
        <Button secondary title="Yetkileri düzenle" disabled={busy} onPress={() => choose(row)}/>
      </ArchiveEntry>)}
      {selected && <View style={styles.card}>
        <SectionHeading title="Moderatör yetkileri" detail={selected.username ?? selected.user}/>
        {keys.map(key => <View key={key} style={styles.row}><Text style={styles.text}>{permissions[key]}</Text>
          <Switch accessibilityLabel={permissions[key]} value={!!selected[key]} onValueChange={value => setSelected({ ...selected, [key]: value })}/></View>)}
        <Field label="İşlem gerekçesi" value={reason} onChangeText={setReason} maxLength={500}/>
        <Button secondary title="Atamayı ve yetkileri kaydet" disabled={busy || !reason.trim()} onPress={() => void change('assign')}/>
        {data.items.some(row => row.user === selected.user) && <Button secondary title="Atamayı kaldır" disabled={busy || !reason.trim()} onPress={() => void change('revoke')}/>}
      </View>}
      {page > 1 && <Button secondary title="Önceki sayfa" disabled={busy} onPress={() => void load(page - 1)}/>}
      {!!data.nextPage && <Button secondary title="Sonraki sayfa" disabled={busy} onPress={() => void load(data.nextPage)}/>}
    </>}
  </View>;
}

export function LiveWritingCases({ id, admin = false, changed }: { id: string; admin?: boolean; changed?: () => void }) {
  const { styles } = useUI();
  const path = admin ? `${mobileLiveEventsPath}/${id}/moderation-cases` : `${moderatorWorkshopPath}/${id}`;
  const [view, setView] = useState('cases');
  const [data, setData] = useState<CasePage>();
  const [page, setPage] = useState(1);
  const [assignment, setAssignment] = useState<string>();
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(nextView = view, nextPage = 1, nextAssignment?: string) {
    setBusy(true); setError('');
    try {
      setData(await api<CasePage>(`${path}?${archiveQuery({ page: nextPage, view: nextView, assignment: nextAssignment })}`));
      setAssignment(nextAssignment); setView(nextView); setPage(nextPage);
    } catch (cause) { setData(undefined); setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function act(action: string, target?: string) {
    setBusy(true); setError('');
    try {
      if (target) {
        await api(`${path}${admin ? '' : '/cases'}/${target}`, 'POST', { action, reason });
        await load('cases', 1, target);
        if (action === 'accept') changed?.();
      } else {
        await api(`${path}/timeline`, 'PATCH', { action, reason, revision: data?.revision, ...(action === 'extend' && { minutes: Number(minutes) }) });
        await load(view, page, assignment);
      }
      setReason('');
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  const item = data?.item;
  const actions = item?.status === 'open' ? ['claim'] : item?.status === 'reviewing' && (item.claimedByMe || admin)
    ? item.textOnly ? ['note', ...(admin ? ['reject'] : [])]
      : ['note', ...(item.feedback && !item.hidden ? ['hide'] : []), ...(item.lateFeedback && !item.lateHidden ? ['hide_late'] : []), ...(item.recordedAt && !item.invalid ? ['propose'] : [])]
    : item?.status === 'proposed' && admin ? ['accept','reject'] : [];
  return <View style={styles.card}>
    <SectionHeading title="Moderasyon vakaları"/>
    {!data && <Button secondary title="Vakaları yükle" disabled={busy} onPress={() => void load('cases')}/>}
    {!!error && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
    {data && <>
      <Text style={styles.muted}>{data.name} · {data.assigned} atama · {data.incomplete} eksik</Text>
      {!admin && <Text style={styles.text}>{data.stats.map(row => `${row._id} ${row.count}`).join(' · ')}</Text>}
      <View style={styles.row}>
        <Button secondary title="Vaka listesi" disabled={busy} onPress={() => void load('cases')}/>
        <Button secondary title="Anonim atamalar" disabled={busy} onPress={() => void load('assignments')}/>
        <Button secondary title="İnceleme işaretleri" disabled={busy} onPress={() => void load('suspicious')}/>
        {!admin && <Button secondary title="Anonim teslim durumları" disabled={busy} onPress={() => void load('participants')}/>}
      </View>
      <Field label="İşlem gerekçesi" value={reason} onChangeText={setReason} maxLength={500} multiline/>
      {!admin && <View style={styles.row}>
        {data.actions.includes('extend') && <Field label="Uzatma (dakika)" keyboardType="number-pad" value={minutes} onChangeText={setMinutes}/>}
        {[...data.actions, 'technical'].map(action => <Button secondary key={action} title={caseActions[action] ?? action} disabled={busy || !reason.trim()} onPress={() => void act(action)}/>)}
      </View>}
      {item && <ArchiveEntry record={item}>
        <SectionHeading title="Vaka ayrıntısı"/>
        {!!item.feedback && <Text style={styles.text}>{item.feedback}</Text>}
        {!!item.text && <Text style={styles.text}>{item.text}</Text>}
        {!!item.lateFeedback && <Text style={styles.text}>Geç · {item.lateFeedback}</Text>}
        {item.reports?.map((report, index) => <ArchiveEntry key={archiveRowKey(report, index)} record={report}/>)}
        {item.history?.map((entry, index) => <ArchiveEntry key={archiveRowKey(entry, index)} record={entry}/>)}
        <View style={styles.row}>{[...actions, ...(admin && item.hidden ? ['restore'] : []), ...(admin && item.lateHidden ? ['restore_late'] : [])].map(action => <Button secondary key={action} title={action === 'reject' && item.textOnly ? 'Metin bildirimini kapat' : caseActions[action] ?? action} disabled={busy || !reason.trim()}
          onPress={() => void act(action, item.assignment)}/>)}</View>
      </ArchiveEntry>}
      {data.items?.length === 0 && <Text style={styles.muted}>Bu kapsamda kayıt bulunamadı.</Text>}
      {data.items?.map((row, index) => <ArchiveEntry key={archiveRowKey(row, index)} record={row}>
        {view === 'cases' && <Button secondary title="Vakayı aç" disabled={busy} onPress={() => void load('cases', 1, row.assignment)}/>}
        {['assignments','suspicious'].includes(view) && <Button secondary title="Vaka aç" disabled={busy || !reason.trim()} onPress={() => void act('open', row.assignment)}/>}
      </ArchiveEntry>)}
      {page > 1 && <Button secondary title="Önceki sayfa" disabled={busy} onPress={() => void load(view, page - 1)}/>}
      {!!data.nextPage && <Button secondary title="Sonraki sayfa" disabled={busy} onPress={() => void load(view, data.nextPage)}/>}
    </>}
  </View>;
}
