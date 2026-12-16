import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../session';
import { useResource } from '../useResource';
import { useExploreData } from '../useExploreData';
import { api } from '../api';
import type { FeedItem, FictionalCharacter, User, Work } from '../types';
import { Avatar, Button, Empty, ErrorBox, Page, IconButton, TextAction, Title, fonts, useAction, useUI, ThemedModal } from '../ui';
import { overlayColors } from '../palette';
import { profileSection, profileSections, safeWebsite, type ProfileSection } from '../profile';
import { ProfileLogs, ProfileWorks, ProfileLists, ProfileQuotes, ResourceState } from './ProfileTabs';
import LiveWritingProfileResults from './LiveWritingProfileResults';
import { FocusedScrollView } from './KeyboardViewport';
import { BookCover } from './BookCover';
type Profile = User & { followers?: string[]; following?: string[]; followerCount?: number; followingCount?: number; workCount?: number; isFollowedByMe?: boolean; isAdmin?: boolean;
  fictionalCharacter?: FictionalCharacter; isBlockedByMe?: boolean; blockedCharacterCount?: number; postCount?: number };
type ProfileData = { user: Profile; stats?: { totalWorks: number; publishedWorks?: number } };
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
export function ProfileScreen({ id, showBack = !!id }: { id?: string; showBack?: boolean }) {
  return <ProfileRoute id={id} showBack={showBack}/>;
}
function ProfileRoute({ id, showBack }: { id?: string; showBack: boolean }) {
  const { user } = useSession(); const target = id || user?._id;
  if (!target) return <Page safeTop>
    {showBack && <View style={{ alignSelf: 'flex-start' }}><IconButton icon="arrow-back-outline" label="Geri dön" onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)')}/></View>}
    <Title>Profil</Title><Button title="Giriş yap" onPress={() => router.push('/auth/login')}/>
  </Page>;
  // Identity keys dispose every private resource before rendering another account/profile.
  return <ProfileContent key={`${user?._id || 'guest'}:${target}`} target={target} owner={!id || id === user?._id} showBack={showBack}/>;
}
function ProfileContent({ target, owner, showBack }: { target: string; owner: boolean; showBack: boolean }) {
  const { styles, colors, wide } = useUI(); const { user: me } = useSession(); const action = useAction(); const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ tab?: string }>(); const initial = profileSection(params.tab, owner);
  const [section, setSection] = useState<ProfileSection>(initial); const activeSection = useRef(section); const [visited, setVisited] = useState<ProfileSection[]>([initial]);
  const [menu, setMenu] = useState(false); const [people, setPeople] = useState<keyof typeof connectionTitles | null>(null);
  const [artOpen, setArtOpen] = useState(false);
  const [artSize, setArtSize] = useState<{ uri: string; ratio: number }>();
  const scroll = useRef<ScrollView>(null); const tabs = useRef<ScrollView>(null); const offsets = useRef<Partial<Record<ProfileSection, number>>>({}); const currentOffset = useRef(0);
  const positions = useRef<Partial<Record<ProfileSection, { x: number; width: number }>>>({});
  const tabViewport = useRef(0);
  const tabOffset = useRef(0);
  const profile = useResource<ProfileData>(owner ? '/user/profile' : `/public/profile/${target}`);
  const p: Profile | undefined = profile.data?.user ?? (owner && me?._id === target ? me : undefined);
  const website = safeWebsite(p?.website);
  const logs = useExploreData<FeedItem>(p && !p.isBlockedByMe && visited.includes('logs') ? `/logs/${p._id}?limit=10` : null, 0, `${me?._id ?? ''}:${p?.isFollowedByMe ?? ''}`, !owner);
  const connections = useExploreData<Connection>(people && p ? `/public/profile/${p._id}/connections?type=${people}&limit=20` : null, 0, me?._id);
  const character = p?.fictionalCharacter;
  const showAdminCrown = !character && (owner ? (p?.role ?? me?.role) === 'admin' : p?.isAdmin === true);
  const works = useResource<{ items: Work[] }>(p && !character && visited.some(s => s === 'works' || s === 'drafts')
    ? owner ? '/user/works?metrics=1' : `/public/profile/${target}/works` : null);
  const universeBanner = character ? p?.bannerImage : undefined;
  const artRatio = artSize && artSize.uri === universeBanner ? artSize.ratio : 16 / 9;
  const artHeight = Math.max(144, Math.min(wide ? 320 : 236, Math.min(width, 760) / artRatio));
  const characterSections = (id: ProfileSection) => id === 'logs' || id === 'quotes' || id === 'works' && !!character?.work;
  const visibleSections = profileSections.filter(tab => character ? characterSections(tab.id) : owner || !('owner' in tab));
  function openConnections(type: keyof typeof connectionTitles) { setMenu(false); setPeople(type); }
  function closeOverlay() { setMenu(false); setPeople(null); }
  const select = useCallback((next: ProfileSection) => { if (next === activeSection.current) return; offsets.current[activeSection.current] = currentOffset.current; activeSection.current = next; setSection(next); setVisited(v => v.includes(next) ? v : [...v, next]); }, []);
  const requested = profileSection(params.tab, owner);
  const selected = visibleSections.some(tab => tab.id === requested) ? requested : 'logs';
  useEffect(() => { select(selected); }, [selected, select]);
  const revealTab = useCallback((id: ProfileSection, animated = true) => {
    const tab = positions.current[id];
    const viewport = tabViewport.current;
    if (!tab || !viewport) return;
    const start = Math.max(0, tab.x - 10);
    const end = tab.x + tab.width + 10 - viewport;
    if (start < tabOffset.current) tabs.current?.scrollTo({ x: start, animated });
    else if (end > tabOffset.current) tabs.current?.scrollTo({ x: end, animated });
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      scroll.current?.scrollTo({ y: offsets.current[section] || 0, animated: false });
      revealTab(section);
    });
    return () => cancelAnimationFrame(frame);
  }, [section, revealTab]);
  const quietButton = { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.line };
  const actionButton = { minHeight: 44, borderRadius: 8, flexShrink: 1, maxWidth: '66%' as const };
  const name = character?.name || p?.kullaniciAdi;
  const gutter = wide ? 32 : 20;
  const stats = profile.data?.stats;
  const workCount = stats?.publishedWorks ?? stats?.totalWorks ?? p?.workCount;
  const countLabel = stats && stats.publishedWorks === undefined ? 'toplam eser' : 'eser';
  const followerCount = p?.followerCount ?? p?.followers?.length ?? 0;
  const followingCount = p?.followingCount ?? p?.following?.length ?? 0;

  return <Page scroll={false}>
    <FocusedScrollView testID="profile-scroll" scrollRef={scroll} keyboardRevealInset={insets.top + 16}
      onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
      currentOffset.current = contentOffset.y;
      if (activeSection.current === 'logs' && contentSize.height - layoutMeasurement.height - contentOffset.y < 240) void logs.more();
    }} scrollEventThrottle={32} contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: 36 }}>
      <View style={{ paddingTop: insets.top, paddingHorizontal: gutter }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48 }}>
          {showBack ? <IconButton icon="arrow-back-outline" label="Geri dön" onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)')}/> : <View/>}
          {!!p && <IconButton icon="ellipsis-horizontal" label="Profil menüsü" active={menu} expanded={menu} onPress={() => setMenu(true)}/>}
        </View>
      </View>
      {universeBanner ? <Pressable accessibilityRole="button" accessibilityLabel="Arka planı büyüt" onPress={() => setArtOpen(true)} style={{ height: artHeight, backgroundColor: colors.soft }}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
          <Image accessibilityIgnoresInvertColors source={{ uri: universeBanner }} style={[StyleSheet.absoluteFillObject, { opacity: 0.67, width: '100%', height: '100%' }]} resizeMode="cover" blurRadius={22}/>
          <Image accessibilityIgnoresInvertColors source={{ uri: universeBanner }} style={{ width: '100%', height: '100%' }} resizeMode="contain" onLoad={event => {
            const source = event.nativeEvent.source;
            if (source?.width && source.height) setArtSize({ uri: universeBanner, ratio: source.width / source.height });
          }}/>
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', bottom: 12, right: gutter, borderRadius: 8, padding: 7, backgroundColor: colors.card }}>
          <Ionicons name="expand-outline" size={18} color={colors.ink}/>
        </View>
      </Pressable> : p?.bannerImage && <Image source={{ uri: p.bannerImage }} style={{ width: '100%', height: Math.max(116, Math.min(216, width * .35)), backgroundColor: colors.soft }} resizeMode="cover" accessibilityLabel="Profil bannerı" accessibilityIgnoresInvertColors/>}
    <View style={{ paddingHorizontal: gutter }}>
      {p && <View style={{ gap: 5, paddingBottom: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ marginTop: p.bannerImage ? -32 : 4, padding: 4, borderRadius: 48, backgroundColor: colors.paper }}>
            <Avatar name={name} uri={p.avatarUrl} size={80}/>
            {showAdminCrown && <Text accessible accessibilityRole="image" accessibilityLabel="Yönetici"
              style={{ position: 'absolute', top: -6, right: -2, fontSize: 17, lineHeight: 20, transform: [{ rotate: '12deg' }] }}>👑</Text>}
          </View>
          {owner ? <Button title="Profili düzenle" secondary style={[actionButton, quietButton]} onPress={() => router.push('/profile-edit')}/>
            : !p.isBlockedByMe && <Button title={p.isFollowedByMe ? 'Takip ediliyor' : 'Takip et'} busy={action.busy} secondary={p.isFollowedByMe}
              style={[actionButton, p.isFollowedByMe && quietButton]} onPress={() => me ? action.run(async () => {
                const result = await api<{ following: boolean; followerCount: number }>(`/public/profile/${p._id}/follow`, 'POST', {});
                profile.setData(d => d && ({ ...d, user: { ...d.user, isFollowedByMe: result.following, followerCount: result.followerCount, followers: result.following ? [...new Set([...(d.user.followers || []), me._id])] : d.user.followers?.filter(id => id !== me._id) } }));
              }) : router.push('/auth/login')}/>}
        </View>
        <View style={{ gap: 2 }}>
          <Text accessibilityRole="header" style={[styles.title, { fontSize: 30, lineHeight: 37 }]}>{name}</Text>
          {character && <Text style={styles.muted}>@{p.kullaniciAdi} · Kurgusal karakter</Text>}
        </View>
        {!!p.bio && <Biography text={p.bio}/>}
        {!!(p.location || website) && <View style={[styles.row, { columnGap: 16, rowGap: 0 }]}>
          {!!p.location && <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 5 }}><Ionicons name="location-outline" size={15} color={colors.muted}/><Text style={[styles.muted, { flexShrink: 1 }]}>{p.location}</Text></View>}
          {website && <TextAction title={p.website!} icon="open-outline" onPress={() => action.run(() => Linking.openURL(website))}/>}
        </View>}
        {!!character?.work && <TextAction title={character.work.title} icon="book-outline" onPress={() => router.push(`/work/${character.work!._id}`)}/>}
        <View style={[styles.row, { columnGap: 18, rowGap: 0 }]}>
          {character ? <ProfileStat count={p.postCount ?? 0} label="gönderi"/> : workCount !== undefined && <ProfileStat count={workCount} label={countLabel}/>}
          <ProfileStat count={followerCount} label="takipçi" onPress={() => openConnections('followers')}/>
          <ProfileStat count={followingCount} label="takip edilen" onPress={() => openConnections('following')}/>
        </View>
      </View>}
      <ResourceState resource={profile}/><ErrorBox error={action.error}/>
      {p && !character && <LiveWritingProfileResults key={p._id} id={p._id} owner={owner}/>}
      {p && <><View style={{ marginHorizontal: -gutter, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line }}>
        <ScrollView ref={tabs} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 20, paddingHorizontal: gutter }} accessibilityRole="tablist"
          onLayout={e => { tabViewport.current = e.nativeEvent.layout.width; revealTab(activeSection.current, false); }}
          onScroll={e => { tabOffset.current = e.nativeEvent.contentOffset.x; }} scrollEventThrottle={32}>
          {visibleSections.map(s => <Pressable key={s.id} accessibilityRole="tab" aria-selected={s.id === section} accessibilityState={{ selected: s.id === section }}
            onLayout={e => { const { x, width: tabWidth } = e.nativeEvent.layout; positions.current[s.id] = { x, width: tabWidth }; if (s.id === activeSection.current) revealTab(s.id, false); }}
            onPress={() => { select(s.id); router.setParams({ tab: s.id }); }}
            style={{ minHeight: 46, paddingVertical: 8, borderBottomWidth: 2, borderColor: section === s.id ? colors.accent : 'transparent', justifyContent: 'center' }}>
            <Text style={{ fontFamily: section === s.id ? fonts.semibold : fonts.body, fontSize: 14, color: section === s.id ? colors.ink : colors.muted }}>{s.label}</Text>
          </Pressable>)}
        </ScrollView>
      </View>
      {visited.filter(id => visibleSections.some(tab => tab.id === id)).map(s => <View key={s} style={{ gap: 14, paddingTop: 8, display: section === s ? 'flex' : 'none' }}>
        {s === 'logs' ? p.isBlockedByMe ? <Empty title="Bu karakteri engelledin."/> : <ProfileLogs logs={logs} ownerId={owner ? p._id : undefined}/>
          : s === 'works' && character ? character.work ? <CharacterWork work={character.work}/> : <Empty title="Bu karakterin bağlı olduğu eser gösterilemiyor."/>
          : s === 'works' || s === 'drafts' ? <ProfileWorks works={works} owner={owner} draft={s === 'drafts'}/>
          : s === 'lists' ? <ProfileLists target={p._id} owner={owner}/> : <ProfileQuotes target={p._id} owner={owner}/>}
      </View>)}</>}
    </View>
    </FocusedScrollView>
  {!!universeBanner && artOpen && <ThemedModal visible animationType="fade" onRequestClose={() => setArtOpen(false)}><Page safeTop scroll={false}>
    <View style={{ flex: 1, backgroundColor: colors.paper, paddingHorizontal: 12, paddingBottom: 12 }}>
      <View style={{ alignItems: 'flex-end' }}><IconButton icon="close-outline" label="Arka planı kapat" onPress={() => setArtOpen(false)}/></View>
      <Image accessibilityLabel={`${character?.name} arka planı`} accessibilityIgnoresInvertColors source={{ uri: universeBanner }} style={{ flex: 1, width: '100%' }} resizeMode="contain"/>
    </View>
  </Page></ThemedModal>}
  {(menu || people) && p && <ThemedModal transparent animationType="fade" onRequestClose={closeOverlay}>
    <SafeAreaView style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: overlayColors.scrim }}>
      <Pressable accessible={false} onPress={closeOverlay} style={StyleSheet.absoluteFillObject}/>
      <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 540, maxHeight: '85%', backgroundColor: colors.paper, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12 }}>
        <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'nowrap' }]}>
          <Text accessibilityRole="header" style={styles.heading}>{people ? connectionTitles[people] : 'Profil menüsü'}</Text>
          <IconButton icon="close-outline" label={people ? 'Profile dön' : 'Menüyü kapat'} onPress={closeOverlay}/>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled">
          {people ? <>
            <ResourceState resource={connections} empty={connections.pages > 0 && !connections.items.length ? 'Henüz kimse yok.' : undefined}/>
            {connections.items.map(person => <Person key={person._id} person={person} close={closeOverlay}/>)}
            {connections.hasMore && !connections.error && <TextAction title="Daha fazla göster" icon="chevron-down-outline" disabled={connections.loading} onPress={connections.more}/>}
          </> : owner ? <>
            <TextAction title="Hesap ayarları" icon="settings-outline" onPress={() => { closeOverlay(); router.push('/settings'); }}/>
            <TextAction title="Yaz" icon="create-outline" onPress={() => { closeOverlay(); router.push('/(tabs)/studio'); }}/>
            {!character && <TextAction title="Atölye Çalışmalarım" icon="archive-outline" onPress={() => {
              closeOverlay();
              router.push({ pathname: '/notes', params: { atolye: '1' } });
            }}/>}
            {me?.role === 'admin' && <TextAction title="Yönetim paneli" icon="shield-outline" onPress={() => { closeOverlay(); router.push('/admin'); }}/>}
            {!!p.blockedCharacterCount && <TextAction title="Engellenen karakterler" icon="eye-off-outline" onPress={() => openConnections('blocked')}/>}
          </> : <>
            <TextAction title={character ? 'Karakteri bildir' : 'Kullanıcıyı bildir'} icon="flag-outline" onPress={() => { closeOverlay(); router.push({ pathname: '/report', params: { targetId: p._id, targetType: 'user' } }); }}/>
            {character && <TextAction title={p.isBlockedByMe ? 'Engeli kaldır' : 'Engelle'} disabled={action.busy} onPress={() => {
              if (!me) { closeOverlay(); router.push('/auth/login'); return; }
              void action.run(async () => {
                const { blocked } = await api<{ blocked: boolean }>(`/public/profile/${p._id}/block`, 'PUT', { blocked: !p.isBlockedByMe });
                profile.setData(d => d && ({ ...d, user: { ...d.user, isBlockedByMe: blocked } }));
                closeOverlay();
              });
            }}/>}
            <ErrorBox error={action.error}/>
          </>}
        </ScrollView>
      </View>
    </SafeAreaView>
  </ThemedModal>}</Page>;
}

function ProfileStat({ count, label, onPress }: { count: number; label: string; onPress?: () => void }) {
  const { styles, colors } = useUI();
  const value = count.toLocaleString('tr-TR');
  const content = <Text style={styles.muted}><Text style={{ color: colors.ink, fontFamily: fonts.semibold }}>{value}</Text>{' '}{label}</Text>;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={`${value} ${label}`} onPress={onPress}
    style={({ pressed }) => ({ minHeight: 44, minWidth: 44, justifyContent: 'center', opacity: pressed ? .65 : 1 })}>{content}</Pressable> : content;
}
