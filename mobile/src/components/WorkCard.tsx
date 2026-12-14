import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useUI } from '../ui';
import { BookCover } from './BookCover';
import { PublishedLabel } from './WorkMasthead';
import type { Work } from '../types';
export function WorkCard({ work, studio, onPress }: { work: Work; studio?: boolean; onPress?: () => void }) {
  const { colors, styles } = useUI();
  return <Pressable accessibilityRole="button" accessibilityLabel={`${work.title}, ${studio ? 'atölyeyi aç' : 'eseri aç'}`} onPress={onPress || (() => router.push(studio ? `/studio/${work._id}` : `/work/${work._id}`))} style={({ pressed }) => ({ flexDirection: 'row', gap: 17, paddingVertical: 19, borderBottomWidth: 1, borderColor: colors.line, opacity: pressed ? .65 : 1 })}>
    <BookCover work={work} width={78}/>
    <View style={{ flex: 1, minWidth: 0, gap: 5, justifyContent: 'center' }}><Text numberOfLines={2} style={styles.heading}>{work.title}</Text>
      {studio ? work.status === 'published' && <PublishedLabel/> : <Text style={[styles.muted, { fontSize: 13 }]}>{work.author?.kullaniciAdi || work.author?.username || 'Anonim yazar'}</Text>}
      {!!(work.genres || work.universe?.genres || []).length && <Text numberOfLines={1} style={[styles.muted, { color: colors.accent, fontSize: 12 }]}>{(work.genres || work.universe?.genres || []).join(' / ')}</Text>}
      {work.chapterCount !== undefined && <Text style={[styles.muted, { fontSize: 12 }]}>{work.chapterCount} bölüm</Text>}
    </View>
    <View style={{ alignSelf: 'center' }}><Ionicons name="chevron-forward-outline" size={18} color={colors.muted}/></View>
  </Pressable>;
}
