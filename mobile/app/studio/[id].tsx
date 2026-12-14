import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../src/api';
import { chapterOrderIssues, lastStudioChapter, orderedChapters } from '../../src/chapterOrder';
import { ChapterListRow, ChapterPanel } from '../../src/components/ChapterPanel';
import { MemberGate } from '../../src/components/MemberGate';
import { WorkMasthead, WorkStatus } from '../../src/components/WorkMasthead';
import { pickAndUpload } from '../../src/images';
import { useSession } from '../../src/session';
import { removeChapterDraft } from '../../src/sync';
import type { Chapter, Work } from '../../src/types';
import { Button, Chip, Empty, ErrorBox, Field, fonts, IconButton, Loading, Page, SectionHeading, TextAction, ThemedModal, Title, useAction, useUI } from '../../src/ui';
import { useResource } from '../../src/useResource';
import { WORLD_ARCHIVE_ENABLED } from '../../src/writingFeatures';

function StudioWorkContent({ id, showChapters }: { id: string; showChapters?: boolean }) {
  const { colors, styles } = useUI();
  const work = useResource<{ item: Work }>(`/works/${id}`);
  const chapters = useResource<{ items: Chapter[] }>(`/works/${id}/chapters`);
  const { user } = useSession();
  const action = useAction();
  const detailsAction = useAction();
  const chapterAction = useAction();
  const [editing, setEditing] = useState(false);
  const [coverExpanded, setCoverExpanded] = useState(false);
  const [title, setTitle] = useState(''), [description, setDescription] = useState(''), [genres, setGenres] = useState<string[]>([]);
  const genresResource = useResource<{ genres: { genre: string }[] }>(editing ? '/works/genres' : null);
  const selectableGenres = [...new Set([...(genresResource.data?.genres.map(({ genre }) => genre) ?? []), ...genres])];
  const [chaptersExpanded, setChaptersExpanded] = useState(!!showChapters);
  const [managing, setManaging] = useState<Chapter>();
  const [order, setOrder] = useState('');
  const item = work.data?.item;
  const items = useMemo(() => orderedChapters(chapters.data?.items || []), [chapters.data]);
  const continuation = lastStudioChapter(items);
  const issues = useMemo(() => chapterOrderIssues(items), [items]);
  const detailsDirty = !!item && (title !== item.title || description !== (item.description || '') || JSON.stringify(genres) !== JSON.stringify(item.genres || []));
  const closeDetails = () => {
    if (detailsAction.busy) return;
    if (!detailsDirty) { setEditing(false); return; }
    Alert.alert('Değişiklikler kaydedilmedi', 'Eser bilgilerini kaydetmeden çıkmak istiyor musun?', [
      { text: 'Düzenlemeye dön', style: 'cancel' },
      { text: 'Kaydetmeden çık', style: 'destructive', onPress: () => setEditing(false) },
    ]);
  };
  const open = (chapterId: string) => {
    router.push({ pathname: '/write/[id]', params: { id: chapterId, workId: id } });
  };
  const create = () => action.run(async () => {
    const { item: chapter } = await api<{ item: Chapter }>('/chapters', 'POST', { workId: id });
    open(chapter._id);
  });
  const patchCover = async (coverImage: string) => {
    await api(`/works/${id}`, 'PATCH', { coverImage });
    await work.reload();
  };
  const selectCover = () => action.run(async () => {
    const uploaded = await pickAndUpload<{ url: string }>('/upload');
    if (uploaded) {
      await patchCover(uploaded.url);
      setCoverExpanded(false);
    }
  });
  const manage = (chapterId: string) => {
    const chapter = items.find(entry => entry._id === chapterId);
    setManaging(chapter);
    setOrder(chapter?.order == null ? '' : String(chapter.order));
  };
  const saveOrder = () => {
    if (!managing) return;
    void chapterAction.run(async () => {
      await api(`/chapters/${managing._id}`, 'PUT', { order: Number(order) });
      await chapters.reload();
      setManaging(undefined);
    });
  };
  const deleteChapter = () => {
    if (!managing) return;
    Alert.alert(`“${managing.title}” silinsin mi?`, 'Bölüm ve düzenleme geçmişi silinecek.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Bölümü sil', style: 'destructive', onPress: () => chapterAction.run(async () => {
        await api(`/chapters/${managing._id}`, 'DELETE');
        await chapters.reload();
        setManaging(undefined);
        if (user) await removeChapterDraft(user._id, id, managing._id);
      }) },
    ]);
  };

  return <View style={{ gap: 18 }}>
    <Stack.Screen options={{ title: item?.title || 'Eser' }}/>
    {work.loading && !item && <Loading/>}
    <ErrorBox error={work.error} retry={work.reload}/>
    {item && <>
      <WorkMasthead work={item} compact
        meta={<><WorkStatus status={item.status}/>{!!item.description?.trim() && <Text numberOfLines={4} style={styles.muted}>{item.description}</Text>}</>}
        coverBusy={action.busy} coverExpanded={coverExpanded} onCoverPress={() => setCoverExpanded(expanded => !expanded)}
        coverActions={coverExpanded && <View style={[styles.row, { justifyContent: 'center', columnGap: 22 }]}>
          <TextAction title={item.coverImage ? 'Kapağı değiştir' : 'Kapak ekle'} icon="image-outline" disabled={action.busy} onPress={selectCover}/>
          {!!item.coverImage && <TextAction title="Kapağı kaldır" icon="trash-outline" disabled={action.busy} onPress={() => action.run(async () => {
            await patchCover('');
            setCoverExpanded(false);
          })}/>}
        </View>}/>
      {continuation && <Button title="Yazmaya devam et" icon="create-outline" disabled={action.busy} onPress={() => open(continuation._id)}/>}
      <View style={styles.row}>
        {continuation
          ? <TextAction title="Yeni bölüm" icon="add-outline" disabled={action.busy} onPress={create}/>
          : <Button title="Yeni bölüm" icon="add-outline" busy={action.busy} onPress={create}/>}
        <TextAction title="Eser bilgileri" icon="options-outline" onPress={() => {
          setTitle(item.title); setDescription(item.description || ''); setGenres(item.genres || []);
          setEditing(true);
        }}/>
      </View>
      <ErrorBox error={action.error}/>
      <View>
        <Pressable accessibilityRole="button" accessibilityLabel="Bölümler" accessibilityState={{ expanded: chaptersExpanded }}
          onPress={() => setChaptersExpanded(expanded => !expanded)}
          style={({ pressed }) => ({ minHeight: 52, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12,
            borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, backgroundColor: pressed ? colors.pressedSurface : 'transparent' })}>
          <Ionicons name="list-outline" size={21} color={colors.accent}/>
          <Text style={[styles.text, { flex: 1, fontFamily: fonts.semibold }]}>Bölümler</Text>
          {chapters.data && <Text style={styles.muted}>{items.length}</Text>}
          <Ionicons name={chaptersExpanded ? 'chevron-up-outline' : 'chevron-down-outline'} size={17} color={colors.iconSecondary}/>
        </Pressable>
        {chaptersExpanded && <View style={{ paddingTop: 6 }}>
          {chapters.loading && !chapters.data && <Loading/>}
          <ErrorBox error={chapters.error} retry={chapters.reload}/>
          {chapters.data && items.length === 0 && <Empty title="Henüz bölüm yok."/>}
          {issues.gaps.length > 0 && <Text style={styles.muted}>Eksik sıra {issues.gaps.join(', ')}. Bu numaralarda kayıtlı bölüm yok.</Text>}
          {issues.duplicates.length > 0 && <Text style={styles.muted}>Tekrarlanan sıra {issues.duplicates.join(', ')}</Text>}
          {issues.unnumbered && <Text style={styles.muted}>Sırası belirtilmemiş bölüm var.</Text>}
          {items.map(chapter => <ChapterListRow key={chapter._id} item={chapter} studio open={open} manage={manage}/>)}
        </View>}
      </View>
      <SectionHeading title="Proje araçları"/>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {([
          { title: 'Karakterler', icon: 'people-outline', open: () => router.push(`/characters/${id}/map`) },
          ...(WORLD_ARCHIVE_ENABLED ? [{ title: 'Dünya', icon: 'globe-outline' as const,
            open: () => router.push({ pathname: '/tools/[workId]', params: { workId: id, kind: 'world' } }) }] : []),
          { title: 'Eser notları', icon: 'journal-outline', open: () => router.push({ pathname: '/tools/[workId]', params: { workId: id, kind: 'notes' } }) },
        ] as const).map(tool => <Pressable key={tool.title} accessibilityRole="button" onPress={tool.open}
          style={({ pressed }) => ({ flexGrow: 1, flexBasis: 96, padding: 12, gap: 8, minHeight: 70, borderRadius: 10, backgroundColor: pressed ? colors.pressedSurface : colors.surfaceSecondary })}>
          <Ionicons name={tool.icon} size={21} color={colors.accent}/>
          <Text style={[styles.muted, { color: colors.textPrimary, fontFamily: fonts.medium }]}>{tool.title}</Text>
        </Pressable>)}
      </View>
    </>}
    {editing && <ThemedModal animationType="slide" onRequestClose={closeDetails}>
      <Page modal safeTop scroll={false}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { maxWidth: 600, gap: 12 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <View style={{ flex: 1 }}><Title>Eser bilgileri</Title></View>
          <IconButton icon="close-outline" label="Eser bilgilerini kapat" onPress={closeDetails}/>
        </View>
        <Field label="Eser adı" value={title} editable={!detailsAction.busy} onChangeText={setTitle}/>
        <Field label="Açıklama" multiline value={description} editable={!detailsAction.busy} onChangeText={setDescription} style={{ minHeight: 88 }}/>
        <Text accessibilityLiveRegion="polite" style={styles.muted}>Türler · {genres.length}/5 seçildi</Text>
        {genresResource.loading && !genresResource.data && <Loading/>}
        <ErrorBox error={genresResource.error} retry={genresResource.reload}/>
        <View style={[styles.row, { gap: 4 }]}>{selectableGenres.map(genre => <Chip key={genre} title={genre}
          selected={genres.includes(genre)} disabled={detailsAction.busy || genres.length >= 5 && !genres.includes(genre)}
          onPress={() => setGenres(current => current.includes(genre) ? current.filter(x => x !== genre) : current.length < 5 ? [...current, genre] : current)}/>)}</View>
        <ErrorBox error={detailsAction.error}/>
        </ScrollView>
        <View style={[styles.content, styles.row, { maxWidth: 600, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider }]}>
          <Button title="Kaydet" busy={detailsAction.busy} disabled={!detailsDirty || !title.trim() || genres.length > 5} onPress={() => detailsAction.run(async () => {
            const { item: updated } = await api<{ item: Work }>(`/works/${id}`, 'PATCH', { title: title.trim(), description, genres });
            if (updated) work.setData({ item: updated });
            else await work.reload();
            setEditing(false);
          })}/>
          <TextAction title="Vazgeç" disabled={detailsAction.busy} onPress={closeDetails}/>
        </View>
      </Page>
    </ThemedModal>}
    {managing && <ChapterPanel studio open={open} close={() => setManaging(undefined)} heading="Bölüm seçenekleri">
      <View style={{ gap: 14 }}>
        <Text style={styles.heading}>{managing.title}</Text>
        <TextAction title="Bölümü düzenle" icon="create-outline" onPress={() => { setManaging(undefined); open(managing._id); }}/>
        <Field label="Sıra numarası" keyboardType="number-pad" value={order} onChangeText={setOrder}/>
        <Button title="Sırayı kaydet" busy={chapterAction.busy} disabled={!/^\d+$/.test(order) || !Number.isSafeInteger(Number(order))} onPress={saveOrder}/>
        <ErrorBox error={chapterAction.error}/>
        <TextAction title="Bölümü sil" icon="trash-outline" disabled={chapterAction.busy} onPress={deleteChapter}/>
      </View>
    </ChapterPanel>}
  </View>;
}

function StudioWorkRoute() {
  const { id, chapters } = useLocalSearchParams<{ id: string; chapters?: string }>();
  return <Page contentStyle={{ maxWidth: 700 }}><StudioWorkContent key={id} id={id} showChapters={chapters === '1'}/></Page>;
}

export default function StudioWork() {
  return <MemberGate title="Eser"><StudioWorkRoute/></MemberGate>;
}
