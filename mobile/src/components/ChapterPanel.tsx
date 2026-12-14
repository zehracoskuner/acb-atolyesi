import { useEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo, Animated, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Empty, ErrorBox, IconButton, Loading, fonts, useUI, ThemedModal } from '../ui';
import { chapterNumber, orderedChapters } from '../chapterOrder';
import type { Chapter } from '../types';
import { focusReaderControl } from './ReaderControls';
import { overlayColors } from '../palette';

type ChapterRow = Pick<Chapter, '_id' | 'order' | 'title' | 'status' | 'reviewStatus' | 'hasUnpublishedChanges' | 'reviewNote'>;
type Props = {
  chapters?: readonly ChapterRow[]; loading?: boolean; error?: unknown; retry?: () => void;
  close: () => void; open: (id: string) => void; manage?: (id: string) => void;
  activeId?: string; studio?: boolean; heading?: string; children?: React.ReactNode; footer?: React.ReactNode;
};

export function ChapterListRow({ item, active, studio, open, manage }: { item: ChapterRow; active?: boolean; studio?: boolean; open: (id: string) => void; manage?: (id: string) => void }) {
  const { colors, styles } = useUI();
  const number = chapterNumber(item.order);
  const review = item.reviewStatus || item.status;
  const publication = item.status === 'published' ? 'Yayında' : 'Taslak';
  const reviewLabel = review === 'pending_review' ? 'İncelemede' : review === 'rejected' ? 'Düzeltme istendi' : '';
  const status = [publication, reviewLabel, item.hasUnpublishedChanges ? 'Yayımlanmamış değişiklik' : ''].filter(Boolean).join(' · ');
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${number === undefined ? '' : `${number}. `}${item.title}`} accessibilityState={{ selected: active }} onPress={() => open(item._id)}
      style={({ pressed }) => ({ flex: 1, flexDirection: 'row', gap: 12, minHeight: 58, paddingVertical: 11, paddingHorizontal: 4, alignItems: 'center',
        backgroundColor: pressed ? colors.pressedSurface : active ? colors.selectedSurface : 'transparent' })}>
      <Text style={[styles.muted, { minWidth: 27, textAlign: 'center', fontVariant: ['tabular-nums'], color: active ? colors.accent : colors.textSecondary }]}>{number ?? '–'}</Text>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.text, { fontFamily: active ? fonts.semibold : fonts.medium, lineHeight: 21 }]}>{item.title}</Text>
        {studio && <Text style={[styles.metadata, { color: review === 'rejected' ? colors.error : review === 'pending_review' ? colors.warning
          : item.status === 'published' ? colors.success : colors.textHelper }]}>{status}</Text>}
        {studio && !!item.reviewNote && <Text numberOfLines={2} style={styles.helper}>{item.reviewNote}</Text>}
      </View>
      {!manage && <Ionicons name="chevron-forward-outline" size={16} color={colors.iconSecondary}/>}
    </Pressable>
    {!!manage && <IconButton icon="ellipsis-horizontal" label={`${item.title} bölüm seçenekleri`} onPress={() => manage(item._id)}/>}
  </View>;
}

export function ChapterPanel({ chapters, loading, error, retry, close, open, manage, activeId, studio, heading = 'Bölümler', children, footer }: Props) {
  const { colors, styles } = useUI();
  const { width } = useWindowDimensions();
  const panelWidth = Math.min(420, width > 420 ? width * .85 : width - 26);
  const title = useRef<Text>(null);
  const slide = useRef(new Animated.Value(0)).current;
  const items = useMemo(() => orderedChapters(chapters ?? []), [chapters]);

  useEffect(() => {
    let active = true;
    const animate = (reduce: boolean) => {
      if (!active) return;
      if (reduce || Platform.OS === 'web') slide.setValue(1);
      else Animated.timing(slide, { toValue: 1, duration: 210, useNativeDriver: true }).start();
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(animate, () => animate(true));
    return () => { active = false; slide.stopAnimation(); };
  }, [slide]);

  return <ThemedModal transparent animationType="none" onShow={() => focusReaderControl(title.current)} onRequestClose={close}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, flexDirection: 'row', justifyContent: 'flex-end', backgroundColor: overlayColors.scrim }}>
      <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFill}/>
      <Animated.View accessibilityViewIsModal style={{ width: panelWidth, backgroundColor: colors.modalSurface,
        transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [panelWidth, 0] }) }] }}>
        <SafeAreaView edges={['top', 'bottom', 'right']} style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider }}>
            <Text ref={title} accessible accessibilityRole="header" style={[styles.heading, { flex: 1 }]}>{heading}</Text>
            <IconButton icon={children ? 'chevron-back-outline' : 'close-outline'} label={children ? 'Bölümlere dön' : 'Paneli kapat'} onPress={close}/>
          </View>
          {children ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 28 }}>{children}</ScrollView> : <FlatList
            data={items} keyExtractor={chapter => chapter._id} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 20 }}
            ListEmptyComponent={loading ? <Loading/> : error ? null : <Empty title={studio ? 'Henüz bölüm yok.' : 'Yayında bölüm yok.'}/>}
            ListFooterComponent={<><ErrorBox error={error} retry={retry}/>{footer}</>}
            renderItem={({ item }) => <ChapterListRow item={item} active={activeId === item._id} studio={studio} open={open} manage={manage}/>}/>}
        </SafeAreaView>
      </Animated.View>
    </KeyboardAvoidingView>
  </ThemedModal>;
}
