import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Text, View } from 'react-native';
import { SessionProvider, router } from './adapters';
import { ProfileScreen } from '../../src/components/ProfileScreen';
import ProfileEdit from '../../app/profile-edit';
import Notifications from '../../app/notifications';
import Reports from '../../app/reports';
import Lists from '../../app/lists';
import Compose from '../../app/compose';
import { Button, ThemeProvider, useUI } from '../../src/ui';
function App() {
  const [route, setRoute] = useState(location.hash.slice(1) || '/profile'); const path = route.split('?')[0]; const { colors, styles, setMode } = useUI();
  useEffect(() => { setMode(new URLSearchParams(location.search).get('theme') || 'light'); const changed = () => setRoute(location.hash.slice(1)); addEventListener('hashchange', changed); return () => removeEventListener('hashchange', changed); }, []);
  const main = path === '/profile-edit' ? <ProfileEdit/> : path === '/notifications' ? <Notifications/> : path === '/reports' ? <Reports/> : path === '/lists' ? <Lists/> : path === '/compose' ? <Compose/> : path.startsWith('/profile') ? <ProfileScreen id={path.split('/')[2]} showBack/> : <View><Text style={styles.text}>{path}</Text><Button title="Profile dön" onPress={() => router.push('/profile')}/></View>;
  return <View style={{ height: '100%', backgroundColor: colors.paper }}>
    <View key={path} style={{ flex: 1, minWidth: 0 }}>{main}</View>
  </View>;
}
createRoot(document.getElementById('root')).render(<ThemeProvider><SessionProvider><App/></SessionProvider></ThemeProvider>);
