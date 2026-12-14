import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Switch, Text, View, useWindowDimensions } from 'react-native';
import { api } from '../../src/api';
import { MemberGate } from '../../src/components/MemberGate';
import { disablePush, enablePush, phoneNotificationStatus } from '../../src/push';
import { readRecentDiscussions, type DiscussionKind } from '../../src/recentDiscussions';
import { useSession } from '../../src/session';
import type { Work } from '../../src/types';
import { Button, ErrorBox, Field, Loading, Page, Segments, TextAction, Title, fonts, useAction, useUI } from '../../src/ui';
import { useResource } from '../../src/useResource';
import { workshopAnnouncementPreference } from '../../../shared/liveWritingOrganization.js';

type Preference = { kind: 'chapters' | DiscussionKind; id: string; title: string | null; subtitle?: string; enabled: boolean | null };
type Preferences = { items: Preference[]; recent: Preference[]; hasMore: boolean };
type Section = 'phone' | 'works' | 'threads';
const sections = [{ value: 'phone', label: 'Telefon' }, { value: 'works', label: 'Eserler' }, { value: 'threads', label: 'Sohbetler' }];
const workOptions = [{ value: null, label: 'Yazar takibine göre' }, { value: true, label: 'Açık' }, { value: false, label: 'Kapalı' }];

function PhoneNotifications() {
  const { colors, styles } = useUI();
  const [state, setState] = useState<Awaited<ReturnType<typeof phoneNotificationStatus>>>();
  const [checkError, setCheckError] = useState<unknown>();
  const action = useAction();
  const refresh = useCallback(async () => {
    try { setState(await phoneNotificationStatus()); setCheckError(null); }
    catch (error) { setCheckError(error); }
  }, []);
  useEffect(() => {
    void refresh();
    const listener = AppState.addEventListener('change', appState => { if (appState === 'active') void refresh(); });
    return () => listener.remove();
  }, [refresh]);
  const toggle = (value: boolean) => action.run(async () => {
    try { if (value) await enablePush(); else await disablePush(); }
    finally { await refresh(); }
  });
  const switchVisible = state === 'on' || state === 'off';
  return <>
    <View style={[layout.row, layout.divider, { borderColor: colors.divider }]}>
      <Ionicons name="phone-portrait-outline" size={20} color={colors.iconPrimary}/>
      <View style={layout.rowTitle}>
        <Text style={[styles.text, layout.name]}>Telefona gelen bildirimler</Text>
        {switchVisible && <Text style={[styles.muted, layout.detail, state === 'on' && { color: colors.accent }]}>{state === 'on' ? 'Açık' : 'Kapalı'}</Text>}
      </View>
      {switchVisible && <Switch accessibilityLabel="Telefona gelen bildirimler"
        value={state === 'on'} disabled={action.busy} onValueChange={toggle}
        trackColor={{ false: colors.inputBorder, true: colors.accent }} thumbColor={state === 'on' ? colors.onAccent : colors.surfaceRaised} ios_backgroundColor={colors.inputBorder}/>}
    </View>
    {state === 'unavailable' && <Text style={styles.muted}>Bu cihazda telefon bildirimleri kullanılamıyor.</Text>}
    {state === 'blocked' && <>
      <Text style={styles.muted}>Bildirim izni telefon ayarlarında kapalı.</Text>
      <TextAction title="Telefon ayarlarını aç" onPress={() => action.run(() => Linking.openSettings())}/>
    </>}
    {!state && !checkError && <Loading/>}
    <ErrorBox error={checkError} retry={refresh}/><ErrorBox error={action.error}/>
  </>;
}

function PreferenceRow({ item, discover = false, onChanged }: { item: Preference; discover?: boolean; onChanged: (enabled: boolean | null) => void }) {
  const { colors, styles } = useUI();
  const { width, fontScale } = useWindowDimensions();
  const [open, setOpen] = useState(false), [requested, setRequested] = useState(false);
  const path = `/notifications/preferences/${item.kind}/${encodeURIComponent(item.id)}`;
  const resource = useResource<{ enabled: boolean | null }>(discover && requested ? path : null);
  const action = useAction();
  const value = discover ? resource.data?.enabled : item.enabled;
  const title = item.title || 'Artık erişilemiyor';
  const workPreference = item.kind === 'chapters';
  const status = workPreference ? workOptions.find(option => option.value === value)?.label : value === false ? 'Sessizde' : 'Varsayılan';
  const detail = [item.subtitle, status].filter(Boolean).join(' · ');
  const inlineStatus = width / Math.max(1, fontScale) >= 280;
  const subtitle = inlineStatus || open ? item.subtitle : detail;
  const save = (enabled: boolean | null) => action.run(async () => {
    const data = await api<{ enabled: boolean | null }>(path, 'PUT', { enabled });
    resource.setData(data);
    setOpen(false);
    onChanged(enabled);
  });
  return <View style={[layout.divider, { borderColor: colors.divider }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={detail} aria-expanded={open} accessibilityState={{ expanded: open }}
      onPress={() => { setRequested(true); setOpen(expanded => !expanded); }} style={({ pressed }) => [layout.row, { backgroundColor: pressed ? colors.pressedSurface : 'transparent' }]}>
      <Ionicons name={workPreference ? 'book-outline' : value === false ? 'notifications-off-outline' : 'chatbubble-outline'} size={18} color={colors.iconSecondary}/>
      <View style={layout.rowTitle}>
        <Text style={[styles.text, layout.name]}>{title}</Text>
        {!!subtitle && <Text style={[styles.muted, layout.detail]}>{subtitle}</Text>}
      </View>
      {inlineStatus && !!status && !open && <Text style={[styles.muted, layout.detail, layout.status, value === true && { color: colors.accent }]}>{status}</Text>}
      <Ionicons name={open ? 'chevron-up-outline' : 'chevron-down-outline'} size={16} color={colors.iconSecondary}/>
    </Pressable>
    {open && <View style={layout.choices}>
      {resource.loading && value === undefined && <Loading/>}
      <ErrorBox error={resource.error} retry={resource.reload}/><ErrorBox error={action.error}/>
      {!item.title ? <TextAction title="Tercihi kaldır" disabled={action.busy} onPress={() => save(null)}/>
        : workPreference && value !== undefined ? <View accessibilityRole="radiogroup" accessibilityLabel={title}>
          {workOptions.map(option => {
            const selected = option.value === value;
            return <Pressable key={option.label} accessibilityRole="radio" aria-checked={selected} accessibilityState={{ checked: selected, disabled: action.busy }}
              style={({ pressed }) => [layout.option, { backgroundColor: pressed ? colors.pressedSurface : selected ? colors.selectedSurface : 'transparent' }]}
              disabled={action.busy} onPress={() => { if (selected) setOpen(false); else void save(option.value); }}>
              <Ionicons accessible={false} name={selected ? 'radio-button-on' : 'radio-button-off'} size={18} color={selected ? colors.accent : colors.iconSecondary}/>
              <Text style={[styles.text, layout.rowTitle, layout.name, !selected && { fontFamily: fonts.body }]}>{option.label}</Text>
            </Pressable>;
          })}
        </View> : !workPreference && <TextAction title={value === false ? 'Sessizden çıkar' : 'Sohbeti sessize al'}
          icon={value === false ? 'notifications-outline' : 'notifications-off-outline'} disabled={action.busy}
          onPress={() => save(value === false ? null : false)}/>}
    </View>}
  </View>;
}

function PreferencesPager({ page, hasMore, onPage }: { page: number; hasMore: boolean; onPage: (page: number) => void }) {
  const { styles } = useUI();
  if (page === 1 && !hasMore) return null;
  return <View style={styles.row}>
    <TextAction title="Önceki" disabled={page === 1} onPress={() => onPage(page - 1)}/>
    <TextAction title="Sonraki" disabled={!hasMore} onPress={() => onPage(page + 1)}/>
  </View>;
}

function WorkNotifications() {
  const { styles } = useUI();
  const [term, setTerm] = useState(''), [query, setQuery] = useState('');
  const [page, setPage] = useState(1), [searchPage, setSearchPage] = useState(1);
  const saved = useResource<Preferences>(`/notifications/preferences?section=works&page=${page}`);
  const search = useResource<{ items: Work[]; pagination: { totalPages: number } }>(
    query ? `/search/works?q=${encodeURIComponent(query)}&page=${searchPage}&limit=15` : null);
  const applySearch = () => {
    if (term.trim().length < 2) return;
    setSearchPage(1);
    setQuery(term.trim());
  };
  const refreshSaved = (enabled: boolean | null) => {
    if (enabled === null && page > 1 && saved.data?.items.length === 1) setPage(page - 1);
    else void saved.reload();
  };
  return <>
    <View style={layout.search}>
      <View style={{ flex: 1, minWidth: 120 }}>
        <Field label="Eser adı" placeholder="Bir eser ara…" value={term} onChangeText={setTerm} onSubmitEditing={applySearch} returnKeyType="search" maxLength={100} style={layout.searchInput}/>
      </View>
      <Button secondary title="Ara" style={{ minHeight: 44, borderRadius: 8, paddingVertical: 10 }} disabled={term.trim().length < 2} onPress={applySearch}/>
    </View>
    {!!query && <View style={{ alignItems: 'flex-end' }}><TextAction title="Aramayı temizle" onPress={() => { setTerm(''); setQuery(''); }}/></View>}
    {query ? <View>
      <ErrorBox error={search.error} retry={search.reload}/>{search.loading && !search.data && <Loading/>}
      {search.data?.items.length === 0 && <Text style={styles.muted}>Eser bulunamadı.</Text>}
      {search.data?.items.map(work => <PreferenceRow key={work._id} item={{ kind: 'chapters', id: work._id, title: work.title, subtitle: work.author?.kullaniciAdi, enabled: null }}
        discover onChanged={refreshSaved}/>)}
      <PreferencesPager page={searchPage} hasMore={searchPage < (search.data?.pagination.totalPages ?? 1)} onPage={setSearchPage}/>
    </View> : <View>
      <Text accessibilityRole="header" style={[styles.text, layout.heading]}>Eser tercihlerin</Text>
      <ErrorBox error={saved.error} retry={saved.reload}/>{saved.loading && !saved.data && <Loading/>}
      {saved.data?.items.length === 0 && <Text style={styles.muted}>Yeni bölüm bildirimleri yazar takibine göre gelir.</Text>}
      {saved.data?.items.map(item => <PreferenceRow key={item.id} item={item} onChanged={refreshSaved}/>)}
      <PreferencesPager page={page} hasMore={!!saved.data?.hasMore} onPage={setPage}/>
    </View>}
  </>;
}

function ThreadNotifications({ userId }: { userId: string }) {
  const { styles } = useUI();
  const [recent, setRecent] = useState<string[] | null>(null), [page, setPage] = useState(1);
  useFocusEffect(useCallback(() => {
    let active = true;
    void readRecentDiscussions(userId).then(items => { if (active) setRecent(items); }).catch(() => { if (active) setRecent([]); });
    return () => { active = false; };
  }, [userId]));
  const resource = useResource<Preferences>(recent && `/notifications/preferences?section=threads&page=${page}&recent=${encodeURIComponent(recent.join(','))}`);
  const refresh = (enabled: boolean | null) => {
    if (enabled === null && page > 1 && resource.data?.items.length === 1) setPage(page - 1);
    else void resource.reload();
  };
  return <>
    {resource.loading && !resource.data && <Loading/>}<ErrorBox error={resource.error} retry={resource.reload}/>
    {resource.data && <>
      <View>
        <Text accessibilityRole="header" style={[styles.text, layout.heading]}>Sessize alınanlar</Text>
        {resource.data.items.length === 0 && <Text style={styles.muted}>Sessize aldığın sohbet yok.</Text>}
        {resource.data.items.map(item => <PreferenceRow key={`${item.kind}:${item.id}`} item={item} onChanged={refresh}/>)}
        <PreferencesPager page={page} hasMore={resource.data.hasMore} onPage={setPage}/>
      </View>
      <View>
        <Text accessibilityRole="header" style={[styles.text, layout.heading]}>Son açtığın sohbetler</Text>
        {resource.data.recent.length === 0 && <Text style={styles.muted}>
          {resource.data.items.length ? 'Başka bir sohbet açtığında burada görünür.' : 'Açtığın sohbetler burada görünür.'}
        </Text>}
        {resource.data.recent.map(item => <PreferenceRow key={`${item.kind}:${item.id}`} item={item} onChanged={refresh}/>)}
      </View>
    </>}
  </>;
}

function SettingsContent({ userId }: { userId: string }) {
  const [section, setSection] = useState<Section>('phone');
  const { styles } = useUI();
  const action = useAction();
  const path = `/notifications/preferences/workshop/${workshopAnnouncementPreference}`;
  const workshop = useResource<{enabled:boolean}>(path);
  return <Page contentStyle={{ maxWidth: 600, paddingTop: 12, gap: 12 }}>
    <Title>Bildirim ayarları</Title>
    <View style={styles.row}><Text style={styles.text}>Birlikte Yazıyoruz genel duyuruları</Text>
      <Switch accessibilityLabel="Birlikte Yazıyoruz genel duyuruları" value={workshop.data?.enabled ?? false}
        disabled={action.busy || !workshop.data} onValueChange={enabled => void action.run(async () => {
          await api(path, 'PUT', { enabled }); await workshop.reload();
        })}/></View>
    <ErrorBox error={action.error || workshop.error}/>
    <Segments options={sections} value={section} onChange={value => setSection(value as Section)}/>
    {section === 'phone' ? <PhoneNotifications/> : section === 'works' ? <WorkNotifications/> : <ThreadNotifications userId={userId}/>}
  </Page>;
}

export default function NotificationSettings() {
  const { user } = useSession();
  return <MemberGate title="Bildirim ayarları" returnTo="/settings/notifications">
    {user && <SettingsContent key={user._id} userId={user._id}/>}
  </MemberGate>;
}

const layout = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 48, paddingVertical: 7 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth },
  rowTitle: { flex: 1, minWidth: 0 },
  name: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  detail: { fontSize: 12, lineHeight: 17 },
  status: { maxWidth: '32%', textAlign: 'right', fontFamily: fonts.medium },
  choices: { marginLeft: 27, paddingBottom: 6 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 44, paddingVertical: 6, paddingHorizontal: 8, borderRadius: 6 },
  search: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8 },
  searchInput: { minHeight: 44, paddingVertical: 8, borderRadius: 8 },
  heading: { fontFamily: fonts.semibold, lineHeight: 24, marginBottom: 3 },
});
