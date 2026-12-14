import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSession } from '../session';
import type { FeedItem } from '../types';
import { Avatar, fonts, useUI } from '../ui';
import { BookCover } from './BookCover';

type FeedWork = NonNullable<FeedItem['work']>;

export function FeedAvatar({ name, uri, size = 42 }: { name?: string; uri?: string; size?: number }) {
  const [failed, setFailed] = useState<string>();
  const url = uri?.trim();
  return url && url !== failed
    ? <Image key={url} source={{ uri: url }} onError={() => setFailed(url)} accessible={false}
        accessibilityIgnoresInvertColors style={{ width: size, height: size, borderRadius: size / 2 }}/>
    : <Avatar name={name} size={size}/>;
}

export function FeedPost({ item, details, actions, options, menu, children }: React.PropsWithChildren<{
  item: FeedItem;
  details?: string;
  actions?: React.ReactNode;
  options?: React.ReactNode;
  menu?: React.ReactNode;
}>) {
  const { colors } = useUI();
  const { user } = useSession();
  const author: FeedItem['author'] = user && user._id === item.author?._id ? user : item.author;
  const name = item.fictionalCharacter?.name || author?.displayName || author?.kullaniciAdi || 'Kaldırılmış kullanıcı';
  const date = new Date(item.createdAt);
  const time = Number.isFinite(+date) ? date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }) : '';
  const metadata = [time, details, item.publicationDateEstimated && 'Eski kayıt'].filter(Boolean).join(' · ');
  const openProfile = () => { if (author?._id) router.push(`/profile/${author._id}`); };

  return <View testID="feed-post" style={layout.post}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${name} profilini aç`} disabled={!author?._id} onPress={openProfile}
      style={({ pressed }) => [layout.avatarTarget, { opacity: pressed ? .65 : 1 }]}>
      <FeedAvatar name={name} uri={author?.avatarUrl}/>
    </Pressable>
    <View style={layout.main}>
      <Pressable accessible={false} focusable={false} disabled={!author?._id}
        onPress={openProfile} style={({ pressed }) => [layout.byline, { opacity: pressed ? .65 : 1 }]}>
        <Text style={[layout.name, { color: colors.ink }]}>{name}
          {!!metadata && <Text style={[layout.meta, { color: colors.muted }]}> · {metadata}</Text>}
        </Text>
      </Pressable>
      <View style={layout.content}>{children}</View>
      {(actions || options) && <View style={layout.interactions} testID="feed-post-actions">
        <View style={layout.actions}>{actions}</View>
        {options}
      </View>}
      {menu && <View style={[layout.menu, { borderColor: colors.line }]}>{menu}</View>}
    </View>
  </View>;
}

export function FeedWorkLink({ work, short = false }: { work: FeedWork; short?: boolean }) {
  const { colors } = useUI();
  const title = work.title || 'Eser';
  return <Pressable accessibilityRole="button" accessibilityLabel={`${title} detayını aç`} onPress={() => router.push(`/work/${work._id}`)}
    style={({ pressed }) => [layout.workTarget, !short && layout.workPreview, {
      borderColor: colors.line, backgroundColor: pressed ? colors.soft : 'transparent',
    }]}>
    {!short && work.coverImage
      ? <BookCover work={{ ...work, title, coverImage: work.coverImage }} width={21} resizeMode="contain"/>
      : <Ionicons name="book-outline" size={short ? 15 : 17} color={colors.accent} accessible={false}/>}
    <Text numberOfLines={1} style={[layout.linkText, { color: colors.accent }]}>{title}</Text>
    {!short && <Ionicons name="chevron-forward-outline" size={13} color={colors.muted} accessible={false}/>}
  </Pressable>;
}

export function FeedChapterPreview({ work, chapter, busy, open }: {
  work: FeedWork;
  chapter: NonNullable<FeedItem['chapter']>;
  busy: boolean;
  open: () => void;
}) {
  const { colors } = useUI();
  const title = chapter.title || 'Bölüm';
  return <Pressable testID="feed-chapter-preview" accessibilityRole="button" accessibilityLabel={`${title}, bölümü oku`} disabled={busy}
    accessibilityState={{ disabled: busy }} onPress={open}
    style={({ pressed }) => [layout.chapter, { borderColor: colors.accent, backgroundColor: pressed ? colors.soft : 'transparent', opacity: busy ? .6 : 1 }]}>
    <View style={layout.chapterCopy}>
      <Text style={[layout.chapterTitle, { color: colors.ink }]}>{title}</Text>
      <Text style={[layout.meta, { color: colors.muted }]}>{chapter.order == null ? 'Yeni bölüm' : `${chapter.order}. bölüm yayımlandı`}</Text>
    </View>
    <BookCover work={{ ...work, title: work.title || 'Eser', coverImage: work.coverImage ?? undefined }} width={34} resizeMode="contain"/>
    <Ionicons name="chevron-forward-outline" size={14} color={colors.accent} accessible={false}/>
  </Pressable>;
}

const layout = StyleSheet.create({
  post: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 14, paddingTop: 11, gap: 9 },
  avatarTarget: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  main: { flex: 1, minWidth: 0 },
  byline: { paddingTop: 1, paddingBottom: 3, alignSelf: 'flex-start', maxWidth: '100%' },
  name: { fontSize: 15, lineHeight: 21, fontFamily: fonts.semibold },
  meta: { fontSize: 13, lineHeight: 18, fontFamily: fonts.body },
  content: { gap: 5 },
  interactions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginLeft: -9 },
  actions: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  menu: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16, borderTopWidth: StyleSheet.hairlineWidth },
  workTarget: { alignSelf: 'flex-start', maxWidth: '100%', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  workPreview: { borderLeftWidth: 2, paddingHorizontal: 9, paddingVertical: 2 },
  linkText: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontFamily: fonts.medium },
  chapter: { flexDirection: 'row', alignItems: 'center', gap: 8, borderLeftWidth: 2, paddingLeft: 9, paddingVertical: 2 },
  chapterCopy: { flex: 1, minWidth: 0, gap: 1 },
  chapterTitle: { fontSize: 17, lineHeight: 22, fontFamily: fonts.display },
});
