import { Stack, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { AdminAccess } from '../../src/components/AdminShared';
import { AdminReview, AdminUsers, AdminWorks } from '../../src/components/AdminManagement';
import { AdminCharacters } from '../../src/components/AdminCharacters';
import { AdminLiveWritingEvents } from '../../src/components/AdminLiveWritingEvents';
import { AdminFeedback, AdminReports } from '../../src/components/AdminReports';
import { Page, useUI } from '../../src/ui';

const sections = new Map([
  ['review', { title: 'Yayın onayı', Component: AdminReview }],
  ['reports', { title: 'Bildirimler', Component: AdminReports }],
  ['feedback', { title: 'Geri bildirimler', Component: AdminFeedback }],
  ['users', { title: 'Kullanıcılar', Component: AdminUsers }],
  ['works', { title: 'Eserler', Component: AdminWorks }],
  ['characters', { title: 'Karakterler Çevrimiçi', Component: AdminCharacters }],
  ['live-writing-events', { title: 'Canlı Yazı Atölyesi', Component: AdminLiveWritingEvents }],
]);

export default function AdminSection() {
  const { section } = useLocalSearchParams<{ section: string }>();
  const { styles } = useUI();
  const entry = sections.get(section);
  return <Page contentStyle={{ maxWidth: 680 }}>
    <Stack.Screen options={{ title: entry?.title || 'Yönetim paneli' }}/>
    <AdminAccess>{entry ? <entry.Component key={section}/> : <Text style={styles.text}>Bölüm bulunamadı.</Text>}</AdminAccess>
  </Page>;
}
