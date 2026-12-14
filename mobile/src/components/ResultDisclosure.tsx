import { useState, type PropsWithChildren } from 'react';
import { Pressable, Text, View } from 'react-native';
import { fonts, useUI } from '../ui';

export default function ResultDisclosure({ title, children }: PropsWithChildren<{ title: string }>) {
  const [open, setOpen] = useState(false);
  const { styles } = useUI();
  return <View>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
      style={{ minHeight: 44, gap: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={[styles.text, { fontFamily: fonts.semibold, flexShrink: 1 }]}>{title}</Text>
      <Text accessible={false} aria-hidden style={styles.muted}>{open ? '−' : '+'}</Text>
    </Pressable>
    {open && <View style={{ gap: 9, paddingTop: 3 }}>{children}</View>}
  </View>;
}
