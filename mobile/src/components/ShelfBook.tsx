import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { Work } from '../types';
import { fonts, IconButton, useUI } from '../ui';
import { BookCover } from './BookCover';
export function ShelfBook({ work, onMenu, flat = false }: { work: Work; onMenu?: () => void; flat?: boolean }) {
  const { colors, styles } = useUI(); const [width, setWidth] = useState(120);
  const author = work.isAnonymous ? undefined : work.author;
  const name = author?.kullaniciAdi || author?.username || 'Anonim yazar';
  const book = <Pressable testID={onMenu ? 'work-row' : undefined} accessibilityRole="button" accessibilityLabel={onMenu ? `${work.title}, ${name}, eseri aç` : `${work.title}, eseri aç`}
    accessibilityActions={onMenu ? [{ name: 'longpress', label: 'Eser menüsünü aç' }] : undefined}
    onAccessibilityAction={event => { if (event.nativeEvent.actionName === 'longpress') onMenu?.(); }}
    onLongPress={onMenu} onPress={() => router.push(`/work/${work._id}`)} onLayout={e => setWidth(Math.max(80, e.nativeEvent.layout.width - (flat ? 0 : 24)))}
    style={({ pressed }) => ({ gap: 8, paddingBottom: 20, opacity: pressed ? .7 : 1 })}>
    <View style={flat ? { alignItems: 'flex-start' } : { alignItems: 'center', padding: 12, paddingBottom: 16, backgroundColor: colors.soft, borderRadius: 14 }}><BookCover work={work} width={Math.min(width, 190)}/></View>
    <Text numberOfLines={2} style={{ fontFamily: fonts.display, fontSize: 19, lineHeight: 25, color: colors.ink }}>{work.title}</Text>
    <Text numberOfLines={1} style={[styles.muted, { fontSize: 12, lineHeight: 18 }]}>{name}</Text>
    <Text style={[styles.muted, { fontSize: 11, lineHeight: 17 }]}>{[work.genres?.[0] || work.universe?.genres?.[0], work.chapterCount ? `${work.chapterCount} bölüm` : ''].filter(Boolean).join(' · ')}</Text>
  </Pressable>;
  if (!onMenu) return book;
  return <View>
    {book}
    <View style={{ position: 'absolute', top: 8, right: 8, borderRadius: 22, backgroundColor: colors.card }}>
      <IconButton icon="ellipsis-horizontal" label={`${work.title} seçenekleri`} onPress={onMenu}/>
    </View>
  </View>;
}
