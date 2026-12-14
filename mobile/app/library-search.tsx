import { router } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { ApiError } from '../src/api';
import { MemberGate } from '../src/components/MemberGate';
import { refreshLocalLibrary, refreshPersonalSearch, searchExcerpt, searchExpression, searchLibrary, type SearchEntry } from '../src/librarySearch';
import { useSession } from '../src/session';
import { useSync } from '../src/sync';
import { Empty, ErrorBox, Loading, Page, SearchField, TextAction, Title, useUI } from '../src/ui';

const types: Record<SearchEntry['kind'], string> = { chapter: 'İndirilen bölüm', note: 'Not', quote: 'Alıntı', draft: 'Not taslağı' };
function SearchResult({ item, query }: { item: SearchEntry; query: string }) {
  const { colors, styles } = useUI();
  const [expanded, setExpanded] = useState(false);
  const open = () => {
    if (item.kind === 'chapter' && item.workId) {
      router.push({ pathname: '/read/[workId]/[chapterId]', params: { workId: item.workId, chapterId: item.id, mode: 'download',
        ...(item.passage && item.version ? { passage: item.passage, matchVersion: item.version } : {}) } });
    } else if (item.kind === 'draft') {
      router.push({ pathname: '/notes', params: { local: item.id } });
    } else setExpanded(value => !value);
  };
  return <View style={{ borderTopWidth: 1, borderColor: colors.line }}>
    <Pressable accessibilityRole="button" accessibilityLabel={item.title} accessibilityHint={types[item.kind]}
      accessibilityState={{ expanded: item.kind === 'note' || item.kind === 'quote' ? expanded : undefined }}
      onPress={open} style={({ pressed }) => ({ minHeight: 52, paddingVertical: 12, gap: 3, opacity: pressed ? .7 : 1 })}>
      <Text style={styles.muted}>{[types[item.kind], item.subtitle].filter(Boolean).join(' · ')}</Text>
      <Text style={styles.heading}>{item.title}</Text>
      {!expanded && !!item.text && <Text numberOfLines={3} style={styles.text}>{searchExcerpt(item.text, query)}</Text>}
    </Pressable>
    {expanded && <Text selectable style={[styles.text, { paddingBottom: 12 }]}>{item.text}</Text>}
  </View>;
}
function SearchContent({ account }: { account: string }) {
  const { styles } = useUI();
  const { online } = useSync();
  const focused = useIsFocused();
  const [query, setQuery] = useState(''), [entries, setEntries] = useState<SearchEntry[]>([]);
  const [revision, setRevision] = useState(0), [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false), [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<unknown>();
  const [refreshError, setRefreshError] = useState<unknown>();
  const [resultError, setResultError] = useState<unknown>();
  const [resolved, setResolved] = useState('');
  useEffect(() => {
    if (!focused) return;
    let active = true;
    setReady(false); setError(null); setRefreshError(null); setRefreshing(false);
    void refreshLocalLibrary(account).then(async () => {
      if (!active) return;
      setReady(true); setRevision(value => value + 1);
      if (online) {
        setRefreshing(true);
        try { await refreshPersonalSearch(account); }
        catch (failure) { if (active && !(failure instanceof ApiError && failure.status === 0)) setRefreshError(failure); }
        finally { if (active) { setRefreshing(false); setRevision(value => value + 1); } }
      }
    }).catch(failure => { if (active) setError(failure); });
    return () => { active = false; };
  }, [account, online, attempt, focused]);
  const expression = searchExpression(query);
  useEffect(() => {
    let active = true;
    setResultError(null);
    if (!ready || !expression) { setEntries([]); setResolved(''); return; }
    const timer = setTimeout(() => {
      void searchLibrary(account, query).then(items => {
        if (active) { setEntries(items.filter(item => item.kind !== 'quote')); setResolved(query); }
      }).catch(failure => { if (active) setResultError(failure); });
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [account, expression, query, ready, revision]);
  const retry = () => setAttempt(value => value + 1);
  const completed = !!expression && resolved === query;
  return <Page contentStyle={{ maxWidth: 700 }}>
    <Title>Kütüphanede ara</Title>
    <SearchField value={query} onChangeText={setQuery} placeholder="Kelime veya cümle ara…"/>
    <Text style={styles.muted}>İndirilen bölümler ve notlar</Text>
    <ErrorBox error={error || refreshError || resultError} retry={retry}/>
    {(!ready || (!!expression && !completed && !resultError)) && !error && <Loading/>}
    {completed && entries.map((item, index) => <SearchResult key={`${item.kind}:${item.id}:${item.passage || index}`} item={item} query={query}/>)}
    {completed && !entries.length && !refreshing && <Empty title="Sonuç bulunamadı."/>}
    {refreshing && <Text style={styles.muted}>Notlar güncelleniyor…</Text>}
    {online && ready && !refreshing && <TextAction title="Aramayı güncelle" icon="refresh-outline" onPress={retry}/>}
  </Page>;
}
export default function LibrarySearch() {
  const { user } = useSession();
  if (Platform.OS === 'web') return <Page><Title>Kütüphanede ara</Title><Empty title="Bu arama mobil uygulamada kullanılabilir."/></Page>;
  return <MemberGate title="Kütüphanede ara" returnTo="/library-search">
    {user && <SearchContent key={user._id} account={user._id}/>}
  </MemberGate>;
}
