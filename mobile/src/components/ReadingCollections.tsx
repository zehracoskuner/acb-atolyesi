import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { bookmarkColors, defaultBookmarkColor } from '../../../shared/bookmarkColors.js';
import type { WorkBookmark } from '../offlineReading';
import type { Work } from '../types';
import { BookCover } from './BookCover';
import { iconSize, spacing, typography, useUI } from '../ui';

export type BookmarkCollection = { work: Work; marks: WorkBookmark[] };
export function bookmarkCollections(marks: WorkBookmark[], books: Work[] = []): BookmarkCollection[] {
  const known = new Map(books.map(book => [book._id, book]));
  const groups = new Map<string, BookmarkCollection>();
  for (const mark of [...marks].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))) {
    if (!groups.has(mark.workId)) groups.set(mark.workId, {
      work: known.get(mark.workId) ?? { _id: mark.workId, title: mark.workTitle || 'Eser ayraçları', coverImage: mark.coverImage }, marks: [],
    });
    groups.get(mark.workId)!.marks.push(mark);
  }
  return [...groups.values()];
}

export function CollectionRow({ work, detail, marks, onPress }: { work: Work; detail: string; marks?: WorkBookmark[]; onPress: () => void }) {
  const { colors, styles } = useUI();
  return <Pressable accessibilityRole="button" accessibilityLabel={`${work.title} · ${detail}`} onPress={onPress}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: spacing.inset, minHeight: 70, paddingVertical: spacing.group,
      borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, backgroundColor: pressed ? colors.pressedSurface : 'transparent' })}>
    <BookCover work={work} width={36}/>
    <View style={{ flex: 1, gap: spacing.fine }}><Text style={[typography.subtitle, { color: colors.textPrimary }]}>{work.title}</Text><Text style={styles.metadata}>{detail}</Text></View>
    {marks && <View style={{ flexDirection: 'row', gap: 4 }}>{marks.slice(0, 3).map(mark => {
      const color = bookmarkColors[mark.color ?? defaultBookmarkColor] || bookmarkColors.honey;
      return <View key={mark.id} style={{ backgroundColor: color.paper, width: 17, height: 23, borderRadius: 4, justifyContent: 'center', alignItems: 'center' }}>
        <Ionicons name="bookmark" color={color.ink} size={10}/>
      </View>;
    })}</View>}
    <Ionicons name="chevron-forward-outline" size={iconSize.inline} color={colors.iconSecondary}/>
  </Pressable>;
}
