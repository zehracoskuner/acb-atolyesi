import { MemberGate } from '../../src/components/MemberGate';
import { TabPage } from '../../src/components/TabHeaderActions';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useResource } from '../../src/useResource';
import { useSync } from '../../src/sync';
import { useSession } from '../../src/session';
import { listDownloads, readAllBookmarks, syncBookmarks, type DownloadMeta, type WorkBookmark } from '../../src/offlineReading';
import { downloadedBooks } from '../../src/bookDownloads';
import { SyncBatchError } from '../../src/syncResult';
import type { Progress, Work } from '../../src/types';
import { ShelfBook } from '../../src/components/ShelfBook';
import { BookCover } from '../../src/components/BookCover';
import { CollectionRow, bookmarkCollections } from '../../src/components/ReadingCollections';
import { readingContinuation } from '../../src/readerModel';
import { Empty, ErrorBox, Loading, SectionHeading, TextAction, spacing, useUI } from '../../src/ui';

function LibraryContent({ account }: { account: string }) {
  const { colors, styles, wide } = useUI(); const { width, fontScale } = useWindowDimensions();
  const columns = fontScale > 1.4 ? 1 : wide ? 3 : 2;
  const library = useResource<{ items: Work[] }>('/library');
  const progress = useResource<{ items: Progress[] }>('/reading-progress');
  const sync = useSync();
  const [downloads, setDownloads] = useState<DownloadMeta[]>([]), [marks, setMarks] = useState<WorkBookmark[]>([]);
  const [localError, setLocalError] = useState<unknown>();
  useFocusEffect(useCallback(() => {
    let active = true;
    const read = async () => {
      try {
        const [downloaded, bookmarks] = await Promise.all([listDownloads(account), readAllBookmarks(account)]);
        if (active) { setDownloads(downloaded); setMarks(bookmarks); setLocalError(undefined); }
      } catch (error) { if (active) setLocalError(error); }
    };
    void read();
    if (sync.online) void syncBookmarks(account).then(read).catch(() => {});
    return () => { active = false; };
  }, [account, sync.online]));
  const issues = sync.issues.filter(item => item.kind === 'reading' || (item.kind === 'storage' && item.id === 'reading'));
  const books = downloadedBooks(downloads);
  const collections = bookmarkCollections(marks, [...(library.data?.items || []), ...books.map(item => item.work)]);
  const openCollection = (kind: 'marks' | 'downloads', workId?: string) =>
    router.push({ pathname: '/reading-collection', params: { kind, workId } });
  return <TabPage title="Kütüphane">
    {progress.loading && <Loading/>}<ErrorBox error={progress.error} retry={progress.reload}/>
    {!!progress.data?.items.length && <><SectionHeading title="Okumaya devam et"/>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.inset }}>{progress.data.items.map(item => {
        const entry = readingContinuation(item);
        const author = item.story.author?.kullaniciAdi || item.story.author?.username;
        return <Pressable key={item.story._id} accessibilityRole="button" accessibilityLabel={`${item.story.title} · ${entry.action}`}
          onPress={() => router.push(entry.route)} style={({ pressed }) => [styles.card, { width: Math.min(width - spacing.gutter * 2, 380),
            gap: spacing.group, backgroundColor: pressed ? colors.pressedSurface : colors.surfaceSecondary }]}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <BookCover work={item.story} width={56}/><View style={{ flex: 1, gap: 4, justifyContent: 'center' }}>
              <Text style={[styles.heading, { fontSize: 20, lineHeight: 26 }]}>{item.story.title}</Text>
              {!!author && <Text style={styles.muted}>{author}</Text>}
              <Text style={styles.metadata}>{item.chapter.title} · %{entry.percent}</Text>
              <Text style={[styles.muted, { color: colors.accent }]}>{entry.action}</Text>
            </View>
          </View>
          <View accessibilityRole="progressbar" accessibilityLabel={item.chapter.title} accessibilityValue={{ min: 0, max: 100, now: entry.percent }}
            style={{ height: 3, borderRadius: 3, backgroundColor: colors.border }}>
            <View style={{ height: 3, borderRadius: 3, backgroundColor: colors.accent, width: `${entry.percent}%` }}/>
          </View>
        </Pressable>;
      })}</ScrollView>
    </>}
    <ErrorBox error={issues.length ? new SyncBatchError(issues, false) : null} retry={sync.sync}/>
    <SectionHeading title="Eserler" detail={library.data?.items.length ? `${library.data.items.length} eser` : undefined}/>
    {Platform.OS !== 'web' && <TextAction title="Kütüphanede ara" icon="search-outline" onPress={() => router.push('/library-search')}/>}
    {library.loading && <Loading/>}<ErrorBox error={library.error} retry={library.reload}/>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>{library.data?.items.map(work =>
      <View key={work._id} style={{ width: columns === 1 ? '100%' : columns === 2 ? '47.5%' : '31%' }}><ShelfBook work={work}/></View>)}</View>
    {library.data?.items.length === 0 && <><Empty title="Rafında henüz eser yok."/><TextAction title="Eser keşfet" icon="compass-outline" onPress={() => router.push('/explore')}/></>}
    <ErrorBox error={localError}/>
    {!!collections.length && <View><SectionHeading title="Ayraçlarım"/>
      {collections.slice(0, 2).map(item => <CollectionRow key={item.work._id} work={item.work} detail={`${item.marks.length} ayraç`} marks={item.marks}
        onPress={() => openCollection('marks', item.work._id)}/>)}
      <TextAction title="Tüm ayraç koleksiyonları" icon="chevron-forward-outline" onPress={() => openCollection('marks')}/>
    </View>}
    <View><SectionHeading title="İndirilen eserler"/>
      {books.slice(0, 2).map(item => <CollectionRow key={item.work._id} work={item.work}
        detail={item.work.chapterCount ? `${item.chapters.length} / ${item.work.chapterCount} bölüm cihazda` : `${item.chapters.length} bölüm cihazda`}
        onPress={() => openCollection('downloads', item.work._id)}/>)}
      {books.length ? <TextAction title="Tüm indirilen eserler" icon="chevron-forward-outline" onPress={() => openCollection('downloads')}/>
        : <Text style={styles.muted}>Henüz indirilmiş eser yok.</Text>}
    </View>
    <TextAction title="Okuma listelerim" icon="albums-outline" onPress={() => router.push('/lists')}/>
  </TabPage>;
}
export default function Library() {
  const account = useSession().user?._id;
  return <MemberGate tab title="Kütüphane" returnTo="/library">{account && <LibraryContent key={account} account={account}/>}</MemberGate>;
}
