import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { AdminAccess, AdminLoadState, AdminRefresh } from '../../src/components/AdminShared';
import { useResource } from '../../src/useResource';
import { MenuRow, Page, TextAction, useUI } from '../../src/ui';

type Stats = {
  kullanicilar: { toplam: number };
  icerik: { toplamEser: number; toplamBolum: number };
  bekleyen: { reviewQueue: number; sikayetler: number; feedback: number };
};

function AdminHome() {
  const { styles } = useUI();
  const [showStats, setShowStats] = useState(false);
  const stats = useResource<Stats>('/admin/stats');
  const data = stats.data;
  const badges = data && [
    ['Kullanıcı', data.kullanicilar.toplam], ['Eser', data.icerik.toplamEser],
    ['Bölüm', data.icerik.toplamBolum],
  ] as const;
  return <>
    <View style={styles.card}>
      <MenuRow title="Canlı Yazı Atölyesi" icon="create-outline" onPress={() => router.push('/admin/live-writing-events')}/>
      <MenuRow title="Yayın onayı" detail={data ? `${data.bekleyen.reviewQueue} bekliyor` : undefined} icon="document-text-outline" onPress={() => router.push('/admin/review')}/>
      <MenuRow title="Bildirimler" detail={data ? `${data.bekleyen.sikayetler} bekliyor` : undefined} icon="flag-outline" onPress={() => router.push('/admin/reports')}/>
      <MenuRow title="Geri bildirimler" detail={data ? `${data.bekleyen.feedback} yeni` : undefined} icon="mail-outline" onPress={() => router.push('/admin/feedback')}/>
      <MenuRow title="Kullanıcılar" icon="people-outline" onPress={() => router.push('/admin/users')}/>
      <MenuRow title="Eserler" icon="book-outline" onPress={() => router.push('/admin/works')}/>
      <MenuRow title="Karakterler Çevrimiçi" icon="person-circle-outline" onPress={() => router.push('/admin/characters')}/>
    </View>
    <TextAction title={showStats ? 'Genel sayıları gizle' : 'Genel sayılar'} onPress={() => setShowStats(!showStats)}/>
    {showStats && <View style={styles.card}>
      <AdminLoadState {...stats}/>
      {badges?.map(([label, value]) => <View style={[styles.row, { justifyContent: 'space-between' }]} key={label}>
        <Text style={styles.muted}>{label}</Text><Text style={styles.text}>{value.toLocaleString('tr-TR')}</Text>
      </View>)}
      <AdminRefresh onPress={stats.reload} busy={stats.loading}/>
    </View>}
  </>;
}

export default function Admin() {
  return <Page contentStyle={{ maxWidth: 680 }}><AdminAccess><AdminHome/></AdminAccess></Page>;
}
