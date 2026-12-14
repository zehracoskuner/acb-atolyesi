import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Ionicons } from './icons';
import { NavigationGlyph, Page, ThemeProvider, typography, useUI } from '../../src/ui';
import { AppearanceSettings } from '../../src/components/AppearanceSettings';
import { router } from './adapters';
import Feed from '../../app/(tabs)/index';
import Explore from '../../app/(tabs)/explore';
import Library from '../../app/(tabs)/library';
import Studio from '../../app/(tabs)/studio';
import Atolye from '../../app/(tabs)/atolye';
import Profile from '../../app/profile/index';
import Auth from '../../app/auth/[mode]';
import Work from '../../app/work/[id]';
import StudioWork from '../../app/studio/[id]';
import Writer from '../../app/write/[id]';
import Reader from '../../app/read/[workId]/[chapterId]';
import WriterProfile from '../../app/profile/[id]';
import Notifications from '../../app/notifications';
import Compose from '../../app/compose';
import ProfileEdit from '../../app/profile-edit';
import Notes from '../../app/notes';
import Tools from '../../app/tools/[workId]';
import Admin from '../../app/admin/index';
import ReadingCollection from '../../app/reading-collection';
import Settings from '../../app/settings';
import Discussion from '../../app/discussion/[id]';
import PlotPreview from './PlotPreview';
import { PlotRoute } from '../../src/components/PlotScreens';
import { CharacterRoute } from '../../src/components/CharacterMapRoute';
import CharacterMapRoute from '../../app/characters/[workId]/map';
const tabs = [['/', 'Akış', 'home-outline'], ['/explore', 'Keşfet', 'compass-outline'], ['/studio', 'Yaz', 'create-outline'], ['/library', 'Kütüphane', 'book-outline'], ['/atolye', 'Atölye', 'grid-outline']];
function AppearancePreview() { return <Page><AppearanceSettings/></Page>; }
function App() {
  const { colors, setMode } = useUI();
  useEffect(() => { const theme = new URLSearchParams(location.search).get("theme"); if (["light","dark","system"].includes(theme)) setMode(theme); }, []);
  const [locationRoute, setRoute] = useState(window.location.hash.slice(1) || '/');
  useEffect(() => { const change = () => setRoute(window.location.hash.slice(1) || '/'); window.addEventListener('hashchange', change); return () => window.removeEventListener('hashchange', change); }, []);
  const route = locationRoute.replace(/^\/\(tabs\)(\/|$)/, '/');
  const routePath = route.split('?')[0];
  const isTab = tabs.some(([path]) => path === routePath); const welcome = route.includes('welcome');
  const Screen = route === '/settings/appearance' ? AppearancePreview : routePath === '/settings' ? Settings : route === '/profile-edit' ? ProfileEdit : route === '/compose' ? Compose : route.startsWith('/auth') ? Auth : route.startsWith('/read/') ? Reader : route.startsWith('/work/') ? Work : route.startsWith('/studio/') ? StudioWork : route.startsWith('/write/') ? Writer : route.startsWith('/profile/') ? WriterProfile : route.startsWith('/tools/') ? Tools : route.startsWith('/discussion/') ? Discussion : routePath === '/admin' ? Admin : routePath === '/notes' ? Notes : routePath === '/reading-collection' ? ReadingCollection : route === '/notifications' ? Notifications : route === '/explore' ? Explore : route === '/library' ? Library : route === '/studio' ? Studio : routePath === '/atolye' ? Atolye : routePath === '/profile' ? Profile : Feed;
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}><View testID="appearance-preview-root" style={{ height: '100%', backgroundColor: colors.background }}>
    {!isTab && !welcome && !/^\/profile(?:\/|$)/.test(routePath) && !/^\/(?:characters|plot|read|write)\//.test(routePath) && routePath !== '/compose' &&
      <Pressable accessibilityRole="button" accessibilityLabel="Geri" onPress={router.back} style={{ minHeight: 48, paddingHorizontal: 20, justifyContent: 'center', backgroundColor: colors.navigationSurface }}>
        <Ionicons name="arrow-back-outline" size={23} color={colors.iconPrimary}/>
      </Pressable>}
    {route.startsWith('/plot/') ? <PlotRoute key={route} screen={route.split('?')[0].endsWith('/new') ? 'new' : route.endsWith('/edit') ? 'edit' : route.endsWith('/move') ? 'move' : route.endsWith('/connect') ? 'connect' : route.endsWith('/structure') ? 'structure' : route.split('/').length === 3 ? 'home' : 'detail'}/> : routePath.startsWith('/characters/') ? (routePath.endsWith('/map') ? <CharacterMapRoute key={route}/> : <CharacterRoute key={route} screen={routePath.endsWith('/new') ? 'new' : routePath.endsWith('/edit') ? 'edit' : routePath.endsWith('/relation') ? 'relation' : routePath.split('/').length === 3 ? 'list' : 'detail'}/>) : route === '/plot-map' || route === '/relationship-map' ? <PlotPreview key={route}/> : <Screen key={route}/>}
    {isTab && <View accessibilityRole="tablist" accessibilityLabel="Alt gezinme" style={{ flexDirection: 'row', backgroundColor: colors.navigationSurface, borderTopWidth: 1, borderColor: colors.divider, paddingVertical: 10 }}>{tabs.map(([path, label, icon]) => <Pressable key={path} accessibilityRole="tab" accessibilityLabel={label} aria-selected={routePath === path} accessibilityState={{ selected: routePath === path }} onPress={() => window.location.hash = path} style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 4, minHeight: 46, justifyContent: 'center' }}><NavigationGlyph icon={icon} selected={routePath === path}/><Text numberOfLines={2} style={[typography.metadata, { fontSize: 11, lineHeight: 15, width: '100%', textAlign: 'center', color: routePath === path ? colors.accent : colors.iconSecondary }]}>{label}</Text></Pressable>)}</View>}
  </View></SafeAreaProvider>;
}
createRoot(document.getElementById('root')).render(<ThemeProvider><App/></ThemeProvider>);
