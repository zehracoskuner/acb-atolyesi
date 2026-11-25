import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../session';
import { useResource } from '../useResource';
import { api } from '../api';
import type { FictionalCharacter, User } from '../types';
import { Avatar, Button, Empty, ErrorBox, Page, IconButton, TextAction, Title, fonts, useAction, useUI } from '../ui';
import { profileSection, profileSections, safeWebsite, type ProfileSection } from '../profile';
import { ProfileLogs, ProfileWorks, ProfileLists, ProfileQuotes, ProfileLibrary, ResourceState } from './ProfileTabs';
import { BookCover } from './BookCover';
type Profile = User & { followers?: string[]; following?: string[]; followerCount?: number; followingCount?: number; workCount?: number; isFollowedByMe?: boolean;
  fictionalCharacter?: FictionalCharacter; isBlockedByMe?: boolean; blockedCharacterCount?: number; postCount?: number };
type ProfileData = { user: Profile; stats?: { totalWorks: number; totalWords: number; totalViews: number } };
type Connection = Pick<Profile, '_id' | 'kullaniciAdi' | 'avatarUrl' | 'fictionalCharacter'>;
const connectionTitles = { followers: 'Takipçiler', following: 'Takip edilenler', blocked: 'Engellenen karakterler' } as const;
function Biography({ text }: { text: string }) {
  const { styles } = useUI(); const [open, setOpen] = useState(false); const [overflows, setOverflows] = useState(false);
  return <><View><Text aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" onTextLayout={event => setOverflows(event.nativeEvent.lines.length > 3)} style={[styles.text, { position: 'absolute', opacity: 0, width: '100%' }]}>{text}</Text><Text selectable numberOfLines={open ? undefined : 3} style={styles.text}>{text}</Text></View>{(overflows || text.length > 140 || text.split('\n').length > 3) && <TextAction title={open ? 'Daha az göster' : 'Devamını göster'} onPress={() => setOpen(!open)}/>}</>;
}
function Person({ person, close }: { person: Connection; close: () => void }) {
  const { styles } = useUI();
  const character = person.fictionalCharacter;
  const name = character?.name || person.kullaniciAdi;
  return <View style={styles.row}><Avatar name={name} uri={person.avatarUrl}/>
    <View style={{ flex: 1 }}><TextAction title={name} onPress={() => { close(); router.push(`/profile/${person._id}`); }}/>
      {character && <Text style={styles.muted}>@{person.kullaniciAdi} · Kurgusal karakter</Text>}
    </View>
  </View>;
}
function CharacterWork({ work }: { work: NonNullable<FictionalCharacter['work']> }) {
  const { styles } = useUI();
  return <Pressable accessibilityRole="button" style={styles.row} onPress={() => router.push(`/work/${work._id}`)}>
    <BookCover work={{ ...work, coverImage: work.coverImage ?? undefined, author: work.author ?? undefined }}/>
    <View style={{ flex: 1, gap: 6 }}><Text style={styles.muted}>Karakterin bağlı olduğu eser</Text>
      <Text style={styles.heading}>{work.title}</Text>
      <Text style={styles.muted}>{work.author?.kullaniciAdi || (work.isAnonymous ? 'Anonim yazar' : '')}</Text>
    </View>
  </Pressable>;
}
export function ProfileScreen({ id }: { id?: string }) {
  const { user } = useSession(); const target = id || user?._id;
  if (!target) return <Page safeTop><Title>Profil</Title><Button title="Aramıza katıl :)" onPress={() => router.push('/auth/login')}/></Page>;
  // Identity keys dispose every private resource before rendering another account/profile.
  return <ProfileContent key={`${user?._id || 'guest'}:${target}`} target={target} owner={!id || id === user?._id} showBack={!!id}/>;
}
function ProfileContent({ target, owner, showBack }: { target: string; owner: boolean; showBack: boolean }) {
  const { styles, colors, wide } = useUI(); const { user: me } = useSession(); const action = useAction(); const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tab?: string }>(); const initial = profileSection(params.tab, owner);
  const [section, setSection] = useState<ProfileSection>(initial); const activeSection = useRef(section); const [visited, setVisited] = useState<ProfileSection[]>([initial]);
  const [menu, setMenu] = useState(false); const [people, setPeople] = useState<keyof typeof connectionTitles | null>(null); const [peoplePage, setPeoplePage] = useState(1);
  const scroll = useRef<ScrollView>(null); const tabs = useRef<ScrollView>(null); const offsets = useRef<Partial<Record<ProfileSection, number>>>({}); const currentOffset = useRef(0); const positions = useRef<Partial<Record<ProfileSection, number>>>({});
  const profile = useResource<ProfileData>(owner ? '/user/profile' : `/public/profile/${target}`); const p = profile.data?.user; const website = safeWebsite(p?.website);
  const connections = useResource<{ items: Connection[]; hasMore: boolean }>(people && p ? `/public/profile/${p._id}/connections?type=${people}&page=${peoplePage}&limit=20` : null);
  const character = p?.fictionalCharacter;
  function openConnections(type: keyof typeof connectionTitles) { setPeoplePage(1); setPeople(type); }
  const select = useCallback((next: ProfileSection) => { if (next === activeSection.current) return; offsets.current[activeSection.current] = currentOffset.current; activeSection.current = next; setSection(next); setVisited(v => v.includes(next) ? v : [...v, next]); }, []);
  useEffect(() => { select(profileSection(params.tab, owner)); }, [params.tab, owner, select]);
  useEffect(() => { const frame = requestAnimationFrame(() => { scroll.current?.scrollTo({ y: offsets.current[section] || 0, animated: false }); tabs.current?.scrollTo({ x: Math.max(0, (positions.current[section] || 0) - 18), animated: true }); }); return () => cancelAnimationFrame(frame); }, [section]);
  return <Page scroll={false}><ScrollView testID="profile-scroll" ref={scroll} onScroll={e => { currentOffset.current = e.nativeEvent.contentOffset.y; }} scrollEventThrottle={32} contentContainerStyle={{ width: '100%', maxWidth: 1100, alignSelf: 'center', paddingBottom: 36 }}>
    <View style={{ height: (wide ? 220 : 166) + insets.top, backgroundColor: colors.soft }}>
      {p?.bannerImage && <Image source={{ uri: p.bannerImage }} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityLabel="Profil bannerı"/>}
      <View style={{ position: 'absolute', top: insets.top + 10, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' }}>{showBack ? <View style={{ borderRadius: 24, backgroundColor: colors.card }}><IconButton icon="arrow-back-outline" label="Geri dön" onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)')}/></View> : <View/>}<View style={{ borderRadius: 24, backgroundColor: colors.card }}><IconButton icon="ellipsis-horizontal" label="Profil menüsü" onPress={() => setMenu(!menu)}/></View></View>
    </View>
    <View style={{ paddingHorizontal: wide ? 32 : 20, gap: 16 }}>
      {p && <><View style={{ marginTop: -32, alignSelf: 'flex-start', padding: 5, borderRadius: 56, backgroundColor: colors.paper, borderWidth: character ? 2 : 0, borderColor: colors.accent }}><Avatar name={character?.name || p.kullaniciAdi} uri={p.avatarUrl} size={88}/></View>
        {menu && <View style={styles.row}>{owner ? <><TextAction title="Hesap ayarları" icon="settings-outline" onPress={() => router.push('/settings')}/>
          {!!p.blockedCharacterCount && <TextAction title="Engellenen karakterler" onPress={() => openConnections('blocked')}/>}</> : <>
          <TextAction title={character ? 'Karakteri bildir' : 'Kullanıcıyı bildir'} onPress={() => router.push({ pathname: '/report', params: { targetId: p._id, targetType: 'user' } })}/>
          {character && <TextAction title={p.isBlockedByMe ? 'Engeli kaldır' : 'Engelle'} disabled={action.busy} onPress={() => me ? action.run(async () => {
            const { blocked } = await api<{ blocked: boolean }>(`/public/profile/${p._id}/block`, 'PUT', { blocked: !p.isBlockedByMe });
            profile.setData(d => d && ({ ...d, user: { ...d.user, isBlockedByMe: blocked } }));
          }) : router.push('/auth/login')}/>}
        </>}</View>}
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 22, alignItems: 'flex-start' }}><View style={{ flex: wide ? 1 : undefined, width: wide ? undefined : '100%', gap: 8 }}><Text accessibilityRole="header" style={[styles.title, { fontSize: 30 }]}>{character?.name || p.kullaniciAdi}</Text>
          {character && <Text style={styles.muted}>@{p.kullaniciAdi} · Kurgusal karakter</Text>}
          {p.bio ? <Biography text={p.bio}/> : character && <Text style={styles.muted}>Bu karakter hakkında henüz bir bilgi yok.</Text>}
          <View style={styles.row}>{!!p.location && <Text style={styles.muted}>{p.location}</Text>}{website && <TextAction title={p.website!} icon="open-outline" onPress={() => action.run(() => Linking.openURL(website))}/>}</View>
        </View><View style={{ flexDirection: wide ? 'column' : 'row', flexWrap: 'wrap', gap: 10, maxWidth: '100%' }}>{owner ? <><Button secondary title="Profili düzenle" icon="create-outline" onPress={() => router.push('/profile-edit')}/><Button title="Atölye" icon="pencil-outline" onPress={() => router.push('/(tabs)/studio')}/></> : !p.isBlockedByMe && <Button busy={action.busy} title={p.isFollowedByMe ? 'Takip ediliyor' : 'Takip et'} secondary={p.isFollowedByMe} onPress={() => me ? action.run(async () => {
          const result = await api<{ following: boolean; followerCount: number }>(`/public/profile/${p._id}/follow`, 'POST', {});
          profile.setData(d => d && ({ ...d, user: { ...d.user, isFollowedByMe: result.following, followerCount: result.followerCount, followers: result.following ? [...new Set([...(d.user.followers || []), me._id])] : d.user.followers?.filter(id => id !== me._id) } }));
        }) : router.push('/auth/login')}/>}</View></View>
        <View style={[styles.row, { columnGap: 22, borderBottomWidth: 1, borderColor: colors.line, paddingBottom: 12 }]}><Text style={styles.text}>{character ? `${p.postCount ?? 0} gönderi` : `${profile.data?.stats?.totalWorks ?? p.workCount ?? 0} eser`}</Text><TextAction title={`${p.followerCount ?? p.followers?.length ?? 0} takipçi`} onPress={() => openConnections('followers')}/><TextAction title={`${p.followingCount ?? p.following?.length ?? 0} takip edilen`} onPress={() => openConnections('following')}/></View>
        {profile.data?.stats && <Text style={styles.muted}>{profile.data.stats.totalWords.toLocaleString('tr-TR')} kelime · {profile.data.stats.totalViews.toLocaleString('tr-TR')} okunma</Text>}
      </>}
      <ResourceState resource={profile}/><ErrorBox error={action.error}/>
      {p && <><View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: colors.line }}><ScrollView ref={tabs} horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 24 }} accessibilityRole="tablist">{profileSections.filter(s => owner || !('owner' in s)).map(s => <Pressable key={s.id} accessibilityRole="tab" aria-selected={s.id === section} accessibilityState={{ selected: s.id === section }} onLayout={e => { positions.current[s.id] = e.nativeEvent.layout.x; if (s.id === section) tabs.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 18), animated: false }); }} onPress={() => { select(s.id); router.setParams({ tab: s.id }); }} style={{ minHeight: 52, paddingVertical: 14, borderBottomWidth: 2, borderColor: section === s.id ? colors.accent : 'transparent', justifyContent: 'center' }}><Text style={{ fontFamily: section === s.id ? fonts.semibold : fonts.body, fontSize: 15, color: section === s.id ? colors.accent : colors.muted }}>{s.label}</Text></Pressable>)}</ScrollView><IconButton icon="chevron-forward-outline" label="Diğer profil sekmeleri" onPress={() => tabs.current?.scrollToEnd({ animated: true })}/></View>
      {visited.map(s => <View key={s === 'logs' ? `${s}:${p.isFollowedByMe}` : s} style={{ display: section === s ? 'flex' : 'none', gap: 14, paddingTop: 8 }}>
        {s === 'logs' ? p.isBlockedByMe ? <Empty title="Bu karakteri engelledin."/> : <ProfileLogs target={p._id} owner={owner}/>
          : s === 'works' && character ? character.work ? <CharacterWork work={character.work}/> : <Empty title="Bu karakterin bağlı olduğu eser gösterilemiyor."/>
          : s === 'works' || s === 'drafts' ? <ProfileWorks target={p._id} owner={owner} draft={s === 'drafts'}/>
          : s === 'lists' ? <ProfileLists target={p._id} owner={owner}/> : s === 'quotes' ? <ProfileQuotes target={p._id} owner={owner}/> : owner ? <ProfileLibrary/> : null}
      </View>)}</>}
    </View>
  </ScrollView><Modal visible={!!people} animationType="slide" onRequestClose={() => setPeople(null)}><Page safeTop>
    <Button secondary title="Profile dön" onPress={() => setPeople(null)}/>
    {people && <Title>{connectionTitles[people]}</Title>}
    <ResourceState resource={connections} empty={connections.data?.items.length === 0 ? 'Henüz kimse yok' : undefined}/>
    {connections.data?.items.map(person => <Person key={person._id} person={person} close={() => setPeople(null)}/>)}
    <View style={styles.row}><Button secondary title="Önceki" disabled={peoplePage === 1 || connections.loading} onPress={() => setPeoplePage(n => n - 1)}/><Button secondary title="Sonraki" disabled={!connections.data?.hasMore || connections.loading} onPress={() => setPeoplePage(n => n + 1)}/></View>
  </Page></Modal></Page>;
}
