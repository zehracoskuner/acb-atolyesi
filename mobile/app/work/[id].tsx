import { router, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSession } from '../../src/session';
import { joinAtelier } from '../../src/components/MemberGate';
import { api } from '../../src/api';
import { discardClearedPosition, preferredReadingPosition, readPosition, type ReadingPosition, type RemoteReadingPosition } from '../../src/reading';
import { useResource } from '../../src/useResource';
import type { Work, Chapter } from '../../src/types';
import { orderedChapters } from '../../src/chapterOrder';
import { ChapterPanel } from '../../src/components/ChapterPanel';
import { BookCover } from '../../src/components/BookCover';
import { SocialButton } from '../../src/components/SocialButton';
import { ReaderComments } from '../../src/components/ReaderComments';
import { FocusedScrollView } from '../../src/components/KeyboardViewport';
import { BookDownloadAction } from '../../src/components/BookDownloadAction';
import { Avatar, Button, ErrorBox, fonts, Loading, Page, SectionHeading, TextAction, useAction, useUI } from '../../src/ui';

type WorkDetailItem = Work & { author?: NonNullable<Work['author']> & { avatarUrl?: string | null } };
const noop = () => {};

export default function WorkDetail() {
  const { colors, styles } = useUI(); const { user } = useSession();
  const { width, height } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>(); const action = useAction();
  const work = useResource<{ item: WorkDetailItem }>(`/public/works/${id}`); const chapters = useResource<{ items: Chapter[] }>(`/public/works/${id}/chapters`);
  const library = useResource<{ inLibrary: boolean }>(user ? `/library/check/${id}` : null); const like = useResource<{ liked: boolean; likeCount: number }>(user ? `/likes/check/${id}` : null);
  const progress = useResource<RemoteReadingPosition>(user ? `/reading-progress/${id}` : null);
  const userId = user?._id;
  const [local, setLocal] = useState<{ accountId: string; position: ReadingPosition } | null>(null);
  const [chapterPanel, setChapterPanel] = useState(false);
  const commentBack = useRef<(() => boolean) | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    setLocal(null);
    if (userId) void readPosition(userId, id).then(position => {
      if (active && position) setLocal({ accountId: userId, position });
    }).catch(() => {});
    return () => { active = false; };
  }, [id, userId]));
  const clearedAt = progress.data?.found === false ? progress.data.clearedAt : undefined;
  useEffect(() => {
    if (userId && clearedAt !== undefined) void discardClearedPosition(userId, id, clearedAt).catch(() => {});
  }, [clearedAt, id, userId]);
  const items = orderedChapters(chapters.data?.items || []);
  const first = items[0]?._id;
  const position = local && local.accountId === userId && local.position.storyId === id ? local.position : null;
  const savedPosition = preferredReadingPosition(id, position, progress.data);
  const saved = savedPosition?.chapterId;
  const savedIndex = items.findIndex(chapter => chapter._id === saved);
  const finished = savedIndex >= 0 && (savedPosition?.scrollPosition ?? 0) >= 100;
  const next = finished ? items[savedIndex + 1]?._id : undefined;
  const canResume = !!saved && !finished && (!chapters.data || savedIndex >= 0);
  const start = next || (canResume ? saved : first);
  const readTitle = next ? 'Sonraki bölümü oku' : finished ? 'Baştan oku' : canResume ? 'Kaldığım yerden oku' : user ? 'Okumaya başla' : 'Önizlemeyi oku';
  const openReading = () => {
    if (start) router.push({ pathname: '/read/[workId]/[chapterId]', params: { workId: id, chapterId: start, mode: canResume ? 'resume' : 'start' } });
  };
  const item = work.data?.item;
  const genres = item?.genres?.length ? item.genres : item?.universe?.genres;
  const author = item?.isAnonymous ? undefined : item?.author;
  const authorId = author?._id;
  const name = author?.kullaniciAdi || author?.username || 'Anonim yazar';
  const description = item?.description?.trim();
  const preface = item?.preface?.trim();
  const chapterCount = chapters.data ? items.length : item?.chapterCount;
  const meta = [...(genres ?? []), ...(chapterCount === undefined ? [] : [`${chapterCount} bölüm`])].join(' · ');
  const coverWidth = Math.min(228, Math.round(width * .56), Math.max(132, Math.round(height * .33)));
  const openChapter = (chapterId: string) => {
    setChapterPanel(false);
    const target = { pathname: '/read/[workId]/[chapterId]' as const, params: { workId: id, chapterId, mode: 'start' } };
    if (!user && chapterId !== first) joinAtelier(target);
    else router.push(target);
  };
  return <Page scroll={false}>
    <FocusedScrollView testID="work-detail-scroll" style={{ flex: 1 }} contentContainerStyle={[layout.column, { paddingTop: 16, paddingBottom: 26, gap: 22 }]}>
      {work.loading && !item && <Loading/>}
      <ErrorBox error={work.error} retry={work.reload}/>
      {item && <>
        <View style={{ alignItems: 'center', gap: 18 }}>
          <View style={{ borderRadius: 5, boxShadow: '0px 7px 20px rgba(0, 0, 0, 0.22)' }}>
            <BookCover work={{ ...item, author }} width={coverWidth} aspectRatio={2 / 3}/>
          </View>
          <View style={{ alignItems: 'center', width: '100%', gap: 2 }}>
            <Text accessibilityRole="header" style={[styles.title, { fontSize: 32, lineHeight: 40, textAlign: 'center' }]}>{item.title}</Text>
            {authorId ? <Pressable accessibilityRole="button" accessibilityLabel="Yazar profilini aç" onPress={() => router.push(`/profile/${authorId}`)}
              style={({ pressed }) => [layout.byline, { opacity: pressed ? .68 : 1 }]}>
              <Avatar name={name} uri={author?.avatarUrl ?? undefined} size={24}/>
              <Text style={[styles.muted, { color: colors.accent, fontFamily: fonts.semibold, flexShrink: 1 }]}>{name}</Text>
              <Ionicons name="chevron-forward-outline" size={14} color={colors.accent} accessible={false}/>
            </Pressable> : <Text style={styles.muted}>{name}</Text>}
            {!!meta && <Text style={[styles.muted, { textAlign: 'center' }]}>{meta}</Text>}
          </View>
        </View>
        {item.contentWarning && <View style={{ borderLeftWidth: 2, borderColor: colors.warning, backgroundColor: colors.warningSurface, padding: 12, gap: 8 }}>
          <Text style={styles.text}>Bu eserde hassas içerik bulunuyor. Okumadan önce içerik uyarısını kabul et.</Text>
          <Button secondary busy={action.busy} title="Uyarıyı okudum, devam etmek istiyorum" onPress={() => !user ? joinAtelier(`/work/${id}`) : action.run(async () => { await api(`/public/works/${id}/mature-acknowledgement`, 'POST', {}); openReading(); })}/>
        </View>}
        {!!description && <View style={{ gap: 8 }}><SectionHeading title="Açıklama"/><Text style={styles.prose}>{description}</Text></View>}
        {!!preface && preface !== description && <View style={{ borderLeftWidth: 2, borderColor: colors.divider, paddingLeft: 14 }}>
          <Text style={[styles.prose, { fontFamily: fonts.italic, color: colors.textSecondary }]}>{preface}</Text>
        </View>}
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, paddingTop: 6 }}>
          <View style={[styles.row, { gap: 2 }]}>
            <SocialButton disabled={action.busy || (!!user && !like.data)} selected={!!like.data?.liked} icon={like.data?.liked ? 'heart' : 'heart-outline'}
              title={like.data?.likeCount ? `${like.data.likeCount} beğeni` : like.data?.liked ? 'Beğenildi' : 'Beğen'} label={like.data?.liked ? 'Eser beğenisini geri al' : 'Eseri beğen'}
              onPress={() => !user ? joinAtelier(`/work/${id}`) : action.run(async () => { const r = await api<{ liked: boolean; likeCount: number }>('/likes', 'POST', { workId: id, liked: !like.data?.liked }); like.setData(r); })}/>
            {!item.isOwner && <SocialButton disabled={action.busy || !library.data} selected={!!library.data?.inLibrary} icon={library.data?.inLibrary ? 'bookmark' : 'bookmark-outline'} title={library.data?.inLibrary ? 'Rafımda' : 'Rafıma ekle'} onPress={() => action.run(async () => { await api(library.data?.inLibrary ? `/library/${id}` : '/library', library.data?.inLibrary ? 'DELETE' : 'POST', { workId: id }); await library.reload(); })}/>}
          </View>
          {userId && <BookDownloadAction account={userId} work={item}/>}
          <ErrorBox error={action.error}/>
          {!item.isOwner && <TextAction title="Eseri bildir" onPress={() => router.push({ pathname: '/report', params: { targetId: id, targetType: 'work' } })}/>}
        </View>
        <View style={{ gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, paddingTop: 14 }}>
          <SectionHeading title="Eser yorumları"/>
          <ReaderComments key={`${userId || 'guest'}:${id}`} workId={id} userId={userId} version=""
            workTitle={item.title} chapterTitle="" onChanged={noop} onTotal={noop} onLogin={() => joinAtelier(`/work/${id}`)}
            onProfile={profileId => router.push(`/profile/${profileId}`)} backHandler={commentBack}
            palette={{ ...colors, panel: colors.card, toolbar: colors.card, marker: colors.muted, bookmark: colors.accent, selection: colors.pale }}/>
        </View>
      </>}
    </FocusedScrollView>
    {item && <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, backgroundColor: colors.navigationSurface }}>
      <View style={[layout.column, { paddingVertical: 10 }]}>
        <View style={layout.readingActions}>
          <Button title={readTitle} icon="book-outline" disabled={!start}
            style={[layout.button, { flexGrow: 1, flexBasis: 150 }]} onPress={openReading}/>
          <Button secondary title="Bölümler" style={layout.button}
            onPress={() => setChapterPanel(true)}/>
        </View>
        {canResume && first && <TextAction title="Başlangıçtan oku" onPress={() => openChapter(first)}/>}
      </View>
    </View>}
    {chapterPanel && <ChapterPanel chapters={items} activeId={canResume || finished ? saved : undefined} loading={chapters.loading} error={chapters.error}
      retry={chapters.reload} close={() => setChapterPanel(false)} open={openChapter}/>}
  </Page>;
}

const layout = StyleSheet.create({
  column: { width: '100%', maxWidth: 660, alignSelf: 'center', paddingHorizontal: 20 },
  byline: { minHeight: 44, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 6 },
  readingActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 8 },
  button: { borderRadius: 8, minHeight: 48 },
});
