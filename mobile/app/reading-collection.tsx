import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { bookmarkPreviews } from '../src/bookmarkArchive';
import { useSession } from '../src/session';
import { MemberGate } from '../src/components/MemberGate';
import { BookmarkEditor } from '../src/components/BookmarkEditor';
import { BookDownloadAction } from '../src/components/BookDownloadAction';
import { BookCover } from '../src/components/BookCover';
import { BookmarkArchiveRow, BookmarkWorkRow, bookmarkChapterLabel } from '../src/components/BookmarkArchiveRows';
import { CollectionRow, bookmarkCollections } from '../src/components/ReadingCollections';
import { changeBookmarks, deleteDownload, listDownloads, readAllBookmarks, syncBookmarks, type DownloadMeta, type WorkBookmark } from '../src/offlineReading';
import { downloadManifest, downloadedBooks, missingDownloads, removeBookDownload } from '../src/bookDownloads';
import { Button, Empty, ErrorBox, IconButton, Page, TextAction, Title, ThemedModal, confirmDelete, spacing, useAction, useUI } from '../src/ui';

function Collection({ account, workId, kind }: { account: string; workId?: string; kind: string }) {
  const { colors, styles } = useUI();
  const [marks, setMarks] = useState<WorkBookmark[]>([]), [downloads, setDownloads] = useState<DownloadMeta[]>([]);
  const [menu, setMenu] = useState<WorkBookmark>(), [edit, setEdit] = useState<WorkBookmark>();
  const [limit, setLimit] = useState(18), [byOrder, setByOrder] = useState(false);
  const [server, setServer] = useState<Awaited<ReturnType<typeof downloadManifest>>>();
  const [previews, setPreviews] = useState<{ marks: WorkBookmark[]; downloads: DownloadMeta[]; passages: Map<string, string> }>();
  const action = useAction();
  const downloadMode = kind === 'downloads';
  const refresh = useCallback(async () => {
    setDownloads(await listDownloads(account));
    setMarks(await readAllBookmarks(account));
  }, [account]);
  useFocusEffect(useCallback(() => {
    let active = true;
    void refresh().catch(() => {});
    const check = () => { if (downloadMode && workId) void downloadManifest(workId).then(items => { if (active) setServer(items); }).catch(() => {}); };
    let disconnected = false;
    check();
    const unsubscribe = NetInfo.addEventListener(state => {
      if (state.isConnected === false || state.isInternetReachable === false) disconnected = true;
      else if (state.isConnected && disconnected) { disconnected = false; check(); }
    });
    if (!downloadMode) void syncBookmarks(account).then(() => { if (active) void refresh(); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [account, downloadMode, refresh, workId]));
  const books = useMemo(() => downloadedBooks(downloads), [downloads]);
  const collections = useMemo(() => bookmarkCollections(marks, books.map(item => item.work)), [marks, books]);
  const book = downloadMode ? books.find(item => item.work._id === workId) : undefined;
  const collection = downloadMode ? undefined : collections.find(item => item.work._id === workId);
  const source = book?.work || collection?.work;
  const pageTitle = source?.title || (downloadMode ? 'İndirilen eserler' : 'Ayraçlarım');
  const go = (id: string) => router.push({ pathname: '/reading-collection', params: { kind, workId: id } });
  const updateMark = async (item: WorkBookmark, values?: { color: WorkBookmark['color']; note: string }) => {
    await changeBookmarks(account, item.workId, item.chapterId, list => values
      ? list.map(mark => mark.id === item.id ? { ...mark, ...values } : mark) : list.filter(mark => mark.id !== item.id));
    await refresh(); void syncBookmarks(account).catch(() => {});
  };
  const visibleMarks = useMemo(() => {
    if (!collection) return [];
    const sorted = byOrder ? [...collection.marks].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity)) : collection.marks;
    return sorted.slice(0, limit);
  }, [byOrder, collection, limit]);
  useEffect(() => {
    if (!workId || !visibleMarks.length || !downloads.length) return;
    let active = true;
    void bookmarkPreviews(account, workId, visibleMarks, downloads).then(passages => {
      if (active) setPreviews({ marks: visibleMarks, downloads, passages });
    });
    return () => { active = false; };
  }, [account, downloads, visibleMarks, workId]);
  const visiblePassages = previews?.marks === visibleMarks && previews.downloads === downloads ? previews.passages : undefined;
  const missing = book && server ? missingDownloads(server, book.chapters).length : undefined;
  const authorized = server && new Set(server.map(item => item._id));
  const palette = { ...colors, panel: colors.card, toolbar: colors.card, marker: colors.muted, bookmark: colors.accent, selection: colors.pale };
  const count = book && (server?.length ?? book.work.chapterCount);
  return <Page contentStyle={downloadMode ? undefined : layout.archive}><Title>{pageTitle}</Title><ErrorBox error={action.error}/>
    {!workId && (downloadMode ? books.slice(0, limit).map(item => <CollectionRow key={item.work._id} work={item.work}
      detail={item.work.chapterCount ? `${item.chapters.length} / ${item.work.chapterCount} bölüm cihazda` : `${item.chapters.length} bölüm cihazda`} onPress={() => go(item.work._id)}/> )
      : <View>{collections.slice(0, limit).map(item => <BookmarkWorkRow key={item.work._id} collection={item} open={() => go(item.work._id)}/>)}</View>)}
    {!workId && (downloadMode ? books.length : collections.length) === 0 && <Empty title={downloadMode ? 'Henüz indirilmiş eser yok.' : 'Henüz ayracın yok.'}/>}
    {!workId && (downloadMode ? books.length : collections.length) > limit && <TextAction title="Daha fazla göster" onPress={() => setLimit(value => value + 18)}/>}
    {book && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><BookCover work={book.work} width={46}/>
      <Text style={styles.muted}>{count ? `${book.chapters.length} / ${count} bölüm cihazda` : `${book.chapters.length} bölüm cihazda`}{missing ? ` · ${missing} güncelleme` : ''}</Text>
    </View>}
    {!!workId && !source && <Empty title={downloadMode ? 'Bu eserin cihazda kopyası yok.' : 'Bu eserde ayraç yok.'}/>}
    {book && <>
      <View style={styles.row}>
        {server && !!missing && <BookDownloadAction account={account} work={book.work} actionTitle="Güncelle" onChanged={() => {
          void refresh(); void downloadManifest(book.work._id).then(setServer).catch(() => {});
        }}/>}
        <TextAction title="İndirmeyi kaldır" icon="trash-outline" onPress={() => confirmDelete('Kitabın çevrimdışı kopyası kaldırılsın mı?', () => action.run(async () => {
          await removeBookDownload(account, book.work._id); await refresh();
        }))}/>
      </View>
      {book.chapters.filter(item => !authorized || authorized.has(item.chapter._id)).map(({ chapter }) => <View key={chapter._id} style={{ borderBottomWidth: 1, borderColor: colors.divider }}>
        <TextAction title={`${chapter.order ?? ''}${chapter.order != null ? '. ' : ''}${chapter.title}`} icon="book-outline" onPress={() => router.push({ pathname: '/read/[workId]/[chapterId]',
          params: { workId: book.work._id, chapterId: chapter._id, mode: 'download' } })}/>
        <TextAction title="Bölümü cihazdan kaldır" onPress={() => action.run(async () => { await deleteDownload(account, book.work._id, chapter._id); await refresh(); })}/>
      </View>)}
    </>}
    {collection && <>
      <View style={[layout.archiveToolbar, { borderColor: colors.divider }]}>
        <Text style={styles.metadata}>{collection.marks.length} ayraç</Text>
        {collection.marks.length > 1 && <TextAction title={byOrder ? 'Sıralama · Bölüm' : 'Sıralama · Tarih'} icon="swap-vertical-outline"
          onPress={() => setByOrder(value => !value)}/>}
      </View>
      <View>{visibleMarks.map(mark => <BookmarkArchiveRow key={mark.id} mark={mark} title={collection.work.title}
        passage={visiblePassages?.get(mark.id)} options={() => setMenu(mark)} open={() => router.push({
          pathname: '/read/[workId]/[chapterId]', params: { workId: mark.workId, chapterId: mark.chapterId, bookmarkId: mark.id, mode: 'start' },
        })}/>)}</View>
      {collection.marks.length > limit && <TextAction title="Daha fazla ayraç" onPress={() => setLimit(value => value + 18)}/>}
    </>}
    {menu && <ThemedModal animationType="slide" onRequestClose={() => setMenu(undefined)}><Page modal safeTop contentStyle={layout.menu}>
      <View style={layout.menuHeader}>
        <Text accessibilityRole="header" style={[styles.heading, layout.menuTitle]}>Ayraç seçenekleri</Text>
        <IconButton icon="close-outline" label="Kapat" onPress={() => setMenu(undefined)}/>
      </View>
      <Text style={styles.metadata}>{bookmarkChapterLabel(menu)}</Text>
      {!!menu.note?.trim() && <View style={[layout.fullNote, { borderColor: colors.divider }]}>
        <Text style={styles.metadata}>Kişisel not</Text>
        <Text style={styles.text}>{menu.note.trim()}</Text>
      </View>}
      <TextAction title="Düzenle" icon="create-outline" onPress={() => { setEdit(menu); setMenu(undefined); }}/>
      <TextAction title="Ayracı sil" icon="trash-outline" onPress={() => { const item = menu; setMenu(undefined); confirmDelete('Bu ayraç silinsin mi?', () => action.run(() => updateMark(item))); }}/>
    </Page></ThemedModal>}
    {edit && <BookmarkEditor title="Ayracı düzenle" initial={edit} palette={palette} close={() => setEdit(undefined)} onSave={values => updateMark(edit, values)}/>}
    {!!workId && !source && <Button secondary title="Kütüphaneye dön" onPress={() => router.replace('/library')}/>}
  </Page>;
}

const layout = StyleSheet.create({
  archive: { maxWidth: 620, gap: spacing.group },
  archiveToolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
    minHeight: spacing.touch, columnGap: spacing.inset, borderBottomWidth: StyleSheet.hairlineWidth },
  menu: { maxWidth: 620, gap: spacing.group },
  menuHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.group },
  menuTitle: { flex: 1, minWidth: 0 },
  fullNote: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.inset, gap: spacing.fine },
});

export default function ReadingCollection() {
  const { kind = 'marks', workId } = useLocalSearchParams<{ kind?: string; workId?: string }>();
  const account = useSession().user?._id;
  return <MemberGate title="Kütüphane">{account && <Collection key={`${account}:${kind}:${workId}`} account={account} kind={kind} workId={workId}/>}</MemberGate>;
}
