import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { api } from '../api';
import { useSession } from '../session';
import { useResource } from '../useResource';
import type { Work, FictionalCharacter } from '../types';
import { BookCover } from './BookCover';
import { Avatar, Button, ErrorBox, fonts, IconButton, Loading, Page, spacing, TextAction, Title, useAction, useUI, ThemedModal } from '../ui';

export interface ExploreWriter { _id: string; kullaniciAdi: string; avatarUrl?: string; bio?: string; isFollowedByMe?: boolean; fictionalCharacter?: FictionalCharacter }

export function ExploreBook({ work, onMenu }: { work: Work; onMenu: (work: Work) => void }) {
  const { colors, styles } = useUI();
  const { width, fontScale } = useWindowDimensions();
  const author = work.isAnonymous ? undefined : work.author;
  const name = author?.kullaniciAdi || author?.username || (work.isAnonymous ? 'Anonim yazar' : 'Yazar bilgisi yok');
  const genre = (work.genres?.length ? work.genres : work.universe?.genres)?.filter(Boolean).join(' · ');
  const description = work.description?.replace(/\s+/g, ' ').trim();
  const coverWidth = width / Math.max(1, fontScale) < 275 ? 56 : 72;
  const openMenu = () => onMenu(work);
  return <View style={[layout.work, { borderColor: colors.divider }]}>
    <Pressable testID="work-row" accessibilityRole="button" accessibilityLabel={`${work.title}, ${name}, eseri aç`}
      accessibilityHint={[genre, description && description.slice(0, 160)].filter(Boolean).join('. ') || undefined}
      accessibilityActions={[{ name: 'longpress', label: 'Eser menüsünü aç' }]}
      onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'longpress') openMenu(); }}
      onPress={() => router.push(`/work/${work._id}`)} onLongPress={openMenu}
      style={({ pressed }) => [layout.workAction, { backgroundColor: pressed ? colors.pressedSurface : 'transparent' }]}>
      <BookCover work={{ ...work, author }} width={coverWidth}/>
      <View style={layout.workCopy}>
        <Text numberOfLines={3} style={[styles.heading, layout.workTitle]}>{work.title}</Text>
        <Text numberOfLines={1} style={[styles.muted, layout.author]}>{name}</Text>
        {!!genre && <Text numberOfLines={2} style={styles.helper}>{genre}</Text>}
        {!!description && <Text numberOfLines={2} style={styles.muted}>{description}</Text>}
      </View>
    </Pressable>
    <IconButton icon="ellipsis-horizontal" label={`${work.title} seçenekleri`} onPress={openMenu}/>
  </View>;
}

const layout = StyleSheet.create({
  work: { flexDirection: 'row', alignItems: 'flex-start', borderBottomWidth: StyleSheet.hairlineWidth },
  workAction: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.inset, paddingVertical: spacing.inset },
  workCopy: { flex: 1, minWidth: 0, gap: spacing.fine },
  workTitle: { fontFamily: fonts.display, fontSize: 19, lineHeight: 25 },
  author: { fontFamily: fonts.medium },
});

export function WriterCard({ writer, onChanged }: { writer: ExploreWriter; onChanged: () => void }) {
  const { styles, colors } = useUI(); const { user } = useSession(); const action = useAction();
  const [confirmed, setConfirmed] = useState<{ source: ExploreWriter; followed: boolean }>();
  const followed = confirmed?.source === writer ? confirmed.followed : writer.isFollowedByMe;
  const character = writer.fictionalCharacter;
  const name = character?.name || writer.kullaniciAdi;
  return <View style={{ paddingVertical: 16, gap: 10, borderBottomWidth: 1, borderColor: colors.divider }}>
    <Pressable accessibilityRole="button" accessibilityLabel={character ? `${name}, kurgusal karakter profilini aç` : `${name}, yazar profilini aç`} onPress={() => router.push(`/profile/${writer._id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Avatar name={name} uri={writer.avatarUrl} size={44}/>
      <View style={{ flex: 1 }}><Text style={[styles.text, { fontFamily: fonts.medium }]}>{name}</Text>
        {character && <Text style={styles.muted}>@{writer.kullaniciAdi} · Kurgusal karakter</Text>}
        {character?.work && <Text style={styles.muted}>{character.work.title}</Text>}
      </View>
    </Pressable>
    {!character && !!writer.bio && <Text style={styles.muted} numberOfLines={3}>{writer.bio}</Text>}
    {writer._id !== user?._id && <Button secondary busy={action.busy} title={followed ? 'Takibi bırak' : 'Takip et'} onPress={() => !user ? router.push('/auth/login') : action.run(async () => {
      const response = await api<{ following: boolean }>(`/public/profile/${writer._id}/follow`, 'POST', {});
      setConfirmed({ source: writer, followed: response.following }); onChanged();
    })}/>}<ErrorBox error={action.error}/>
  </View>;
}

export function BookMenu({ work, close }: { work: Work; close: () => void }) {
  const { user } = useSession(); const { styles } = useUI(); const action = useAction();
  const library = useResource<{ inLibrary: boolean }>(user ? `/library/check/${work._id}` : null);
  const authorId = work.isAnonymous ? undefined : work.author?._id;
  const owner = authorId === user?._id;
  return <ThemedModal visible animationType="slide" onRequestClose={close}><Page modal safeTop><TextAction title="Menüyü kapat" onPress={close}/><Title>{work.title}</Title>
    <Button secondary title="Eseri aç" onPress={() => { close(); router.push(`/work/${work._id}`); }}/>
    {authorId && <Button secondary title="Yazar profilini aç" onPress={() => { close(); router.push(`/profile/${authorId}`); }}/>}
    {!user ? <Button title="Kütüphanene eklemek için giriş yap" onPress={() => { close(); router.push('/auth/login'); }}/>
      : owner ? <Text style={styles.muted}>Bu eser senin atölyende.</Text> : <>
        {library.loading && <Loading/>}<ErrorBox error={library.error} retry={library.reload}/>
        <Button title={library.data?.inLibrary ? 'Kütüphanemden çıkar' : 'Kütüphaneme ekle'} disabled={!library.data || !!library.error || library.loading} busy={action.busy} onPress={() => action.run(async () => {
          try { await api(library.data?.inLibrary ? `/library/${work._id}` : '/library', library.data?.inLibrary ? 'DELETE' : 'POST', { workId: work._id }); }
          finally { await library.reload(); }
        })}/>
        {library.data && <Text accessibilityLiveRegion="polite" style={styles.muted}>{library.data.inLibrary ? 'Kütüphanende kayıtlı.' : 'Kütüphanende kayıtlı değil.'}</Text>}
      </>}<ErrorBox error={action.error}/>
  </Page></ThemedModal>;
}
