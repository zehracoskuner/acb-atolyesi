import { useEffect, useRef, useState } from 'react';
import { FlatList, ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useExploreData, type DiscoveryCatalog } from './useExploreData';
import { useSession } from './session';
import type { Work } from './types';
import { BookMenu, ExploreBook, WriterCard, type ExploreWriter } from './components/ExploreCards';
import { TabHeading } from './components/TabHeaderActions';
import { Chip, Empty, ErrorBox, Loading, SearchField, Segments, TextAction, spacing, useUI } from './ui';

const searchScopes = [
  { value: 'all', label: 'Tüm sonuçlar' },
  { value: 'works', label: 'Eserler' },
  { value: 'users', label: 'Kişiler' },
  { value: 'characters', label: 'Karakterler' },
];
const sortOptions = [
  { value: 'updated', label: 'Son güncellenenler' },
  { value: 'newest', label: 'Yeni yayımlananlar' },
] as const;
type Sort = typeof sortOptions[number]['value'];
type Result = { kind: 'work'; item: Work } | { kind: 'writer'; item: ExploreWriter };
type ListResource = Pick<ReturnType<typeof useExploreData<Work>>, 'items' | 'loading' | 'error' | 'reload' | 'hasMore' | 'more'>;

function ListStatus({ resource, empty, moreLabel }: { resource: Omit<ListResource, 'items'> & { items: unknown[] }; empty?: string; moreLabel: string }) {
  return <View style={layout.status}>
    {!!resource.error && <ErrorBox error={resource.error} retry={resource.reload}/>}
    {resource.loading && <Loading/>}
    {!resource.error && !resource.loading && <>
      {!resource.items.length && !!empty && <Empty title={empty}/>}
      {resource.hasMore && <TextAction title={moreLabel} icon="chevron-down-outline" onPress={resource.more}/>}
    </>}
  </View>;
}

function CatalogFilters({ catalog, genre, sort, onGenre, onSort }: {
  catalog?: DiscoveryCatalog; genre: string; sort: Sort; onGenre: (value: string) => void; onSort: (value: Sort) => void;
}) {
  const { colors } = useUI();
  const [open, setOpen] = useState<'genres' | 'sort' | null>(null);
  const genres = catalog?.genres.filter(item => item.count > 0) ?? [];
  if (!catalog?.showFilters && !genre && sort === 'updated') return null;
  return <View style={[layout.filters, { borderColor: colors.divider }]}>
    <View style={layout.filterActions}>
      {(genres.length > 1 || !!genre) && <TextAction title={genre || 'Tüm türler'} icon="filter-outline"
        onPress={() => setOpen(open === 'genres' ? null : 'genres')}/>}
      <TextAction title={sortOptions.find(option => option.value === sort)!.label} icon="swap-vertical-outline"
        onPress={() => setOpen(open === 'sort' ? null : 'sort')}/>
    </View>
    {open === 'genres' && <ScrollView horizontal accessibilityLabel="Eser türleri" keyboardShouldPersistTaps="handled"
      contentContainerStyle={layout.filterOptions} showsHorizontalScrollIndicator={false}>
      <Chip title="Tüm türler" selected={!genre} onPress={() => { onGenre(''); setOpen(null); }}/>
      {genres.map(option => <Chip key={option.genre} title={option.genre} selected={genre === option.genre}
        onPress={() => { onGenre(option.genre); setOpen(null); }}/>) }
    </ScrollView>}
    {open === 'sort' && <View style={layout.filterActions}>
      {sortOptions.map(option => <Chip key={option.value} title={option.label} selected={sort === option.value}
        onPress={() => { onSort(option.value); setOpen(null); }}/>) }
    </View>}
  </View>;
}

function ExploreContent({ account }: { account: string }) {
  const { styles } = useUI();
  const [q, setQ] = useState('');
  const [scope, setScope] = useState('all');
  const [genre, setGenre] = useState('');
  const [sort, setSort] = useState<Sort>('updated');
  const [menu, setMenu] = useState<Work>();
  const term = q.trim();
  const searching = term.length > 0;
  const usableQuery = term.length >= 2;
  const workScope = scope === 'all' || scope === 'works';
  const userScope = scope !== 'works';
  const workPath = `/works/discover?sort=${sort}&limit=20${genre ? `&genre=${encodeURIComponent(genre)}` : ''}`;
  const shelf = useExploreData<Work>(`${workPath}&catalog=1`, 0, account, true);
  const works = useExploreData<Work>(usableQuery && workScope ? `${workPath}&q=${encodeURIComponent(term)}` : null, 350, account, true);
  const writers = useExploreData<ExploreWriter>(usableQuery && userScope ? `/search/users?q=${encodeURIComponent(term)}&limit=15&scope=${scope}` : null, 350, account);
  const shelfList = useRef<FlatList<Work>>(null);
  useEffect(() => { shelfList.current?.scrollToOffset({ offset: 0, animated: false }); }, [workPath]);

  const sections = [];
  if (workScope) sections.push({ key: 'works', title: 'Eserler', resource: works, data: works.items.map(item => ({ kind: 'work' as const, item })), moreLabel: 'Daha fazla eser' });
  if (userScope) sections.push({ key: 'users', title: 'Kişiler ve karakterler', resource: writers, data: writers.items.map(item => ({ kind: 'writer' as const, item })), moreLabel: 'Daha fazla sonuç' });
  const empty = sections.every(section => !section.resource.loading && !section.resource.error && !section.data.length);
  const resultsEmpty = scope === 'works' ? 'Eser bulunamadı.' : 'Aramana uygun sonuç bulunamadı.';
  const more = () => {
    if (scope === 'works') void works.more();
    else void writers.more();
  };

  return <SafeAreaView testID="explore-screen" edges={['top', 'left', 'right']} style={styles.page}>
    <View style={[styles.content, layout.content, layout.header]}>
      <TabHeading title="Keşfet"/>
      <SearchField compact value={q} onChangeText={value => { setQ(value); if (!value.trim()) setScope('all'); }} placeholder="Eser, kişi veya karakter ara"/>
      {searching && <Segments options={searchScopes} value={scope} onChange={setScope}/>}
      {(!searching || workScope) && <CatalogFilters catalog={shelf.catalog} genre={genre} sort={sort} onGenre={setGenre} onSort={setSort}/>}
    </View>
    <FlatList ref={shelfList} testID="discovery-scroll" style={[layout.list, searching && layout.hidden]}
      data={shelf.items} keyExtractor={item => item._id}
      renderItem={({ item }) => <ExploreBook work={item} onMenu={setMenu}/>}
      contentContainerStyle={[styles.content, layout.content, layout.listContent]} keyboardShouldPersistTaps="handled"
      initialNumToRender={8} windowSize={7}
      onEndReached={() => { if (!searching) void shelf.more(); }} onEndReachedThreshold={0.4}
      ListFooterComponent={<ListStatus resource={shelf} empty={genre ? 'Bu türde eser bulunamadı.' : 'Henüz yayımlanmış bir eser yok.'} moreLabel="Daha fazla eser"/>}/>
    {searching && (usableQuery
      ? <SectionList<Result, typeof sections[number]> key={`${scope}:${term}:${workPath}`} testID={scope === 'works' ? 'work-results' : 'writer-results'} style={layout.list}
          sections={sections} keyExtractor={({ kind, item }) => `${kind}:${item._id}`} stickySectionHeadersEnabled={false}
          contentContainerStyle={[styles.content, layout.content, layout.listContent]} keyboardShouldPersistTaps="handled"
          initialNumToRender={8} windowSize={7}
          renderSectionHeader={({ section }) => scope === 'all' && section.data.length > 0
            ? <Text accessibilityRole="header" style={[styles.heading, layout.searchHeading]}>{section.title}</Text> : null}
          renderItem={({ item }) => item.kind === 'work' ? <ExploreBook work={item.item} onMenu={setMenu}/>
            : <WriterCard writer={item.item} onChanged={writers.reload}/>}
          renderSectionFooter={({ section }) => <ListStatus resource={section.resource} moreLabel={section.moreLabel}/>}
          ListFooterComponent={empty ? <Empty title={resultsEmpty}/> : null}
          onEndReached={more} onEndReachedThreshold={0.4}/>
      : <View style={[styles.content, layout.content, layout.status]}><Empty title="Aramak için en az 2 karakter yaz."/></View>)}
    {menu && <BookMenu work={menu} close={() => setMenu(undefined)}/>}
  </SafeAreaView>;
}

const layout = StyleSheet.create({
  content: { maxWidth: 820, paddingHorizontal: spacing.gutter, paddingVertical: 0 },
  header: { paddingTop: spacing.group, gap: spacing.fine },
  list: { flex: 1 },
  hidden: { display: 'none' },
  listContent: { paddingTop: spacing.fine, paddingBottom: spacing.section },
  searchHeading: { paddingTop: spacing.inset },
  status: { alignItems: 'flex-start', paddingVertical: spacing.group },
  filters: { borderBottomWidth: StyleSheet.hairlineWidth },
  filterActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.group },
  filterOptions: { gap: spacing.group },
});

export default function Explore() {
  const { user } = useSession();
  const account = user?._id || 'guest';
  return <ExploreContent key={account} account={account}/>;
}
