import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { api } from '../api';
import { useSession } from '../session';
import { useResource } from '../useResource';
import { Button, Chip, ErrorBox, Field, SearchField, TextAction, useUI } from '../ui';
import { AdminChapterPreview, AdminEntry, AdminLoadState, AdminPager, AdminRefresh, useAdminAction, type AdminChapterContent, type AdminPageMeta } from './AdminShared';

type Person = { _id: string; kullaniciAdi?: string; email?: string };
const roles = { user: 'Üye', moderator: 'Moderatör', admin: 'Yönetici', banned: 'Askıda' } as const;
const restrictions = { comment: 'Yorum', content: 'İçerik', full: 'Hesap' } as const;
type Restriction = keyof typeof restrictions;
type AdminUser = Person & { role?: keyof typeof roles; commentBanned?: boolean; contentBanned?: boolean };
const workStates = { published: 'Yayında', archived: 'Arşivde', pending_review: 'İncelemede', rejected: 'Reddedildi', draft: 'Taslak' } as const;
type AdminWork = { _id: string; title: string; status: keyof typeof workStates; featured?: boolean; bolumSayisi: number; user?: Person | null };
type ReviewChapter = AdminChapterContent & { _id: string; title: string; revision: number; work?: { title: string; user?: Person | null } | null };

function searchParam(value: string) {
  // These endpoints accept a regex pattern. Search for the entered text literally.
  return encodeURIComponent(value.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

export function AdminUsers() {
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState('');
  const users = useResource<{ kullanicilar: AdminUser[]; meta: AdminPageMeta }>(`/admin/users?sayfa=${page}&limit=10&ara=${searchParam(query)}`);
  function go(next: number) { setPage(next); setOpen(''); }
  return <>
    <SearchField value={query} onChangeText={value => { setQuery(value); go(1); }} placeholder="Kullanıcı adı veya e-posta"/>
    <AdminRefresh onPress={users.reload} busy={users.loading}/>
    <AdminLoadState {...users} empty={users.data?.kullanicilar.length === 0 ? 'Kullanıcı bulunamadı.' : undefined}/>
    <View>
      {users.data?.kullanicilar.map(item => <AdminEntry key={item._id} title={item.kullaniciAdi || 'Kullanıcı'} detail={item.email}>
        <TextAction title={open === item._id ? 'Kapat' : 'Hesap işlemleri'} onPress={() => setOpen(open === item._id ? '' : item._id)}/>
        {open === item._id && <UserActions item={item} refresh={users.reload}/>}
      </AdminEntry>)}
    </View>
    <AdminPager page={page} pages={users.data?.meta.toplamSayfa ?? 0} busy={users.loading} change={go}/>
  </>;
}

function UserActions({ item, refresh }: { item: AdminUser; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const { user } = useSession();
  const action = useAdminAction();
  const [kind, setKind] = useState<Restriction>('comment');
  const [reason, setReason] = useState('');
  const own = item._id === user?._id;
  const path = `/admin/users/${item._id}`;
  const save = async (suffix: string, body: unknown) => {
    await api(`${path}/${suffix}`, 'PATCH', body);
    setReason('');
    await refresh();
  };
  const active = kind === 'full' ? item.role === 'banned' : kind === 'comment' ? item.commentBanned : item.contentBanned;
  return <>
    <Text style={styles.muted}>Rol · {roles[item.role || 'user']}</Text>
    <TextAction title="Profili aç" onPress={() => router.push(`/profile/${item._id}`)}/>
    {!own && item.role !== 'banned' && <>
      <Text style={styles.text}>Rolü değiştir</Text>
      <View style={styles.row}>
        {(['user', 'moderator', 'admin'] as const).map(role => <Chip key={role} title={roles[role]} selected={item.role === role}
          disabled={action.busy || (item.role || 'user') === role} onPress={() => action.confirm('Rol değişsin mi?', `${item.kullaniciAdi || 'Kullanıcı'} · ${roles[role]}`, () => save('rol', { rol: role }))}/>)}
      </View>
    </>}
    {!own && item.role !== 'admin' && <>
      <Text style={styles.text}>Kısıtlamalar</Text>
      <View style={styles.row}>
        {(['comment', 'content', 'full'] as const).map(type => <Chip key={type} title={restrictions[type]} selected={type === kind} disabled={action.busy} onPress={() => setKind(type)}/>)}
      </View>
      {!active && <Field label="Gerekçe" value={reason} multiline maxLength={1000} editable={!action.busy} onChangeText={setReason}/>}
      <Button secondary title={active ? 'Kısıtlamayı kaldır' : 'Kısıtla'} busy={action.busy} disabled={!active && !reason.trim()}
        onPress={() => action.confirm(active ? 'Kısıtlama kaldırılsın mı?' : 'Kısıtlama uygulansın mı?', `${item.kullaniciAdi || 'Kullanıcı'} · ${restrictions[kind]}`, () => save(active ? 'unban' : 'ban', { type: kind, ...(active ? {} : { reason: reason.trim() }) }))}/>
    </>}
    <ErrorBox error={action.error}/>
  </>;
}

export function AdminWorks() {
  const { styles } = useUI();
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<keyof typeof workStates>('published');
  const items = useResource<{ eserler: AdminWork[]; meta: AdminPageMeta }>(`/admin/stories?sayfa=${page}&limit=10&status=${status}&ara=${searchParam(query)}`);
  return <>
    <SearchField value={query} onChangeText={value => { setQuery(value); setPage(1); }} placeholder="Eser ara"/>
    <View style={styles.row}>
      {(Object.keys(workStates) as (keyof typeof workStates)[]).map(state => <Chip key={state} title={workStates[state]} selected={status === state} onPress={() => { setStatus(state); setPage(1); }}/>) }
    </View>
    <AdminRefresh onPress={items.reload} busy={items.loading}/>
    <AdminLoadState {...items} empty={items.data?.eserler.length === 0 ? 'Eser bulunamadı.' : undefined}/>
    <View>{items.data?.eserler.map(item => <WorkEntry key={item._id} item={item} refresh={items.reload}/>)}</View>
    <AdminPager page={page} pages={items.data?.meta.toplamSayfa ?? 0} busy={items.loading} change={setPage}/>
  </>;
}

function WorkEntry({ item, refresh }: { item: AdminWork; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const action = useAdminAction();
  return <AdminEntry title={item.title} detail={[item.user?.kullaniciAdi, workStates[item.status], `${item.bolumSayisi} bölüm`].filter(Boolean).join(' · ')}>
    {item.status === 'published' && <View style={styles.row}>
      <TextAction title="Eseri aç" disabled={action.busy} onPress={() => router.push(`/work/${item._id}`)}/>
      <TextAction title={item.featured ? 'Öne çıkarmayı kaldır' : 'Öne çıkar'} disabled={action.busy} onPress={() => action.run(async () => {
        await api(`/admin/stories/${item._id}/feature`, 'PUT', { featured: !item.featured });
        await refresh();
      })}/>
      <TextAction title="Yayından kaldır" disabled={action.busy} onPress={() => action.confirm('Eser yayından kaldırılsın mı?', `${item.title} ve yayındaki bölümleri taslağa alınacak.`, async () => {
        await api(`/admin/stories/${item._id}/unpublish`, 'PUT');
        await refresh();
      })}/>
    </View>}
    <ErrorBox error={action.error}/>
  </AdminEntry>;
}

export function AdminReview() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState('');
  const queue = useResource<{ bolumler: ReviewChapter[]; meta: AdminPageMeta }>(`/admin/review-queue?sayfa=${page}&limit=5`);
  return <>
    <AdminRefresh onPress={queue.reload} busy={queue.loading}/>
    <AdminLoadState {...queue} empty={queue.data?.bolumler.length === 0 ? 'Onay bekleyen bölüm yok.' : undefined}/>
    <View>{queue.data?.bolumler.map(item => <AdminEntry key={item._id} title={item.title} detail={[item.work?.title, item.work?.user?.kullaniciAdi].filter(Boolean).join(' · ')}>
      <TextAction title={open === item._id ? 'Kapat' : 'Bölümü incele'} onPress={() => setOpen(open === item._id ? '' : item._id)}/>
      {open === item._id && <ChapterReview key={item.revision} item={item} refresh={queue.reload}/>}
    </AdminEntry>)}</View>
    <AdminPager page={page} pages={queue.data?.meta.toplamSayfa ?? 0} busy={queue.loading} change={next => { setOpen(''); setPage(next); }}/>
  </>;
}

function ChapterReview({ item, refresh }: { item: ReviewChapter; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const { user } = useSession();
  const action = useAdminAction();
  const [reason, setReason] = useState('');
  const canReview = !!item.work?.user?._id && item.work.user._id !== user?._id && Number.isInteger(item.revision);
  const review = (decision: 'approve' | 'reject') => action.confirm(decision === 'approve' ? 'Bölüm yayımlansın mı?' : 'Bölüm reddedilsin mi?', item.title, async () => {
    await api(`/admin/review/${item._id}/${decision}`, 'PUT', { expectedRevision: item.revision, reason: reason.trim() });
    await refresh();
  });
  return <>
    <AdminChapterPreview item={{ content: item.content, media: item.media }}/>
    {canReview ? <>
      <Field label="Gerekçe" value={reason} multiline maxLength={4000} editable={!action.busy} onChangeText={setReason}/>
      <View style={styles.row}>
        <Button title="Yayımla" busy={action.busy} disabled={!reason.trim()} onPress={() => review('approve')}/>
        <Button secondary title="Reddet" busy={action.busy} disabled={!reason.trim()} onPress={() => review('reject')}/>
      </View>
    </> : <Text style={styles.muted}>Bu bölümde karar veremezsin.</Text>}
    <ErrorBox error={action.error}/>
  </>;
}
