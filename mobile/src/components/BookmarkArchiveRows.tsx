import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { bookmarkColors, defaultBookmarkColor } from '../../../shared/bookmarkColors.js';
import type { WorkBookmark } from '../offlineReading';
import { fonts, iconSize, spacing, typography, useUI } from '../ui';
import { BookCover } from './BookCover';
import type { BookmarkCollection } from './ReadingCollections';

function BookmarkGlyph({ color, size }: { color: WorkBookmark['color']; size: number }) {
  const swatch = bookmarkColors[color ?? defaultBookmarkColor] ?? bookmarkColors[defaultBookmarkColor];
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={{ width: size, height: size }}>
    <Ionicons name="bookmark" size={size} color={swatch.paper}/>
    <Ionicons name="bookmark-outline" size={size} color={swatch.ink} style={layout.glyphOutline}/>
  </View>;
}

export function BookmarkWorkRow({ collection, open }: { collection: BookmarkCollection; open: () => void }) {
  const { colors, styles } = useUI();
  const { work, marks } = collection;
  const count = `${marks.length} ayraç`;
  return <Pressable accessibilityRole="button" accessibilityLabel={`${work.title} · ${count}`} onPress={open}
    style={({ pressed }) => [layout.work, { borderColor: colors.divider, backgroundColor: pressed ? colors.pressedSurface : 'transparent' }]}>
    <BookCover work={work} width={33}/>
    <View style={layout.workText}>
      <Text style={[styles.text, layout.workTitle]}>{work.title}</Text>
      <Text style={styles.metadata}>{count}</Text>
    </View>
    <View style={layout.workColors}>{marks.slice(0, 3).map(mark => <BookmarkGlyph key={mark.id} color={mark.color} size={12}/>)}</View>
    <Ionicons name="chevron-forward-outline" size={iconSize.inline} color={colors.iconSecondary}/>
  </Pressable>;
}

export function bookmarkChapterLabel(mark: WorkBookmark) {
  return mark.chapterTitle?.trim() || (mark.order == null ? 'Bölüm' : `${mark.order}. bölüm`);
}

export function BookmarkArchiveRow({ mark, title, passage, open, options }: {
  mark: WorkBookmark; title: string; passage?: string; open: () => void; options: () => void;
}) {
  const { colors, styles } = useUI();
  const chapter = bookmarkChapterLabel(mark);
  const date = mark.createdAt ? new Date(mark.createdAt).toLocaleDateString('tr-TR') : undefined;
  const percent = mark.location?.scrollPosition;
  const note = mark.note?.trim();
  const colorName = (bookmarkColors[mark.color ?? defaultBookmarkColor] ?? bookmarkColors[defaultBookmarkColor]).name;
  return <View style={[layout.mark, { borderColor: colors.divider }]}>
    <View style={layout.markHeader}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title} · ${chapter}`}
        accessibilityHint={[colorName, passage, 'Okuma konumunu açar.'].filter(Boolean).join('. ')} onPress={open}
        style={({ pressed }) => [layout.markOpen, pressed && { backgroundColor: colors.pressedSurface }]}>
        <View style={layout.markGlyph}><BookmarkGlyph color={mark.color} size={17}/></View>
        <View style={layout.markBody}>
          <Text style={[styles.text, typography.subtitle]}>{title}</Text>
          <View style={layout.metadata}>
            <Text style={[styles.metadata, layout.metadataText]}>{chapter}</Text>
            {Number.isFinite(percent) && <Text style={styles.metadata}>%{Math.round(percent)}</Text>}
            {!!date && <Text style={styles.metadata}>{date}</Text>}
          </View>
          {!!passage && <Text numberOfLines={3} style={[styles.prose, layout.passage]}>{passage}</Text>}
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Ayraç seçenekleri" accessibilityHint={`${title} · ${chapter}`}
        onPress={options} style={({ pressed }) => [layout.options, pressed && { backgroundColor: colors.pressedSurface }]}>
        <Ionicons name="ellipsis-horizontal" size={iconSize.action} color={colors.iconSecondary}/>
      </Pressable>
    </View>
    {!!note && <Pressable accessibilityRole="button" accessibilityLabel="Kişisel notu oku" accessibilityHint={`${title} · ${chapter}`}
      onPress={options} style={({ pressed }) => [layout.note, { borderColor: colors.divider }, pressed && { backgroundColor: colors.pressedSurface }]}>
      <View style={layout.markBody}>
        <Text style={styles.metadata}>Kişisel not</Text>
        <Text style={styles.muted} numberOfLines={2}>{note}</Text>
      </View>
      <Ionicons name="chevron-forward-outline" size={iconSize.inline} color={colors.iconSecondary}/>
    </Pressable>}
  </View>;
}

const layout = StyleSheet.create({
  glyphOutline: { position: 'absolute', top: 0, left: 0 },
  work: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: spacing.inset, paddingVertical: spacing.inset, borderBottomWidth: StyleSheet.hairlineWidth },
  workText: { flex: 1, minWidth: 0, gap: spacing.fine },
  workTitle: { fontFamily: fonts.semibold },
  workColors: { flexDirection: 'row', gap: 3 },
  mark: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.inset },
  markHeader: { flexDirection: 'row', alignItems: 'flex-start' },
  markOpen: { flex: 1, minWidth: 0, minHeight: spacing.touch, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.group, paddingVertical: spacing.fine },
  markGlyph: { width: 20, marginTop: 3 },
  markBody: { flex: 1, minWidth: 0, gap: spacing.fine },
  metadata: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.group, rowGap: 2 },
  metadataText: { flexShrink: 1 },
  passage: { fontSize: 16, lineHeight: 25, marginTop: spacing.fine },
  options: { width: spacing.touch, height: spacing.touch, alignItems: 'center', justifyContent: 'center' },
  note: { marginLeft: 28, marginTop: spacing.group, paddingLeft: spacing.group, paddingVertical: spacing.fine, minHeight: spacing.touch,
    flexDirection: 'row', alignItems: 'center', gap: spacing.group, borderLeftWidth: StyleSheet.hairlineWidth },
});
