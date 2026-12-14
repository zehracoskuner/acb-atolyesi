import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationGlyph, spacing, typography, useUI } from '../../src/ui';
const icons: Record<string, React.ComponentProps<typeof Ionicons>['name']> = { index: 'home-outline', explore: 'compass-outline', studio: 'create-outline', library: 'book-outline', atolye: 'grid-outline' };
const labels: Record<string, string> = { index: 'Akış', explore: 'Keşfet', studio: 'Yaz', library: 'Kütüphane', atolye: 'Atölye' };
export default function TabLayout() {
  const { colors } = useUI();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  return <Tabs screenOptions={({ route }) => {
    const icon = icons[route.name] || 'ellipse-outline';
    return { headerShown: false,
    tabBarPosition: 'bottom', tabBarLabelPosition: 'below-icon', tabBarAccessibilityLabel: labels[route.name],
    tabBarActiveTintColor: colors.accent, tabBarInactiveTintColor: colors.iconSecondary,
    tabBarLabel: ({ color }) => <Text numberOfLines={2} style={[typography.metadata, { color, fontSize: 11, lineHeight: 15, textAlign: 'center', width: '100%', marginTop: 3 }]}>{labels[route.name]}</Text>,
    tabBarStyle: { backgroundColor: colors.navigationSurface, borderTopColor: colors.divider, borderTopWidth: StyleSheet.hairlineWidth, elevation: 0, height: 64 + Math.max(insets.bottom, spacing.group) + Math.max(0, fontScale - 1) * 32, paddingTop: spacing.group, paddingBottom: Math.max(insets.bottom, spacing.group) }, tabBarHideOnKeyboard: true,
    tabBarIcon: ({ focused, color }) => <NavigationGlyph icon={icon} selected={focused} tintColor={color}/>,
    };
  }}>
    <Tabs.Screen name="index" options={{ title: 'Akış' }}/><Tabs.Screen name="explore" options={{ title: 'Keşfet' }}/>
    <Tabs.Screen name="studio" options={{ title: 'Yaz' }}/>
    <Tabs.Screen name="library" options={{ title: 'Kütüphane' }}/>
    <Tabs.Screen name="atolye" options={{ title: 'Atölye' }}/>
  </Tabs>;
}
