import { MemberGate } from '../src/components/MemberGate';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { discardLocalDrafts } from '../src/sync';
import { api } from '../src/api';
import { EmailChangePanel } from '../src/components/EmailChangePanel';
import { GoogleLinkPanel } from '../src/components/GoogleLinkPanel';
import { AccountDeletionPanel } from '../src/components/AccountDeletionPanel';
import { AppearanceSettings } from '../src/components/AppearanceSettings';
import { HapticSetting } from '../src/components/HapticSetting';
import { WorkshopPublicationPreferences } from '../src/components/LiveWritingAnnouncement';
import { useSession } from '../src/session';
import { useResource } from '../src/useResource';
import type { MobileConfig } from '../src/types';
import { Button, ErrorBox, Field, MenuRow, Page, TextAction, Title, spacing, useAction, useUI } from '../src/ui';
function SettingsRoute() {
  const { colors, styles } = useUI();
  const { user, logout } = useSession(); const action = useAction(); const config = useResource<MobileConfig>('/mobile/config');
  const [currentPassword, setCurrentPassword] = useState(''); const [password, setPassword] = useState(''); const [notice, setNotice] = useState('');
  return <Page><Title>Ayarlar</Title>
    <AppearanceSettings/>
    <View style={styles.rule}/>
    <View style={{ gap: spacing.fine }}>
      <MenuRow title="Profili düzenle" icon="person-outline" onPress={() => router.push('/profile-edit')}/>
      <MenuRow title="Bildirimler" icon="notifications-outline" onPress={() => router.push('/settings/notifications')}/>
      <HapticSetting/>
      {user?.role === 'admin' && <MenuRow title="Yönetim paneli" icon="shield-outline" onPress={() => router.push('/admin')}/>}
      {user?.role === 'moderator' && <MenuRow title="Atölye moderasyonu" icon="shield-outline" onPress={() => router.push('/admin/workshop-moderation')}/>}
    </View>
    <Text accessibilityRole="header" style={styles.heading}>Hesap güvenliği</Text>
    {(user?.hasPassword ?? user?.authProvider !== 'google') && <Field label="Mevcut şifre" secureTextEntry value={currentPassword} onChangeText={setCurrentPassword} autoComplete="current-password"/>}
    <Field label="Yeni şifre" secureTextEntry value={password} onChangeText={setPassword} autoComplete="new-password"/>
    <Button secondary title={(user?.hasPassword ?? user?.authProvider !== 'google') ? 'Şifreyi değiştir' : 'İlk şifreni belirle'} busy={action.busy} disabled={password.length < 6} onPress={() => action.run(async () => {
      if (user?.hasPassword ?? user?.authProvider !== 'google') await api('/user/password', 'PATCH', { currentPassword, newPassword: password });
      else await api('/user/set-password', 'PATCH', { newPassword: password });
      setPassword(''); setCurrentPassword(''); await logout(); router.replace('/auth/login');
    })}/>
    <Text style={styles.muted}>Şifreyi kaydettikten sonra güvenlik için yeniden giriş yapacaksın.</Text>
    <EmailChangePanel currentPassword={currentPassword}/>
    <GoogleLinkPanel key={user?._id} googleWebClientId={config.data?.googleWebClientId}/>
    {user && <WorkshopPublicationPreferences key={`workshop:${user._id}`}/>}
    {config.data?.legal.map(doc => <MenuRow key={doc.id} icon="document-text-outline" title={doc.title} onPress={() => router.push(`/legal/${doc.id}`)}/>)}
    <View style={{ gap: spacing.group }}><Text accessibilityRole="header" style={styles.heading}>Cihazdaki taslakları yönet</Text><Text style={styles.muted}>Çıkış yapmak taslaklarını silmez. Bu cihazda kayıtlı metinleri silmek için aşağıdaki eylemi kullan.</Text>
      <TextAction title="Bu hesaba ait cihaz taslaklarını sil" icon="trash-outline" danger disabled={action.busy} onPress={() => Alert.alert('Yerel taslakları sil?', 'Eşitlenmemiş yazılar ve yedekler geri alınamaz biçimde silinecek.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => action.run(async () => { if (user) await discardLocalDrafts(user._id); setNotice('Yerel taslaklar silindi.'); }) }])}/>
    </View>
    <MenuRow title="Çıkış yap" icon="log-out-outline" disabled={action.busy} onPress={() => action.run(async () => {
      await logout();
      router.replace('/auth/welcome');
    })}/>
    {!!notice && <Text accessibilityLiveRegion="polite" style={[styles.text, { color: colors.success }]}>{notice}</Text>}<ErrorBox error={action.error}/>
    <AccountDeletionPanel key={user?._id}/>
  </Page>;
}

export default function Settings() { return <MemberGate title="Ayarlar"><SettingsRoute/></MemberGate>; }
