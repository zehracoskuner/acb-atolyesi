import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { AdminAccess, AdminLoadState, AdminRefresh } from '../../src/components/AdminShared';
import { useResource } from '../../src/useResource';
import { fonts, MenuRow, Page, useUI } from '../../src/ui';

type Stats = {
  kullanicilar: { toplam: number };
  icerik: { toplamEser: number; toplamBolum: number };
  bekleyen: { reviewQueue: number; sikayetler: number; feedback: number };
};

function AdminHome() {
  const { styles, colors } = useUI();
  const stats = useResource<Stats>('/admin/stats');
  const data = stats.data;
  const badges = data && [
    ['Kullanıcı', data.kullanicilar.toplam], ['Eser', data.icerik.toplamEser],
    ['Bölüm', data.icerik.toplamBolum], ['Bekleyen bildirim', data.bekleyen.sikayetler],
  ] as const;
  return <>
    <AdminRefresh onPress={stats.reload} busy={stats.loading}/>
    <AdminLoadState {...stats}/>
    {badges && <View style={[styles.row, { alignItems: 'stretch' }]}>
      {badges.map(([label, value]) => <View key={label} style={{ flexBasis: '46%', flexGrow: 1, padding: 12, gap: 4, backgroundColor: colors.soft, borderRadius: 8 }}>
        <Text style={[styles.text, { fontFamily: fonts.semibold, fontSize: 22, lineHeight: 29 }]}>{value.toLocaleString('tr-TR')}</Text>
        <Text style={styles.muted}>{label}</Text>
      </View>)}
    </View>}
    <View>
      <MenuRow title="Yayın onayı" detail={data ? `${data.bekleyen.reviewQueue} bekliyor` : undefined} icon="document-text-outline" onPress={() => router.push('/admin/review')}/>
      <MenuRow title="Bildirimler" icon="flag-outline" onPress={() => router.push('/admin/reports')}/>
      <MenuRow title="Geri bildirimler" detail={data ? `${data.bekleyen.feedback} yeni` : undefined} icon="mail-outline" onPress={() => router.push('/admin/feedback')}/>
      <MenuRow title="Kullanıcılar" icon="people-outline" onPress={() => router.push('/admin/users')}/>
      <MenuRow title="Eserler" icon="book-outline" onPress={() => router.push('/admin/works')}/>
      <MenuRow title="Karakterler Çevrimiçi" icon="person-circle-outline" onPress={() => router.push('/admin/characters')}/>
      <MenuRow title="Canlı Yazı Atölyesi" icon="create-outline" onPress={() => router.push('/admin/live-writing-events')}/>
    </View>
  </>;
}

export default function Admin() {
  return <Page contentStyle={{ maxWidth: 680 }}><AdminAccess><AdminHome/></AdminAccess></Page>;
}
