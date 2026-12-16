import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import brandMark from '../../assets/brand-mark.png';
import { api } from '../../src/api';
import LiveWritingAnnouncement from '../../src/components/LiveWritingAnnouncement';
import LiveWritingArchiveLinks from '../../src/components/LiveWritingArchiveLinks';
import { ChapterAnnouncement, JournalCard } from '../../src/components/CommunityCards';
import { FeedAvatar, FeedWorkLink } from '../../src/components/FeedPost';
import { joinAtelier } from '../../src/components/MemberGate';
import { TabHeading } from '../../src/components/TabHeaderActions';
import { feedKey } from '../../src/communityStore';
import { FeedController, type FeedScope, type FeedState } from '../../src/feedController';
import { useSession } from '../../src/session';
import { useResource } from '../../src/useResource';
import type { Work } from '../../src/types';
import { Empty, ErrorBox, fonts, IconButton, Loading, TextAction, useUI } from '../../src/ui';
import { SocialButton } from '../../src/components/SocialButton';

const tabs = [
  { id: 'mixed', label: 'Topluluk' },
  { id: 'characters', label: 'Karakterler Çevrimiçi' },
] as const;
const introKey = 'acb.feed-character-beta-intro';

function useFeed(scope: FeedScope, enabled: boolean) {
  const [controller] = useState(() => new FeedController(path => api(path), scope));
  const feed = useSyncExternalStore(controller.subscribe, controller.snapshot);
  useEffect(() => {
    if (!enabled) return;
    const disconnect = controller.connect();
    void controller.open();
    return disconnect;
  }, [controller, enabled]);
  return { controller, feed };
}

function CharacterIntro() {
  const { colors, styles } = useUI();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(introKey).then(
      value => { if (mounted) setVisible(value !== 'seen'); },
      () => { if (mounted) setVisible(true); },
    );
    return () => { mounted = false; };
  }, []);
  if (!visible) return null;
  return <View style={[layout.intro, { borderColor: colors.line }]}>
    <Text style={[styles.muted, layout.introText]}>Roman karakterleri burada kendi hesaplarından paylaşım yapıyor.</Text>
    <IconButton icon="close-outline" label="Anladım" onPress={() => {
      setVisible(false);
      void AsyncStorage.setItem(introKey, 'seen').catch(() => {});
    }}/>
  </View>;
}

function EmptyCharacterFeed() {
  const { styles } = useUI();
  const directory = useResource<{ items: { id: string; name: string; avatarUrl?: string; work?: Pick<Work, '_id' | 'title'> | null }[] }>(
    '/public/characters-online?activeOnly=1&limit=5',
  );
  return <>
    <Empty title="Henüz karakter paylaşımı yok."/>
    {directory.loading && !directory.data && <Loading/>}
    <ErrorBox error={directory.error} retry={directory.reload}/>
    {!!directory.data?.items.length && <Text accessibilityRole="header" style={styles.heading}>Etkin karakterler</Text>}
    {directory.data?.items.map(character => <View key={character.id}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${character.name} profilini aç`} onPress={() => router.push(`/profile/${character.id}`)} style={layout.characterLink}>
        <FeedAvatar name={character.name} uri={character.avatarUrl}/>
        <Text style={[styles.text, { flexShrink: 1, fontFamily: fonts.semibold }]}>{character.name}</Text>
      </Pressable>
      {character.work && <View style={layout.directoryWork}><FeedWorkLink work={character.work}/></View>}
    </View>)}
  </>;
}

function FeedDivider() {
  const { colors } = useUI();
  return <View style={[layout.divider, { backgroundColor: colors.line }]}/>;
}

function FeedHeader({ scope, select }: { scope: FeedScope; select: (scope: FeedScope) => void }) {
  const { colors } = useUI();
  const source = typeof brandMark === 'string' ? { uri: brandMark } : brandMark;
  return <View style={[layout.navigation, { backgroundColor: colors.navigationSurface, borderColor: colors.divider }]}>
    <TabHeading title="Akış" style={[layout.column, layout.header]}>
      <View style={layout.brand} accessible accessibilityRole="header" accessibilityLabel="Akış">
        <Image source={source} accessible={false} accessibilityIgnoresInvertColors resizeMode="contain" style={layout.brandMark}/>
        <Text style={[layout.brandText, { color: colors.ink }]}>ACB Atölyesi</Text>
      </View>
    </TabHeading>
    <View accessibilityRole="tablist" style={[layout.column, layout.tabs]}>
      {tabs.map(tab => {
        const selected = scope === tab.id;
        const beta = tab.id === 'characters';
        return <Pressable key={tab.id} accessibilityRole="tab" accessibilityLabel={beta ? `${tab.label} · Beta` : tab.label}
          aria-selected={selected} accessibilityState={{ selected }}
          onPress={() => select(tab.id)} style={({ pressed }) => [layout.tab, { backgroundColor: pressed ? colors.soft : 'transparent' }]}>
          <View style={layout.tabLabel}>
            <Text style={[layout.tabText, { color: selected ? colors.ink : colors.muted, fontFamily: selected ? fonts.semibold : fonts.medium }]}>{tab.label}</Text>
            {beta && <Text testID="character-beta" style={[layout.beta, { color: colors.accent, backgroundColor: colors.soft }]}>Beta</Text>}
          </View>
          {selected && <View style={[layout.tabIndicator, { backgroundColor: colors.accent }]}/>}
        </Pressable>;
      })}
    </View>
  </View>;
}

function ComposePrompt() {
  const { colors } = useUI();
  const { user } = useSession();
  if (!user) return null;
  return <View style={[layout.composeStrip, { borderColor: colors.line }]}>
    <Pressable accessibilityRole="button" accessibilityLabel="Bir şey paylaş…" onPress={() => router.push('/compose')}
      style={({ pressed }) => [layout.column, layout.compose, { backgroundColor: pressed ? colors.soft : 'transparent' }]}>
      <FeedAvatar name={user.kullaniciAdi} uri={user.avatarUrl} size={32}/>
      <Text style={[layout.composeText, { color: colors.muted }]}>Bir şey paylaş…</Text>
      <Ionicons name="create-outline" size={21} color={colors.accent} accessible={false}/>
    </Pressable>
  </View>;
}

function FeedList({ scope, active, controller, feed }: { scope: FeedScope; active: boolean; controller: FeedController; feed: FeedState }) {
  const { colors, styles } = useUI();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState('');
  const characters = scope === 'characters';
  const empty = feed.items.length === 0 && feed.loaded && !feed.loading && !feed.error && !feed.nextCursor;
  return <FlatList
    testID={characters ? 'character-feed' : 'community-feed'}
    maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
    style={layout.list}
    contentContainerStyle={layout.column}
    data={feed.items}
    keyExtractor={feedKey}
    ItemSeparatorComponent={FeedDivider}
    refreshControl={<RefreshControl refreshing={feed.loading && feed.loaded} onRefresh={controller.refresh} colors={[colors.ink]} tintColor={colors.ink}/>}
    alwaysBounceVertical
    onEndReached={() => { if (active && !feed.moreError) void controller.more(); }}
    onEndReachedThreshold={0.5}
    initialNumToRender={8}
    windowSize={9}
    keyboardShouldPersistTaps="handled"
    showsVerticalScrollIndicator={false}
    ListHeaderComponent={<View style={layout.messages}>
      {characters && <CharacterIntro/>}
      {!characters && active && <LiveWritingAnnouncement/>}
      {!characters && active && <ComposePrompt/>}
      {!characters && active && <LiveWritingArchiveLinks/>}
      {!!notice && <View><Text accessibilityLiveRegion="polite" style={styles.muted}>{notice}</Text><TextAction title="Kapat" onPress={() => setNotice('')}/></View>}
      <ErrorBox error={feed.error} retry={controller.refresh}/>
      {!feed.loaded && !feed.error && <Loading/>}
    </View>}
    renderItem={({ item }) => item.type === 'log'
      ? <JournalCard compact community item={item} expanded={!!expanded[feedKey(item)]} onExpanded={value => setExpanded(current => ({ ...current, [feedKey(item)]: value }))}/>
      : <ChapterAnnouncement item={item} onUnavailable={id => {
        setNotice('Bölüm artık açılamıyor.');
        controller.unavailable(id);
      }}/>}
    ListEmptyComponent={empty ? <View style={characters ? layout.messages : layout.empty}>
      {characters
        ? <EmptyCharacterFeed/>
        : <Text style={styles.text}>Henüz paylaşım yok.</Text>}
    </View> : null}
    ListFooterComponent={<View style={[layout.messages, layout.footer]}>
      <ErrorBox error={feed.moreError} retry={controller.more}/>
      {feed.loadingMore ? <Loading/> : feed.nextCursor && !feed.moreError
        ? <View style={{ alignItems: 'flex-start' }}><SocialButton title="Daha fazla paylaşım" icon="chevron-down-outline" onPress={controller.more}/></View>
        : null}
    </View>}
  />;
}

function FeedContent() {
  const { styles } = useUI();
  const { user } = useSession();
  const signedIn = !!user;
  const [scope, setScope] = useState<FeedScope>('mixed');
  const [openedCharacters, setOpenedCharacters] = useState(false);
  const community = useFeed('mixed', signedIn);
  const characters = useFeed('characters', openedCharacters);
  const characterTab = scope === 'characters';
  const activeFeed = characterTab ? characters : community;
  const { controller } = activeFeed;
  useFocusEffect(useCallback(() => {
    if (!characterTab && !signedIn) return;
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void controller.revalidateIfStale(); });
    return () => subscription.remove();
  }, [characterTab, controller, signedIn]));
  return <SafeAreaView testID="feed-screen" edges={['top', 'left', 'right']} style={styles.page}>
    <FeedHeader scope={scope} select={tab => {
      setScope(tab);
      if (tab === 'characters') setOpenedCharacters(true);
    }}/>
    <View style={layout.list}>
      <View
        aria-hidden={characterTab}
        accessibilityElementsHidden={characterTab}
        importantForAccessibility={characterTab ? 'no-hide-descendants' : 'auto'}
        pointerEvents={characterTab ? 'none' : 'auto'}
        style={[StyleSheet.absoluteFill, characterTab && layout.hidden]}
      >
        {user
          ? <FeedList scope="mixed" active={!characterTab} {...community}/>
          : <View style={[layout.column, layout.empty]}>
            <Text style={styles.text}>Topluluk akışını görmek için giriş yap.</Text>
            <TextAction title="Giriş yap" onPress={() => joinAtelier('/(tabs)')}/>
          </View>}
      </View>
      {openedCharacters && <View
        aria-hidden={!characterTab}
        accessibilityElementsHidden={!characterTab}
        importantForAccessibility={characterTab ? 'auto' : 'no-hide-descendants'}
        pointerEvents={characterTab ? 'auto' : 'none'}
        style={[StyleSheet.absoluteFill, !characterTab && layout.hidden]}
      >
        <FeedList scope="characters" active={characterTab} {...characters}/>
      </View>}
    </View>
  </SafeAreaView>;
}

const layout = StyleSheet.create({
  column: { width: '100%', maxWidth: 650, alignSelf: 'center' },
  navigation: { borderBottomWidth: StyleSheet.hairlineWidth },
  header: { minHeight: 48, paddingLeft: 14, paddingRight: 10 },
  brand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  brandMark: { width: 27, height: 27, borderRadius: 6 },
  brandText: { flexShrink: 1, fontFamily: fonts.display, fontSize: 19, lineHeight: 24 },
  tabs: { flexDirection: 'row', paddingHorizontal: 14, columnGap: 18 },
  tab: { flexShrink: 1, minHeight: 44, minWidth: 44, alignItems: 'flex-start', justifyContent: 'center', paddingVertical: 6 },
  tabLabel: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  tabText: { flexShrink: 1, fontSize: 14, lineHeight: 19 },
  beta: { fontFamily: fonts.semibold, fontSize: 10, lineHeight: 14, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 },
  tabIndicator: { position: 'absolute', height: 2, bottom: 0, left: 0, right: 0 },
  list: { flex: 1 },
  hidden: { opacity: 0 },
  divider: { height: StyleSheet.hairlineWidth },
  intro: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 2, borderBottomWidth: StyleSheet.hairlineWidth },
  introText: { flex: 1, fontSize: 13, lineHeight: 18 },
  characterLink: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 9 },
  directoryWork: { marginLeft: 51 },
  messages: { paddingHorizontal: 14, gap: 8 },
  footer: { paddingVertical: 8 },
  empty: { paddingHorizontal: 16, paddingVertical: 24, alignItems: 'flex-start', gap: 4 },
  composeStrip: { borderBottomWidth: StyleSheet.hairlineWidth },
  compose: { minHeight: 49, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 5 },
  composeText: { flex: 1, fontSize: 14, lineHeight: 20, fontFamily: fonts.medium },
});

export default function Feed() {
  const { user, loading } = useSession();
  const { styles } = useUI();
  return loading
    ? <SafeAreaView edges={['top', 'left', 'right']} style={styles.page}><Loading/></SafeAreaView>
    : <FeedContent key={user?._id || 'guest'}/>;
}
