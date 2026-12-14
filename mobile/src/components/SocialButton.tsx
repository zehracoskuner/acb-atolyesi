import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReaderPalette } from '../readerModel';
import { systemText, useUI } from '../ui';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type Props = {
  title: string;
  icon: IconName;
  label?: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  expanded?: boolean;
  writing?: boolean;
  minimal?: boolean;
  palette?: Pick<ReaderPalette, 'accent' | 'ink' | 'muted' | 'soft'>;
};

export function SocialButton({ title, icon, label = title, onPress, disabled, selected, expanded, writing, palette, minimal }: Props) {
  const { colors } = useUI();
  const c = palette ?? colors;
  const heart = selected && icon === 'heart';
  const tint = heart && !palette ? colors.rust : selected || writing ? c.accent : minimal ? c.muted : c.ink;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected, expanded }}
    onPress={onPress} disabled={disabled} style={[styles.target, minimal && styles.minimalTarget]}>
    {({ pressed }) => <View style={[styles.pill, {
      backgroundColor: writing || selected && !minimal || pressed ? c.soft : 'transparent',
      opacity: disabled ? .55 : pressed ? .78 : 1,
    }]}>
      <Ionicons name={icon} size={minimal ? 19 : 16} color={tint} accessible={false}/>
      {!!title && <Text style={[systemText.medium, styles.label, { color: tint }]}>{title}</Text>}
    </View>}
  </Pressable>;
}

const styles = StyleSheet.create({
  target: { minWidth: 44, minHeight: 44, maxWidth: '100%', flexShrink: 1, justifyContent: 'center' },
  minimalTarget: { minWidth: 48, minHeight: 48 },
  pill: { minHeight: 34, borderRadius: 24, paddingHorizontal: 10, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  label: { fontSize: 13, lineHeight: 18, flexShrink: 1 },
});
