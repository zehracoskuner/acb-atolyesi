import { Stack } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { AdminLoadState } from '../../src/components/AdminShared';
import { LiveWritingCases, moderatorWorkshopPath } from '../../src/components/LiveWritingModeration';
import { useSession } from '../../src/session';
import { Button, Page, SectionHeading, useUI } from '../../src/ui';
import { useResource } from '../../src/useResource';

type Assigned = { items: { _id: string; name: string }[]; nextPage?: number };
export default function WorkshopModeration() {
  const { user } = useSession();
  const { styles } = useUI();
  const [id, setId] = useState<string>();
  const [page, setPage] = useState(1);
  const assigned = useResource<Assigned>(user?.role === 'moderator' ? `${moderatorWorkshopPath}?page=${page}` : null);
  return <Page contentStyle={{ maxWidth: 680 }}>
    <Stack.Screen options={{ title: 'Atölye moderasyonu' }}/>
    {user?.role === 'moderator' ? <View key={user._id} style={styles.card}>
      <SectionHeading title="Atandığım etkinlikler"/>
      <AdminLoadState {...assigned} empty={assigned.data?.items.length === 0 ? 'Atandığınız etkinlik bulunmuyor.' : undefined}/>
      {assigned.data?.items.map(row => <Button secondary key={row._id} title={row.name} onPress={() => setId(row._id)}/>)}
      {page > 1 && <Button secondary title="Önceki sayfa" onPress={() => setPage(page - 1)}/>}
      {!!assigned.data?.nextPage && <Button secondary title="Sonraki sayfa" onPress={() => setPage(assigned.data?.nextPage ?? page)}/>}
      {!!id && <LiveWritingCases key={id} id={id}/>}
    </View> : <Text style={styles.text}>Moderatör yetkisi gerekiyor.</Text>}
  </Page>;
}
