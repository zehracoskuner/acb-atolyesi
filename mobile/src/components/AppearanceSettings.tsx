import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { appColors, paletteIds, paletteOptions } from '../palette';
import { iconSize, radii, spacing, typography, useUI } from '../ui';

const modes = [
  { value: 'system', title: 'Sistem', icon: 'phone-portrait-outline' },
  { value: 'light', title: 'Açık', icon: 'sunny-outline' },
  { value: 'dark', title: 'Koyu', icon: 'moon-outline' },
] as const;

export function AppearanceSettings() {
  const { colors, styles, mode, dark, paletteId, setMode, setPalette, error, wide } = useUI();
  return <View style={{ gap: spacing.section }}>
    <Text accessibilityRole="header" style={styles.heading}>Görünüm</Text>
    <View style={{ gap: spacing.group }}>
      <Text style={[typography.subtitle, { color: colors.textPrimary }]}>Ekran modu</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Ekran modu" style={layout.modes}>
        {modes.map(({ value, title, icon }) => {
          const selected = mode === value;
          const foreground = selected ? colors.accent : colors.iconSecondary;
          return <Pressable key={value} accessibilityRole="radio" accessibilityLabel={title}
            accessibilityState={{ checked: selected }} onPress={() => setMode(value)}
            style={({ pressed }) => [layout.mode, {
              borderColor: selected ? colors.selectedBorder : colors.border,
              backgroundColor: pressed ? colors.pressedSurface : selected ? colors.selectedSurface : colors.surface,
            }]}>
            <Ionicons name={icon} size={iconSize.inline} color={foreground} aria-hidden/>
            <Text style={[typography.action, { color: foreground, flexShrink: 1 }]}>{title}</Text>
          </Pressable>;
        })}
      </View>
    </View>
    <View style={{ gap: spacing.group }}>
      <Text style={[typography.subtitle, { color: colors.textPrimary }]}>Vurgu rengi</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Vurgu rengi" style={layout.palettes}>
        {paletteIds.map(id => {
          const checked = id === paletteId;
          const sample = appColors(id, dark ? 'dark' : 'light');
          const { name } = paletteOptions[id];
          return <Pressable key={id} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked }}
            onPress={() => setPalette(id)} style={({ pressed }) => [layout.palette, {
              flexBasis: wide ? '22%' : '46%',
              borderColor: checked ? colors.selectedBorder : colors.border,
              backgroundColor: pressed ? colors.pressedSurface : checked ? colors.selectedSurface : colors.surface,
            }]}>
            <View aria-hidden style={[layout.preview, { backgroundColor: sample.background, borderColor: sample.border }]}>
              <View style={[layout.swatch, { backgroundColor: sample.accent }]}/>
              <View style={[layout.swatch, { backgroundColor: sample.selectedSurface, borderColor: sample.selectedBorder, borderWidth: StyleSheet.hairlineWidth }]}/>
              <View style={[layout.swatch, { backgroundColor: sample.surface, borderColor: sample.border, borderWidth: StyleSheet.hairlineWidth }]}/>
            </View>
            <View style={layout.paletteLabel}>
              <Text style={[typography.action, { color: colors.textPrimary, flex: 1 }]}>{name}</Text>
              {checked && <Ionicons aria-hidden name="checkmark-circle" size={iconSize.action} color={colors.accent}/>}
            </View>
          </Pressable>;
        })}
      </View>
    </View>
    {!!error && <Text accessibilityLiveRegion="polite" style={[styles.helper, { color: colors.error }]}>{error}</Text>}
  </View>;
}

const layout = StyleSheet.create({
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.group },
  mode: { minHeight: spacing.touch, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.fine, paddingHorizontal: spacing.inset, paddingVertical: spacing.group,
    borderRadius: radii.control, borderWidth: 1 },
  palettes: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.group },
  palette: { flexGrow: 1, minWidth: 112, padding: spacing.inset, borderRadius: radii.surface, borderWidth: 1, gap: spacing.group },
  paletteLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing.fine },
  preview: { flexDirection: 'row', alignItems: 'center', gap: spacing.fine, minHeight: 30, borderRadius: radii.small,
    paddingHorizontal: spacing.group, borderWidth: StyleSheet.hairlineWidth },
  swatch: { width: 14, height: 14, borderRadius: 7 },
});
