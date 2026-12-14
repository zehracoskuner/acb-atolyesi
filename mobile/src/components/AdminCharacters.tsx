import { useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../api';
import { budgetAmount, budgetInput, parseBudgetCents } from '../adminBudget';
import { useResource } from '../useResource';
import { Button, Chip, ErrorBox, Field, TextAction, useUI } from '../ui';
import { AdminEntry, AdminLoadState, AdminPager, AdminRefresh, characterAdminPath, useAdminAction, type ItemPage } from './AdminShared';

type Budget = { month: string; limitCents: number; bufferCents: number; spentMicros: number; reservedMicros: number; unknownMicros: number; stopped: boolean };
const tabs = { budget: 'Bütçe', profiles: 'Hesaplar', applications: 'Başvurular', jobs: 'Görevler', usage: 'Harcamalar' } as const;
const activities = { active: 'Aktif', paused: 'Duraklatıldı', archived: 'Arşivde' } as const;
const applications = { pending: 'Bekliyor', approved: 'Onaylandı', rejected: 'Reddedildi', withdrawn: 'Geri çekildi' } as const;
const taskNames: Record<string, string> = { initial: 'Kapsamlı analiz', chapter: 'Bölüm analizi', post: 'Gönderi', interaction: 'Etkileşim' };
const jobStates: Record<string, string> = { queued: 'Sırada', running: 'Çalışıyor', completed: 'Tamamlandı', failed: 'Başarısız', skipped: 'Atlandı' };
const usageStates: Record<string, string> = { reserved: 'Ayrıldı', success: 'Tamamlandı', no_action: 'İşlem yok', failed: 'Başarısız', unknown: 'Belirsiz' };
type CharacterName = { characterName: string; displayName?: string };
type CharacterAccount = CharacterName & { _id: string; status: keyof typeof activities; aiState: 'pending_setup' | 'ready';
  user?: { _id: string; kullaniciAdi?: string } | null; work?: { title: string } | null };
type Application = { _id: string; characterName: string; status: keyof typeof applications; work?: { title: string } | null;
  author?: { kullaniciAdi: string } | null; updatedAt?: string; username?: string; authorConsentAt?: string; consentWithdrawnAt?: string; reviewNote?: string };
type Activity = { _id: string; profile?: CharacterName | null; task: string; state?: string; status?: string; outcome?: string;
  costMicros?: number; reservedMicros?: number; model?: string; createdAt?: string };

export function AdminCharacters() {
  const { styles } = useUI();
  const [tab, setTab] = useState<keyof typeof tabs>('budget');
  return <>
    <View style={styles.row}>{(Object.keys(tabs) as (keyof typeof tabs)[]).map(id => <Chip key={id} title={tabs[id]} selected={tab === id} onPress={() => setTab(id)}/>)}</View>
    {tab === 'budget' ? <CharacterBudget/> : tab === 'profiles' ? <CharacterAccounts/>
      : tab === 'applications' ? <CharacterApplications/> : <CharacterActivity key={tab} view={tab}/>}
  </>;
}

function CharacterBudget() {
  const resource = useResource<Budget>(`${characterAdminPath}/ai/budget`);
  const data = resource.data;
  return <>
    <AdminRefresh busy={resource.loading} onPress={resource.reload}/>
    <AdminLoadState {...resource}/>
    {data && <BudgetForm data={data} saved={async budget => {
      resource.setData(budget);
      await resource.reload();
    }}/>}
  </>;
}

function BudgetForm({ data, saved }: { data: Budget; saved: (budget: Budget) => Promise<void> }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [limit, setLimit] = useState<string | null>(null);
  const [buffer, setBuffer] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const limitCents = limit === null ? data.limitCents : parseBudgetCents(limit);
  const bufferCents = buffer === null ? data.bufferCents : parseBudgetCents(buffer);
  const invalid = limitCents === null || bufferCents === null || bufferCents > limitCents;
  const changed = limitCents !== data.limitCents || bufferCents !== data.bufferCents;
  return <View style={{ gap: 12 }}>
    <Text style={styles.heading}>Aylık bütçe</Text>
    <Text style={styles.muted}>{new Date(`${data.month}-01T12:00:00Z`).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' })}</Text>
    <Text style={styles.text}>Harcanan {budgetAmount(data.spentMicros)}</Text>
    <Text style={styles.text}>Ayrılan {budgetAmount(data.reservedMicros)}</Text>
    <Text style={styles.text}>Kesinleşmeyen {budgetAmount(data.unknownMicros)}</Text>
    {data.stopped && <Text accessibilityLiveRegion="polite" style={styles.text}>Bütçe nedeniyle çağrılar durdu.</Text>}
    <Field label="Aylık limit (USD)" value={limit ?? budgetInput(data.limitCents)} onChangeText={value => { setLimit(value); setNotice(''); }} keyboardType="decimal-pad" maxLength={10} editable={!action.busy}/>
    <Field label="Güvenlik payı (USD)" value={buffer ?? budgetInput(data.bufferCents)} onChangeText={value => { setBuffer(value); setNotice(''); }} keyboardType="decimal-pad" maxLength={10} editable={!action.busy}/>
    {invalid && <Text accessibilityLiveRegion="polite" style={styles.muted}>{limitCents === null || bufferCents === null ? 'Tutarı en fazla iki ondalık basamakla gir.' : 'Güvenlik payı limiti aşamaz.'}</Text>}
    <Button title="Bütçeyi kaydet" busy={action.busy} disabled={invalid || !changed} onPress={() => action.run(async () => {
      if (limitCents === null || bufferCents === null || bufferCents > limitCents) return;
      const budget = await api<Budget>(`${characterAdminPath}/ai/budget`, 'PATCH', { limitCents, bufferCents });
      await saved(budget);
      setLimit(null); setBuffer(null); setNotice('Bütçe kaydedildi.');
    })}/>
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.muted}>{notice}</Text>}
    <ErrorBox error={action.error}/>
  </View>;
}

function CharacterAccounts() {
  const [page, setPage] = useState(1);
  const resource = useResource<ItemPage<CharacterAccount>>(`${characterAdminPath}/profiles?page=${page}&limit=10`);
  return <>
    <AdminRefresh busy={resource.loading} onPress={resource.reload}/>
    <AdminLoadState {...resource} empty={resource.data?.items.length === 0 ? 'Karakter hesabı yok.' : undefined}/>
    <View>{resource.data?.items.map(item => <CharacterAccountRow key={item._id} item={item} refresh={resource.reload}/>)}</View>
    <AdminPager page={page} pages={resource.data?.pagination.totalPages ?? 0} busy={resource.loading} change={setPage}/>
  </>;
}

function CharacterAccountRow({ item, refresh }: { item: CharacterAccount; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const name = item.displayName || item.characterName;
  const userId = item.user?._id;
  const update = (status: keyof typeof activities) => action.confirm('Karakterin durumu değişsin mi?', `${name} · ${activities[status]}`, async () => {
    if (!userId) return;
    await api(`${characterAdminPath}/profiles/${userId}/activity`, 'PATCH', { status });
    await refresh();
  });
  return <AdminEntry title={name} detail={[item.user?.kullaniciAdi, item.work?.title, activities[item.status], item.aiState === 'ready' ? 'Analiz hazır' : 'Analiz bekliyor'].filter(Boolean).join(' · ')}>
    {!!userId && <View style={styles.row}>
      <TextAction title={item.status === 'active' ? 'Duraklat' : 'Etkinleştir'} disabled={action.busy} onPress={() => update(item.status === 'active' ? 'paused' : 'active')}/>
      {item.status !== 'archived' && <TextAction title="Arşivle" disabled={action.busy} onPress={() => update('archived')}/>}
    </View>}
    <ErrorBox error={action.error}/>
  </AdminEntry>;
}

function CharacterApplications() {
  const { styles } = useUI();
  const [status, setStatus] = useState<keyof typeof applications>('pending');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState('');
  const resource = useResource<ItemPage<Application>>(`${characterAdminPath}/applications?status=${status}&page=${page}&limit=10`);
  const go = (next: number) => { setOpen(''); setPage(next); };
  return <>
    <View style={styles.row}>{(Object.keys(applications) as (keyof typeof applications)[]).map(key => <Chip key={key} title={applications[key]} selected={status === key} onPress={() => { setStatus(key); go(1); }}/>)}</View>
    <AdminRefresh busy={resource.loading} onPress={resource.reload}/>
    <AdminLoadState {...resource} empty={resource.data?.items.length === 0 ? 'Başvuru yok.' : undefined}/>
    <View>{resource.data?.items.map(item => <AdminEntry key={item._id} title={item.characterName} detail={[item.author?.kullaniciAdi, item.work?.title].filter(Boolean).join(' · ')}>
      <TextAction title={open === item._id ? 'Kapat' : 'Başvuruyu aç'} onPress={() => setOpen(open === item._id ? '' : item._id)}/>
      {open === item._id && <ApplicationReview id={item._id} refresh={resource.reload}/>}
    </AdminEntry>)}</View>
    <AdminPager page={page} pages={resource.data?.pagination.totalPages ?? 0} busy={resource.loading} change={go}/>
  </>;
}

function ApplicationReview({ id, refresh }: { id: string; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const resource = useResource<{ item: Application }>(`${characterAdminPath}/applications/${id}`);
  const action = useAdminAction();
  const [note, setNote] = useState('');
  const item = resource.data?.item;
  const decide = (decision: 'approved' | 'rejected') => action.confirm(decision === 'approved' ? 'Başvuru onaylansın mı?' : 'Başvuru reddedilsin mi?', item?.characterName || '', async () => {
    if (!item?.updatedAt) return;
    await api(`${characterAdminPath}/applications/${id}/review`, 'POST', { decision, note: note.trim(), expectedUpdatedAt: item.updatedAt });
    setNote('');
    await resource.reload();
    await refresh();
  });
  return <>
    <AdminLoadState {...resource}/>
    {item && <>
      <Text style={styles.muted}>{applications[item.status]}{item.username ? ` · @${item.username}` : ''}</Text>
      {!!item.reviewNote && <Text style={styles.text}>{item.reviewNote}</Text>}
      {item.status === 'pending' && !!item.updatedAt && <>
        <Field label="İnceleme notu" value={note} multiline maxLength={500} editable={!action.busy} onChangeText={setNote}/>
        <View style={styles.row}>
          <Button title="Onayla" busy={action.busy} disabled={!item.authorConsentAt || !!item.consentWithdrawnAt} onPress={() => decide('approved')}/>
          <Button secondary title="Reddet" busy={action.busy} disabled={!note.trim()} onPress={() => decide('rejected')}/>
        </View>
      </>}
    </>}
    <ErrorBox error={action.error}/>
  </>;
}

function CharacterActivity({ view }: { view: 'jobs' | 'usage' }) {
  const [page, setPage] = useState(1);
  const resource = useResource<ItemPage<Activity>>(`${characterAdminPath}/ai/${view}?page=${page}&limit=10`);
  return <>
    <AdminRefresh busy={resource.loading} onPress={resource.reload}/>
    <AdminLoadState {...resource} empty={resource.data?.items.length === 0 ? 'Kayıt yok.' : undefined}/>
    <View>{resource.data?.items.map(item => {
      const status = item.state ? jobStates[item.state] : item.status ? usageStates[item.status] : '';
      const cost = typeof item.costMicros === 'number' ? budgetAmount(item.costMicros) : typeof item.reservedMicros === 'number' ? `Ayrılan ${budgetAmount(item.reservedMicros)}` : '';
      return <AdminEntry key={item._id} title={item.profile?.displayName || item.profile?.characterName || 'Karakter'}
        detail={[taskNames[item.task] || item.task, status, item.model, cost, item.createdAt && new Date(item.createdAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }), item.state === 'failed' && item.outcome].filter(Boolean).join(' · ')}/>;
    })}</View>
    <AdminPager page={page} pages={resource.data?.pagination.totalPages ?? 0} busy={resource.loading} change={setPage}/>
  </>;
}
