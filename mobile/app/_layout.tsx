import { Stack, router, useSegments } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider as NavigationThemeProvider } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Text, View } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useMemo } from 'react';
import { isRunningInExpoGo } from 'expo';
import { useFonts } from 'expo-font';
import { SessionProvider, useSession } from '../src/session';
import { SyncProvider, useSync } from '../src/sync';
import { Loading, ThemeProvider, typography, useUI } from '../src/ui';
import { useHomeShortcuts } from '../src/quickActions';
import { api } from '../src/api';
import { workshopNoticeDestination, type InboxNotice } from '../src/notificationInbox';
import type { NotificationResponse } from 'expo-notifications';
function Navigation() {
  const { colors, dark } = useUI();
  const navigationTheme = useMemo(() => ({
    ...(dark ? DarkTheme : DefaultTheme),
    colors: {
      primary: colors.accent, background: colors.background, card: colors.navigationSurface,
      text: colors.textPrimary, border: colors.divider, notification: colors.error,
    },
  }), [colors, dark]);
  useEffect(() => { void SystemUI.setBackgroundColorAsync(colors.background).catch(() => {}); }, [colors.background]);
  const session = useSession(); const segments = useSegments(); const { online } = useSync();
  useHomeShortcuts(!session.loading);
  useEffect(() => {
    if (!session.user || isRunningInExpoGo()) return;
    let cancelled = false;
    let remove: (() => void) | undefined;
    let lastOpened: string | undefined;
    async function open(response: NotificationResponse) {
      const { identifier, content } = response.notification.request;
      if (lastOpened === identifier) return;
      lastOpened = identifier;
      const id = content.data?.notificationId;
      if (typeof id === 'string' && /^[a-f\d]{24}$/i.test(id)) {
        const { items } = await api<{ items:InboxNotice[] }>(`/notifications?eventNotice=${id}`).catch(() => ({ items:[] }));
        if (cancelled || identifier !== lastOpened) return;
        const target = items[0] && workshopNoticeDestination(items[0]);
        if (target) { router.push(target); return; }
      }
      if (!cancelled) router.push('/notifications');
    }
    void import('expo-notifications').then(async Notifications => {
      if (cancelled) return;
      const subscription = Notifications.addNotificationResponseReceivedListener(open);
      remove = () => subscription.remove();
      const response = await Notifications.getLastNotificationResponseAsync();
      if (cancelled || !response) return;
      void open(response);
      await Notifications.clearLastNotificationResponseAsync();
    }).catch(() => {});
    return () => { cancelled = true; remove?.(); };
  }, [session.user]);
  useEffect(() => {
    if (session.loading) return;
    const first = String(segments[0] || '');
    if (['auth', 'legal', 'mobile-link'].includes(first)) return;
    if (session.user && (!session.user.profileComplete || session.user.requiresTermsAcceptance)) router.replace('/auth/complete');
  }, [session.loading, session.user, segments]);
  return <NavigationThemeProvider value={navigationTheme}><View style={{ flex: 1, backgroundColor: colors.background }}><StatusBar style={dark ? 'light' : 'dark'}/>
    {session.loading ? <View style={{ flex: 1, justifyContent: 'center' }}><Loading/></View> : <>
    {!online && String(segments[0]) !== 'read' && <SafeAreaView edges={['top', 'left', 'right']} style={{ backgroundColor: colors.infoSurface }}>
      <Text accessibilityLiveRegion="polite" style={[typography.detail, { color: colors.info, paddingVertical: 6, paddingHorizontal: 16 }]}>Çevrimdışısın · sunucu bağlantısı bekleniyor</Text>
    </SafeAreaView>}
    <Stack key={session.user?._id || 'guest'} screenOptions={{ headerStyle: { backgroundColor: colors.navigationSurface }, headerTitleStyle: { ...typography.navigation, color: colors.textPrimary }, headerTintColor: colors.iconPrimary, headerShadowVisible: false, contentStyle: { backgroundColor: colors.background }, headerBackButtonDisplayMode: 'minimal' }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }}/>
      <Stack.Screen name="work/[id]" options={{ title: 'Eser', headerTitle: '' }}/>
      <Stack.Screen name="read/[workId]/[chapterId]" options={{ headerShown: false }}/>
      <Stack.Screen name="studio/[id]" options={{ title: 'Eser', headerTitle: '' }}/>
      <Stack.Screen name="write/[id]" options={{ headerShown: false }}/>
      <Stack.Screen name="tools/[workId]" options={{ title: '' }}/>
      <Stack.Screen name="compose" options={{ title: 'Paylaşım', headerShown: false, presentation: 'modal' }}/>
      <Stack.Screen name="notifications" options={{ title: 'Bildirimler', headerTitle: '' }}/>
      <Stack.Screen name="workshop/[id]" options={{ title: 'Canlı Yazı Atölyesi' }}/>
      <Stack.Screen name="workshop-write/[id]" options={{ headerShown: false }}/>
      <Stack.Screen name="workshop-review/[id]" options={{ headerShown: false }}/>
      <Stack.Screen name="workshop-result/[id]" options={{ headerShown: false }}/>
      <Stack.Screen name="workshop-public/[id]" options={{ title: 'Yarışma yayımı' }}/>
      <Stack.Screen name="workshop-archive/[id]" options={{ title: 'Atölye Çalışmalarım' }}/>
      <Stack.Screen name="profile-edit" options={{ title: 'Profili düzenle', headerTitle: '' }}/>
      <Stack.Screen name="settings" options={{ title: 'Hesap ayarları', headerTitle: '' }}/>
      <Stack.Screen name="settings/notifications" options={{ title: 'Bildirim ayarları', headerTitle: '' }}/>
      <Stack.Screen name="admin/index" options={{ title: 'Yönetim paneli' }}/>
      <Stack.Screen name="admin/[section]" options={{ title: 'Yönetim paneli' }}/>
      <Stack.Screen name="profile/index" options={{ headerShown: false }}/>
      <Stack.Screen name="profile/[id]" options={{ title: 'Yazar', headerShown: false }}/>
      <Stack.Screen name="discussion/[id]" options={{ title: 'Sohbet' }}/>
      <Stack.Screen name="notes" options={{ title: 'Not defteri', headerTitle: '' }}/>
      <Stack.Screen name="shared-note" options={{ title: 'Not defteri', headerTitle: '' }}/>
      <Stack.Screen name="quick/[action]" options={{ title: 'Kısayol', headerTitle: '' }}/>
      <Stack.Screen name="lists" options={{ title: 'Okuma listeleri', headerTitle: '' }}/>
      <Stack.Screen name="library-search" options={{ title: 'Kütüphanede ara', headerTitle: '' }}/>
      <Stack.Screen name="reading-collection" options={{ title: 'Kütüphane', headerTitle: '' }}/>
      <Stack.Screen name="quotes" options={{ title: 'Alıntılar', headerTitle: '' }}/>
      <Stack.Screen name="paragraph-comments" options={{ title: 'Paragraf sohbetleri' }}/>
      <Stack.Screen name="report" options={{ title: 'İçeriği bildir', headerTitle: '' }}/>
      <Stack.Screen name="reports" options={{ title: 'Başvurularım', headerTitle: '' }}/>
      <Stack.Screen name="index" options={{ headerShown: false }}/>
      <Stack.Screen name="auth/[mode]" options={{ title: 'ACB Atölyesi', headerTitle: '' }}/>
      <Stack.Screen name="legal/[id]" options={{ title: 'Atölye ilkeleri', headerTitle: '' }}/>
      <Stack.Screen name="mobile-link/[action]" options={{ title: 'Hesap doğrulama', headerTitle: '' }}/>
    </Stack></>}</View></NavigationThemeProvider>;
}
function RootContent() {
  const { colors } = useUI();
  const [loaded, error] = useFonts({
    PlayfairDisplay: require('../assets/fonts/PlayfairDisplay_600SemiBold.ttf'),
    DMSans: require('../assets/fonts/DMSans_400Regular.ttf'),
    DMSansMedium: require('../assets/fonts/DMSans_500Medium.ttf'),
    DMSansSemiBold: require('../assets/fonts/DMSans_600SemiBold.ttf'),
    Lora: require('../assets/fonts/Lora_400Regular.ttf'),
    LoraItalic: require('../assets/fonts/Lora_400Regular_Italic.ttf'),
  });
  return <SafeAreaProvider initialMetrics={initialWindowMetrics}>{!loaded && !error ? <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: 'center' }}><Loading/></View> : <SessionProvider><SyncProvider><Navigation/></SyncProvider></SessionProvider>}</SafeAreaProvider>;
}

export default function Root() { return <ThemeProvider><RootContent/></ThemeProvider>; }
