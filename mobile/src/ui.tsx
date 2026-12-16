import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme, useWindowDimensions } from 'react-native';
import { ActivityIndicator, Alert, Appearance, Image, Modal, Platform, Pressable, StyleSheet, Text, View, type ModalProps, type TextInputProps, type TextStyle, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { message } from './api';
import { appColors, defaultPalette, defaultThemeMode, parsePalette, parseThemeMode, resolveColorScheme, type AppColors, type PaletteId, type ThemeMode } from './palette';
import brandMark from '../assets/brand-mark.png';
import { FocusedInput, FocusedScrollView, KeyboardViewport } from './components/KeyboardViewport';

const modeKey = 'acb.appearance';
const paletteKey = 'acb.palette';
const ThemeContext = createContext({ mode: defaultThemeMode, paletteId: defaultPalette, dark: false,
  setMode: (_mode: ThemeMode) => {}, setPalette: (_palette: PaletteId) => {}, error: '' });
export const ScreenColors = createContext<AppColors | null>(null);
export function ThemeProvider({ children }: React.PropsWithChildren) {
  const system = useColorScheme();
  const [mode, updateMode] = useState<ThemeMode>(defaultThemeMode);
  const [paletteId, updatePalette] = useState<PaletteId>(defaultPalette);
  const [ready, setReady] = useState(false);
  const [readError, setReadError] = useState('');
  const [writeErrors, setWriteErrors] = useState<Partial<Record<string, string>>>({});
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let current = true;
    AsyncStorage.multiGet([modeKey, paletteKey]).then(entries => {
      if (!current) return;
      const saved = new Map(entries);
      updateMode(parseThemeMode(saved.get(modeKey) ?? null));
      updatePalette(parsePalette(saved.get(paletteKey) ?? null));
    }).catch(() => {
      if (current) setReadError('Görünüm tercihi okunamadı.');
    }).finally(() => {
      if (current) setReady(true);
    });
    return () => { current = false; };
  }, []);
  useEffect(() => {
    // Keep native alerts, keyboards and Android window chrome in the saved mode.
    // 'unspecified' is the system setting in the installed React Native version.
    if (ready && Platform.OS !== 'web') Appearance.setColorScheme(mode === 'system' ? 'unspecified' : mode);
  }, [mode, ready]);
  const save = useCallback((key: typeof modeKey | typeof paletteKey, value: string) => {
    writes.current = writes.current
      .then(() => AsyncStorage.setItem(key, value))
      .then(() => {
        setReadError('');
        setWriteErrors(errors => errors[key] ? { ...errors, [key]: undefined } : errors);
      }).catch(() => setWriteErrors(errors => ({
        ...errors, [key]: 'Görünüm tercihi cihazda saklanamadı. Tekrar seçebilirsin.',
      })));
  }, []);
  const setMode = useCallback((value: ThemeMode) => { updateMode(value); save(modeKey, value); }, [save]);
  const setPalette = useCallback((value: PaletteId) => { updatePalette(value); save(paletteKey, value); }, [save]);
  const dark = resolveColorScheme(mode, system) === 'dark';
  const error = writeErrors[modeKey] || writeErrors[paletteKey] || readError;
  const value = useMemo(() => ({ mode, paletteId, dark, setMode, setPalette, error }), [mode, paletteId, dark, setMode, setPalette, error]);
  return <ThemeContext.Provider value={value}>{ready ? children : null}</ThemeContext.Provider>;
}
export function useUI() {
  const theme = useContext(ThemeContext); const { width, fontScale } = useWindowDimensions();
  const colors = useContext(ScreenColors) ?? appColors(theme.paletteId, theme.dark ? 'dark' : 'light');
  let styles = stylesByColors.get(colors);
  if (!styles) { styles = makeStyles(colors); stylesByColors.set(colors, styles); }
  return { ...theme, colors, styles, wide: width / Math.max(1, fontScale) >= 850 };
}
export const fonts = { display: 'PlayfairDisplay', body: 'DMSans', medium: 'DMSansMedium', semibold: 'DMSansSemiBold', reading: 'Lora', italic: 'LoraItalic' };
export const typography = StyleSheet.create({
  title: { fontFamily: fonts.display, fontSize: 30, lineHeight: 38, letterSpacing: -.7 },
  heading: { fontFamily: fonts.display, fontSize: 22, lineHeight: 30 },
  subtitle: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 23 },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 24 },
  detail: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20 },
  metadata: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 17 },
  caption: { fontFamily: fonts.body, fontSize: 12, lineHeight: 17 },
  action: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  input: { fontFamily: fonts.body, fontSize: 16, lineHeight: 24 },
  navigation: { fontFamily: fonts.medium, fontSize: 15 },
});
export const spacing = { gutter: 20, section: 16, inset: 12, group: 8, fine: 4, end: 28, touch: 44 };
export const radii = { small: 6, control: 8, surface: 12, panel: 16, pill: 24 };
export const iconSize = { inline: 16, action: 20, navigation: 21, toolbar: 22 };
const systemFontFamily = Platform.select({ android: 'sans-serif', ios: 'System', default: 'system-ui' });
export const systemText = StyleSheet.create({
  regular: { fontFamily: systemFontFamily, fontWeight: '400' },
  medium: { fontFamily: systemFontFamily, fontWeight: '500' },
  semibold: { fontFamily: systemFontFamily, fontWeight: '600' },
});
type IconName = React.ComponentProps<typeof Ionicons>['name'];
export function NavigationGlyph({ icon, selected, tintColor }: { icon: IconName; selected: boolean; tintColor?: string }) {
  const { colors } = useUI();
  return <View style={{ width: 52, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: radii.panel, backgroundColor: selected ? colors.selectedSurface : 'transparent' }}><Ionicons name={selected ? icon.replace('-outline', '') as IconName : icon} size={iconSize.navigation} color={tintColor ?? (selected ? colors.accent : colors.iconSecondary)}/></View>;
}
const makeStyles = (colors: AppColors) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, gap: spacing.section, paddingBottom: spacing.end, width: '100%', maxWidth: 1180, alignSelf: 'center' },
  title: { ...typography.title, color: colors.textPrimary },
  heading: { ...typography.heading, color: colors.textPrimary, flexShrink: 1 },
  text: { ...typography.body, color: colors.textPrimary },
  prose: { fontSize: 16, lineHeight: 29, fontFamily: fonts.reading, color: colors.textPrimary },
  muted: { ...typography.detail, color: colors.textSecondary },
  helper: { ...typography.caption, color: colors.textHelper },
  metadata: { ...typography.metadata, color: colors.textHelper },
  label: { fontSize: 11, lineHeight: 18, fontFamily: fonts.semibold, color: colors.accentSecondary, letterSpacing: 1.8 },
  card: { padding: spacing.section, borderRadius: radii.surface, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.inset },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.divider },
  input: { ...typography.input, minHeight: 48, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: radii.control, paddingHorizontal: spacing.inset, paddingVertical: 9, color: colors.textPrimary, backgroundColor: colors.inputSurface },
  button: { minHeight: spacing.touch, borderRadius: radii.control, paddingVertical: 11, paddingHorizontal: spacing.section, backgroundColor: colors.buttonSurface ?? colors.accent, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.group },
  buttonText: { ...typography.action, flexShrink: 1, textAlign: 'center' },
  hero: { padding: spacing.gutter, gap: spacing.inset, borderWidth: 1, borderColor: colors.border, borderRadius: radii.surface, backgroundColor: colors.surfaceSecondary },
});
const stylesByColors = new WeakMap<AppColors, ReturnType<typeof makeStyles>>();

export function Page({ children, scroll = true, contentStyle, safeTop = false, insideTabs = false, header, backdrop, keyboardVerticalOffset = 95, modal = false }: React.PropsWithChildren<{
  scroll?: boolean; contentStyle?: StyleProp<ViewStyle>; safeTop?: boolean; insideTabs?: boolean;
  header?: React.ReactNode; backdrop?: React.ReactNode; keyboardVerticalOffset?: number; modal?: boolean;
}>) {
  const { colors, styles } = useUI();
  return <SafeAreaView style={[styles.page, modal && { backgroundColor: colors.modalSurface }]} edges={{ left: 'additive', right: 'additive', top: safeTop ? 'additive' : 'off', bottom: insideTabs ? 'off' : 'additive' }}>
    {backdrop}
    {header}
    <KeyboardViewport offset={keyboardVerticalOffset}>
      {scroll ? <FocusedScrollView contentContainerStyle={[styles.content, contentStyle]}>{children}</FocusedScrollView> : children}
    </KeyboardViewport>
  </SafeAreaView>;
}

export function ThemedModal({ children, ...props }: ModalProps) {
  return <Modal statusBarTranslucent navigationBarTranslucent {...props}>
    <SafeAreaProvider style={{ flex: 1 }}>{children}</SafeAreaProvider>
  </Modal>;
}
export function Title({ eyebrow, children, description, centered = false }: React.PropsWithChildren<{ eyebrow?: string; description?: string; centered?: boolean }>) {
  const { styles } = useUI();
  return <View style={{ gap: spacing.group, alignSelf: 'stretch', maxWidth: '100%' }}>{eyebrow && <Text style={[styles.label, centered && { textAlign: 'center' }]}>{eyebrow.toLocaleUpperCase('tr')}</Text>}<Text accessibilityRole="header" style={[styles.title, centered && { textAlign: 'center' }]}>{children}</Text>{description && <Text style={[styles.muted, centered && { textAlign: 'center' }]}>{description}</Text>}</View>;
}
export function Brand({ compact = false }: { compact?: boolean }) {
  const { colors } = useUI();
  const size = compact ? 34 : 44;
  const source = typeof brandMark === 'string' ? { uri: brandMark } : brandMark;
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
    <View style={{ width: size, height: size, borderRadius: compact ? radii.control : radii.surface, overflow: 'hidden', backgroundColor: colors.surfaceSecondary, alignItems: 'center', justifyContent: 'center' }}>
      <Image source={source} style={{ width: size, height: size }} resizeMode="contain" accessible={false} accessibilityIgnoresInvertColors />
    </View>
    <Text style={{ fontFamily: fonts.display, color: colors.textPrimary, fontSize: compact ? 20 : 24, letterSpacing: -.4, flexShrink: 1 }}>ACB Atölyesi</Text>
  </View>;
}
export function SectionHeading({ title, detail, action, onPress }: { title: string; detail?: string; action?: string; onPress?: () => void }) {
  const { styles } = useUI();
  return <View style={{ gap: 5 }}><View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><Text accessibilityRole="header" style={styles.heading}>{title}</Text>{action && onPress && <TextAction title={action} onPress={onPress}/>}</View>{detail && <Text style={styles.muted}>{detail}</Text>}</View>;
}
export function Button({ title, onPress, secondary, disabled, busy, icon, style }: { title: string; onPress: () => void; secondary?: boolean; disabled?: boolean; busy?: boolean; icon?: IconName; style?: StyleProp<ViewStyle> }) {
  const { colors, styles } = useUI();
  const inactive = !!(disabled || busy);
  const foreground = inactive ? colors.textDisabled : secondary ? colors.accent : colors.onAccent;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: inactive, busy }} disabled={inactive} onPress={onPress}
    style={({ pressed }) => [styles.button, secondary && {
      backgroundColor: colors.surfaceSecondary, alignSelf: 'flex-start', paddingHorizontal: spacing.inset, paddingVertical: spacing.group,
    }, style, inactive ? { backgroundColor: colors.disabledSurface } : pressed && { backgroundColor: secondary ? colors.pressedSurface : colors.accentPressed }]}>
    {busy ? <ActivityIndicator color={foreground}/> : icon && <Ionicons name={icon} size={iconSize.action} color={foreground}/>}
    <Text style={[styles.buttonText, { color: foreground }]}>{title}</Text>
  </Pressable>;
}
export function IconButton({ icon, label, onPress, active = false, expanded }: { icon: IconName; label: string; onPress: () => void; active?: boolean; expanded?: boolean }) {
  const { colors } = useUI();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} aria-expanded={expanded} accessibilityState={{ expanded, selected: active || undefined }} onPress={onPress}
    style={({ pressed }) => ({ minWidth: spacing.touch, minHeight: spacing.touch, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill,
      backgroundColor: pressed ? colors.pressedSurface : active ? colors.selectedSurface : 'transparent' })}>
    <Ionicons name={icon} size={iconSize.toolbar} color={active ? colors.accent : colors.iconPrimary}/>
  </Pressable>;
}
export function TextAction({ title, icon, onPress, disabled, textStyle, danger }: { title: string; icon?: IconName; onPress: () => void; disabled?: boolean; textStyle?: StyleProp<TextStyle>; danger?: boolean }) {
  const { colors } = useUI();
  const foreground = disabled ? colors.textDisabled : danger ? colors.error : colors.accent;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ minHeight: spacing.touch, flexDirection: 'row', alignItems: 'center', gap: spacing.group, flexShrink: 1,
      borderRadius: radii.small, backgroundColor: pressed ? colors.pressedSurface : 'transparent' })}>
    <Text style={[typography.action, { color: foreground, flexShrink: 1 }, textStyle, disabled && { color: foreground }]}>{title}</Text>
    {icon && <Ionicons name={icon} color={foreground} size={iconSize.inline}/>}
  </Pressable>;
}
export function Chip({ title, selected, onPress, disabled }: { title: string; selected?: boolean; onPress: () => void; disabled?: boolean }) {
  const { colors } = useUI();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected, disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({
      minHeight: spacing.touch, backgroundColor: disabled ? colors.disabledSurface : pressed ? colors.pressedSurface : selected ? colors.selectedSurface : 'transparent',
      borderColor: selected && !disabled ? colors.selectedBorder : 'transparent', borderWidth: 1,
      borderRadius: radii.pill, paddingHorizontal: spacing.inset, paddingVertical: spacing.group, justifyContent: 'center',
    })}>
    <Text style={[selected ? typography.action : typography.detail, { color: disabled ? colors.textDisabled : selected ? colors.accent : colors.textSecondary }]}>{title}</Text>
  </Pressable>;
}
export function Segments({ options, value, onChange }: { options: { value: string; label: string }[]; value: string; onChange: (value: string) => void }) {
  const { colors } = useUI();
  return <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, gap: spacing.section, flexWrap: 'wrap' }}>
    {options.map(option => {
      const selected = option.value === value;
      return <Pressable key={option.value} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => onChange(option.value)}
        style={({ pressed }) => ({ minHeight: spacing.touch, justifyContent: 'center', borderBottomWidth: 2,
          borderBottomColor: selected ? colors.selectedBorder : 'transparent',
          paddingHorizontal: spacing.fine, paddingVertical: spacing.group, backgroundColor: pressed ? colors.pressedSurface : 'transparent' })}>
        <Text style={[selected ? typography.action : typography.detail, { color: selected ? colors.accent : colors.textSecondary }]}>{option.label}</Text>
      </Pressable>;
    })}
  </View>;
}
export function Field({ label, error, onFocus, onBlur, style, ...props }: TextInputProps & { label: string; error?: string }) {
  const { colors, styles } = useUI();
  const [focused, setFocused] = useState(false);
  return <View style={{ gap: spacing.fine }}>
    <Text style={[typography.detail, { color: colors.textSecondary, fontFamily: fonts.medium }]}>{label}</Text>
    <FocusedInput accessibilityLabel={label} accessibilityHint={error} placeholderTextColor={colors.placeholder}
      selectionColor={Platform.OS === 'ios' ? colors.focusBorder : colors.selectedSurface} cursorColor={colors.focusBorder} {...props}
      onFocus={event => { setFocused(true); onFocus?.(event); }}
      onBlur={event => { setFocused(false); onBlur?.(event); }}
      style={[styles.input, props.multiline && { minHeight: 120, textAlignVertical: 'top' }, style,
        props.editable === false && { backgroundColor: colors.disabledSurface, color: colors.textDisabled },
        error ? { borderColor: colors.error } : focused && { borderColor: colors.focusBorder }]}/>
    {error && <Text accessibilityLiveRegion="polite" style={[styles.helper, { color: colors.error }]}>{error}</Text>}
  </View>;
}
export function SearchField({ value, onChangeText, placeholder = 'Ara…', compact = false, keyboardAppearance }: {
  value: string; onChangeText: (value: string) => void; placeholder?: string; compact?: boolean; keyboardAppearance?: TextInputProps['keyboardAppearance'];
}) {
  const { colors } = useUI();
  const [focused, setFocused] = useState(false);
  return <View style={[
    { flexDirection: 'row', alignItems: 'center' },
    compact ? { borderBottomWidth: 1 } : { backgroundColor: colors.inputSurface, borderWidth: 1, borderRadius: radii.control, paddingLeft: spacing.inset },
    { borderColor: focused ? colors.focusBorder : colors.inputBorder },
  ]}>
    <Ionicons name="search-outline" size={iconSize.action} color={focused ? colors.iconPrimary : colors.iconSecondary}/>
    <FocusedInput accessibilityLabel={placeholder} placeholder={placeholder} placeholderTextColor={colors.placeholder} keyboardAppearance={keyboardAppearance}
      selectionColor={Platform.OS === 'ios' ? colors.focusBorder : colors.selectedSurface} cursorColor={colors.focusBorder} value={value} onChangeText={onChangeText} autoCorrect={false}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} maxLength={100} returnKeyType="search"
      style={[typography.input, { flex: 1, minWidth: 0, minHeight: compact ? spacing.touch : 48,
        paddingHorizontal: spacing.inset, paddingVertical: spacing.group, color: colors.textPrimary }]}/>
    {!!value && <IconButton icon="close-outline" label="Aramayı temizle" onPress={() => onChangeText('')}/>}
  </View>;
}
export function Avatar({ name, uri, size = 38, initialStyle }: { name?: string; uri?: string; size?: number; initialStyle?: StyleProp<TextStyle> }) {
  const { colors } = useUI();
  return uri ? <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} accessibilityIgnoresInvertColors/> : <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}><Text style={[{ fontFamily: fonts.display, fontSize: size * .43, color: colors.accent }, initialStyle]}>{(name || 'A').slice(0, 1).toLocaleUpperCase('tr')}</Text></View>;
}
export function MenuRow({ title, detail, icon, onPress, danger, disabled }: { title: string; detail?: string; icon: IconName; onPress: () => void; danger?: boolean; disabled?: boolean }) {
  const { colors, styles } = useUI();
  const foreground = disabled ? colors.textDisabled : danger ? colors.error : colors.textPrimary;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={detail} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: spacing.inset, paddingVertical: spacing.inset,
      minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, backgroundColor: pressed ? colors.pressedSurface : 'transparent' })}>
    <Ionicons name={icon} size={iconSize.action} color={danger || disabled ? foreground : colors.iconPrimary}/>
    <View style={{ flex: 1, gap: spacing.fine }}>
      <Text style={[styles.text, { color: foreground }]}>{title}</Text>
      {detail && <Text style={styles.helper}>{detail}</Text>}
    </View>
    <Ionicons name="chevron-forward-outline" size={iconSize.inline} color={colors.iconSecondary}/>
  </Pressable>;
}
export function Empty({ title, description }: { title: string; description?: string }) {
  const { colors, styles } = useUI();
  return <View style={{ paddingVertical: spacing.inset, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, gap: spacing.fine }}>
    <Text style={[styles.text, { fontFamily: fonts.medium }]}>{title}</Text>
    {!!description && <Text style={styles.muted}>{description}</Text>}
  </View>;
}
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const { colors, styles } = useUI();
  return error ? <View accessibilityLiveRegion="polite" style={{ backgroundColor: colors.errorSurface, borderLeftWidth: 2, borderColor: colors.error,
    borderRadius: radii.small, paddingHorizontal: spacing.inset, paddingVertical: spacing.group }}>
    <Text style={[styles.muted, { color: colors.error }]}>{message(error)}</Text>
    {retry && <TextAction title="Tekrar dene" icon="refresh-outline" onPress={retry}/>}
  </View> : null;
}
export function Loading() {
  const { colors } = useUI();
  return <ActivityIndicator style={{ padding: spacing.section }} size="large" color={colors.accent} accessibilityLabel="Yükleniyor"/>;
}
export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<unknown>) => { if (running.current) return; running.current = true; setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e); } finally { running.current = false; setBusy(false); } };
  return { busy, error, run };
}
export function confirmDelete(title: string, action: () => void) { Alert.alert(title, 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: action }]); }
