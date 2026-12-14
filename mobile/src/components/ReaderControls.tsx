import { AccessibilityInfo, findNodeHandle, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ThemedModal, fonts } from '../ui';
import { overlayColors } from '../palette';
import type { ReaderPalette } from '../readerModel';
import { FocusedInput, FocusedScrollView, KeyboardViewport } from './KeyboardViewport';
export function focusReaderControl(control: Text | View | null) {
  if (!control) return;
  if (Platform.OS === 'web') { (control as unknown as { focus?: () => void })?.focus?.(); return; }
  const node = findNodeHandle(control); if (node) AccessibilityInfo.setAccessibilityFocus(node);
}
export function ReaderButton({ title, onPress, palette: c, primary, disabled, selected, accessibilityLabel, compact }: { title: string; onPress: () => void; palette: ReaderPalette; primary?: boolean; disabled?: boolean; selected?: boolean; accessibilityLabel?: string; compact?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel || title} accessibilityState={{ disabled, selected }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => ({
      minWidth: 48, minHeight: 48, flex: compact ? 1 : undefined, paddingVertical: compact ? 6 : 12, paddingHorizontal: compact ? 4 : 16, justifyContent: 'center', borderRadius: 12,
      borderWidth: selected ? 1 : 0, borderColor: c.accent,
      backgroundColor: primary ? c.accent : selected === false ? 'transparent' : c.soft,
      opacity: disabled ? .5 : pressed ? .7 : 1,
    })}>
    <Text style={{ color: primary ? c.onAccent : c.ink, fontFamily: selected ? fonts.semibold : fonts.medium, fontSize: compact ? 13 : 15, textAlign: 'center' }}>{title}</Text>
  </Pressable>;
}
export function ReaderIconButton({ icon, label, hint, onPress, onLongPress, palette: c, filled, disabled, color }: {
  icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void;
  palette: ReaderPalette; filled?: boolean; disabled?: boolean; color?: string; hint?: string; onLongPress?: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} onLongPress={onLongPress}
    style={({ pressed }) => ({
      width: 48, height: 48, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
      backgroundColor: pressed ? c.line : filled ? c.soft : 'transparent', opacity: disabled ? .5 : 1,
    })}>
    <Ionicons name={icon} size={21} color={color ?? c.ink}/>
  </Pressable>;
}
export function ReaderLayer({ title, palette: c, place, close, children }: React.PropsWithChildren<{
  title: string; palette: ReaderPalette; place: 'side' | 'top'; close: () => void;
}>) {
  const heading = useRef<Text>(null);
  const side = place === 'side';
  return <ThemedModal transparent animationType="none" onRequestClose={close} onShow={() => focusReaderControl(heading.current)}>
    <SafeAreaView style={{ flex: 1, backgroundColor: overlayColors.subtleScrim, flexDirection: side ? 'row' : 'column' }}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Paneli kapat" onPress={close}/>
      <View accessibilityViewIsModal style={{ alignSelf: side ? 'stretch' : 'center', backgroundColor: c.panel,
        width: side ? '86%' : '93%', maxWidth: side ? 390 : 420, maxHeight: side ? '100%' : '78%',
        marginTop: side ? 0 : 53, borderBottomRightRadius: 16, borderTopRightRadius: side ? 16 : 0, borderBottomLeftRadius: side ? 0 : 16,
        paddingHorizontal: 16, paddingBottom: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: c.line }}>
          <Text ref={heading} accessibilityRole="header" style={{ flex: 1, color: c.ink, fontFamily: fonts.display, fontSize: 22 }}>{title}</Text>
          <ReaderIconButton icon="close" label="Kapat" onPress={close} palette={c}/>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: 12, gap: side ? 4 : 10 }}>{children}</ScrollView>
      </View>
    </SafeAreaView>
  </ThemedModal>;
}
export function ReaderField({ palette: c, label, compact = false, multiline = true, ...props }: TextInputProps & { label: string; palette: ReaderPalette; compact?: boolean }) {
  return <View style={{ gap: 8 }}>
    {!compact && <Text style={{ color: c.muted }}>{label}</Text>}
    <FocusedInput {...props} multiline={multiline} accessibilityLabel={label} placeholder={props.placeholder ?? (compact ? label : undefined)} placeholderTextColor={c.muted} selectionColor={c.accent} style={{ minHeight: multiline ? compact ? 64 : 100 : 48, maxHeight: multiline ? compact ? 128 : 180 : undefined, borderWidth: 1, borderColor: c.line, color: c.ink, backgroundColor: c.soft, borderRadius: 12, padding: compact ? 10 : 14, fontFamily: fonts.body, fontSize: compact ? 16 : 17, textAlignVertical: multiline ? 'top' : 'center' }}/>
  </View>;
}
export function ReaderSheet({ title, palette: c, close, children, reducedMotion, compact = false, virtualized = false }: React.PropsWithChildren<{ title: string; palette: ReaderPalette; close: () => void; reducedMotion: boolean; compact?: boolean; virtualized?: boolean }>) {
  const heading = useRef<Text>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    if (!compact) return;
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, [compact]);
  const height = compact && !keyboardOpen ? '58%' : virtualized ? '94%' : undefined;
  return <ThemedModal transparent animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={() => { if (Keyboard.isVisible()) Keyboard.dismiss(); else close(); }} onShow={() => focusReaderControl(heading.current)}>
    <View style={{ flex: 1, backgroundColor: compact ? overlayColors.subtleScrim : overlayColors.scrim }}><KeyboardViewport>
      <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, justifyContent: 'flex-end' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Paneli kapat" onPress={close} style={{ flex: 1, minHeight: 24 }}/>
      <SafeAreaView accessibilityViewIsModal edges={{ bottom: 'maximum' }} style={{ maxHeight: '94%', height, width: '100%', maxWidth: 680, alignSelf: 'center', backgroundColor: c.panel, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: compact ? 18 : 22, paddingTop: compact ? 10 : 18, paddingBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: compact ? 8 : 14 }}>
          <Text ref={heading} accessible accessibilityRole="header" style={{ flex: 1, fontFamily: fonts.display, color: c.ink, fontSize: compact ? 22 : 24 }}>{title}</Text>
          <ReaderIconButton icon="close" label="Kapat" palette={c} filled onPress={close}/>
        </View>
        {virtualized ? children : <FocusedScrollView contentContainerStyle={{ gap: 14, paddingBottom: 16 }}>{children}</FocusedScrollView>}
      </SafeAreaView>
      </SafeAreaView>
    </KeyboardViewport></View>
  </ThemedModal>;
}
