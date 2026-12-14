import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSession } from '../session';
import { Avatar, IconButton, Page, spacing, useUI } from '../ui';

export function TabHeading({ title, children, style }: React.PropsWithChildren<{ title: string; style?: StyleProp<ViewStyle> }>) {
  const { styles } = useUI();
  return <View style={[layout.heading, style]}>
    {children ?? <Text accessibilityRole="header" style={[styles.title, layout.title]}>{title}</Text>}
    <TabHeaderActions/>
  </View>;
}

export function TabPage({ title, contentStyle, children }: React.PropsWithChildren<{
  title: string; contentStyle?: StyleProp<ViewStyle>;
}>) {
  const { colors } = useUI();
  return <Page safeTop insideTabs header={
    <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider }}>
      <TabHeading title={title} style={layout.pageHeading}/>
    </View>
  } contentStyle={contentStyle}>{children}</Page>;
}

export function TabHeaderActions() {
  const { user } = useSession();
  const { colors } = useUI();
  const openProfile = () => router.push('/profile');
  return <View style={{ flexDirection: 'row', alignItems: 'center' }}>
    <IconButton icon="notifications-outline" label="Bildirimleri aç" onPress={() => router.push('/notifications')}/>
    {user ? <Pressable accessibilityRole="button" accessibilityLabel="Profilimi aç" onPress={openProfile}
      style={({ pressed }) => ({ width: spacing.touch, height: spacing.touch, alignItems: 'center', justifyContent: 'center',
        borderRadius: spacing.touch / 2, backgroundColor: pressed ? colors.pressedSurface : 'transparent' })}>
      <Avatar name={user.kullaniciAdi} uri={user.avatarUrl} size={28}/>
    </Pressable> : <IconButton icon="person-circle-outline" label="Profilimi aç" onPress={openProfile}/>}
  </View>;
}

const layout = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 52 },
  title: { flex: 1 },
  pageHeading: { width: '100%', maxWidth: 1180, alignSelf: 'center', paddingLeft: spacing.gutter, paddingRight: 12, paddingVertical: 4 },
});
