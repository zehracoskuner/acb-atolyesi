import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { View, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Feed from '../../app/(tabs)/index';
import Compose from '../../app/compose';
import Discussion from '../../app/discussion/[id]';
import Notifications from '../../app/notifications';
import Settings from '../../app/settings';
import NotificationSettings from '../../app/settings/notifications';
import Admin from '../../app/admin/index';
import AdminSection from '../../app/admin/[section]';
import { ProfileScreen } from '../../src/components/ProfileScreen';
import { Brand, Button, Page, ThemeProvider, useUI } from '../../src/ui';
import { parsePalette, parseThemeMode } from '../../src/palette';
import { router } from './adapters';
function App() {
  const { colors, setMode, setPalette } = useUI(); const [route, setRoute] = useState(location.hash.slice(1) || '/');
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    setMode(parseThemeMode(query.get('theme') || 'light'));
    setPalette(parsePalette(query.get('palette')));
  }, []);
  useEffect(() => { const update = () => setRoute(location.hash.slice(1) || '/'); window.addEventListener('hashchange', update); return () => window.removeEventListener('hashchange', update); }, []);
  const main = route === '/' || route === '/(tabs)';
  return <View style={{ height: '100%', backgroundColor: colors.paper }}>
    {!main && <View style={{ minHeight: 64, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 14 }}><Button secondary title="Geri" onPress={router.back}/><Brand compact/></View>}
    {!new URLSearchParams(location.search).has('adminRole') && <View style={{ flex: 1, display: main ? 'flex' : 'none' }}><Feed/></View>}
    {route === '/profile' && <ProfileScreen/>}
    {route === '/admin' && <Admin/>}
    {route.startsWith('/admin/') && <AdminSection key={route}/>}
    {route.startsWith('/compose') && <Compose key={route}/>}
    {route.startsWith('/discussion/') && <Discussion key={route}/>}
    {route === '/notifications' && <Notifications/>}
    {route === '/settings' && <Settings/>}
    {route === '/settings/notifications' && <NotificationSettings/>}
    {route.startsWith('/profile/') && <ProfileScreen id={route.split('/')[2].split('?')[0]} showBack={false}/>}
    {route.startsWith('/work/') && <Page><Text>Seçilen eser: {route}</Text></Page>}
    {route.startsWith('/read/') && <Page><Text>Seçilen bölüm: {route}</Text></Page>}
    {main && <View style={{ padding: 15, borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.card }}><Text style={{ textAlign: 'center', color: colors.ink }}>Akış · Keşfet · Yaz · Kütüphane · Atölye</Text></View>}
  </View>;
}
createRoot(document.getElementById('root')).render(<SafeAreaProvider><ThemeProvider><App/></ThemeProvider></SafeAreaProvider>);
