import type { PropsWithChildren } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TextAction, useUI } from '../ui';
import { FocusedScrollView, KeyboardViewport } from './KeyboardViewport';

export default function ResultSheet({ title, visible, onClose, children }: PropsWithChildren<{
  title: string; visible: boolean; onClose: () => void;
}>) {
  const { colors, styles } = useUI();
  const { top, bottom } = useSafeAreaInsets();
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <KeyboardViewport androidWindowTop={top}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessible={false} onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,.52)' }]}/>
        <View accessibilityViewIsModal style={{ alignSelf: 'center', width: '100%', maxWidth: 620, maxHeight: '88%', backgroundColor: colors.surface,
          borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: bottom }}>
          <View style={{ paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Text accessibilityRole="header" style={[styles.heading, { flexShrink: 1 }]}>{title}</Text>
            <TextAction title="Kapat" onPress={onClose}/>
          </View>
          <FocusedScrollView style={{ flexGrow: 0 }} keyboardRevealInset={12} contentContainerStyle={{ padding: 14, gap: 10 }}>
            {children}
          </FocusedScrollView>
        </View>
      </View>
    </KeyboardViewport>
  </Modal>;
}
