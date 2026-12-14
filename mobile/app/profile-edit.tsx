import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { Alert, Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MemberGate } from '../src/components/MemberGate';
import { api } from '../src/api';
import { pickAndUpload } from '../src/images';
import { safeWebsite } from '../src/profile';
import { useResource } from '../src/useResource';
import { useSession } from '../src/session';
import type { User } from '../src/types';
import { Avatar, Button, ErrorBox, Field, Loading, Page, TextAction, Title, confirmDelete, fonts, useAction, useUI } from '../src/ui';
const fields = (p: User) => ({ kullaniciAdi: p.kullaniciAdi, bio: p.bio || '', location: p.location || '', website: p.website || '' });

function ImageSetting({ kind, uri, name, busy, change }: { kind: 'avatar' | 'banner'; uri?: string; name: string; busy: boolean; change: (remove?: boolean) => void }) {
  const { colors, styles } = useUI();
  const [failed, setFailed] = useState<string>();
  const banner = kind === 'banner';
  const label = banner ? 'Banner' : 'Avatar';
  return <View style={[styles.row, { flexWrap: 'nowrap', paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line }]}>
    {uri && failed !== uri ? <Image key={uri} accessibilityLabel={`Mevcut ${kind}`} source={{ uri }} onError={() => setFailed(uri)} resizeMode="cover" accessibilityIgnoresInvertColors
      style={{ width: banner ? 72 : 44, height: 44, borderRadius: banner ? 5 : 22, backgroundColor: colors.soft }}/>
      : banner ? <View accessibilityLabel={uri ? 'Mevcut banner' : undefined} style={{ width: 72, height: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.soft, borderRadius: 5 }}>
        <Ionicons name="image-outline" size={20} color={colors.muted}/>
      </View> : <Avatar name={name} size={44}/>}
    <View style={{ flex: 1 }}>
      <Text style={[styles.muted, { fontFamily: fonts.semibold }]}>{label}</Text>
      <View style={[styles.row, { columnGap: 14, rowGap: 0 }]}>
        <TextAction title={`${label}ı değiştir`} disabled={busy} onPress={() => change()}/>
        {!!uri && <TextAction title={`${label}ı kaldır`} disabled={busy} onPress={() => confirmDelete(`${label} kaldırılsın mı?`, () => change(true))}/>}
      </View>
    </View>
  </View>;
}

function EditProfile() {
  const { styles, colors } = useUI(); const { refresh } = useSession(); const action = useAction(); const navigation = useNavigation();
  const resource = useResource<{ user: User }>('/user/profile'); const initialized = useRef(false);
  const [form, setForm] = useState({ kullaniciAdi: '', bio: '', location: '', website: '' }); const [saved, setSaved] = useState(form); const [notice, setNotice] = useState('');
  useEffect(() => { if (resource.data && !initialized.current) { initialized.current = true; const next = fields(resource.data.user); setForm(next); setSaved(next); } }, [resource.data]);
  const dirty = JSON.stringify(saved) !== JSON.stringify(form);
  usePreventRemove(dirty || action.busy, ({ data }) => {
    if (action.busy) { Alert.alert('İşlem sürüyor', 'Kaydetme veya görsel yükleme tamamlanınca çıkabilirsin.'); return; }
    Alert.alert('Değişiklikler kaydedilmedi', 'Kaydetmeden çıkmak istiyor musun?', [{ text: 'Düzenlemeye devam et', style: 'cancel' }, { text: 'Kaydetmeden çık', style: 'destructive', onPress: () => navigation.dispatch(data.action) }]);
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || (!dirty && !action.busy)) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, action.busy]);
  const imageChange = (kind: 'avatar' | 'banner', remove = false) => action.run(async () => {
    setNotice(''); const field = kind === 'avatar' ? 'avatarUrl' : 'bannerImage';
    const result = remove ? (await api(`/user/${kind}`, 'DELETE'), { [field]: '' }) : await pickAndUpload<Record<string, string>>(`/user/${kind}`, kind);
    if (!result) return;
    if (typeof result[field] !== 'string') throw new Error('Görsel kaydedilemedi. Tekrar dene.');
    // Commit only the server-confirmed URL. A failed upload leaves the old image intact.
    resource.setData(d => d && ({ ...d, user: { ...d.user, [field]: result[field] } }));
    setNotice(remove ? 'Görsel kaldırıldı.' : 'Görsel kaydedildi.'); await refresh();
  });
  const save = () => action.run(async () => {
    setNotice('');
    const website = safeWebsite(form.website);
    if (form.website.trim() && !website) throw new Error('Geçerli bir http veya https web adresi gir.');
    const submitted = { ...form, kullaniciAdi: form.kullaniciAdi.trim(), bio: form.bio.trim(), location: form.location.trim(), website: website || '' };
    await api('/user/profile', 'PATCH', submitted);
    setForm(submitted); setSaved(submitted); setNotice('Profilin kaydedildi.');
    await refresh();
  });
  return <Page scroll={false}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingTop: 6, paddingBottom: 12, gap: 12 }]}>
      <Title>Profili düzenle</Title>
      {resource.loading && !resource.data && <Loading/>}<ErrorBox error={resource.error} retry={resource.reload}/>
      {resource.data && <>
        <View>
          <ImageSetting kind="avatar" uri={resource.data.user.avatarUrl} name={form.kullaniciAdi} busy={action.busy} change={remove => imageChange('avatar', remove)}/>
          <ImageSetting kind="banner" uri={resource.data.user.bannerImage} name={form.kullaniciAdi} busy={action.busy} change={remove => imageChange('banner', remove)}/>
          <Text style={[styles.muted, { marginTop: 5 }]}>JPEG, PNG veya WebP · en fazla 5 MB. Görseller seçimin ardından yüklenir.</Text>
        </View>
        <Field label="Kullanıcı adı" value={form.kullaniciAdi} maxLength={30} autoCapitalize="none" autoCorrect={false} editable={!action.busy} onChangeText={kullaniciAdi => setForm(f => ({ ...f, kullaniciAdi }))}/>
        <Field label="Biyografi" multiline value={form.bio} editable={!action.busy} style={{ minHeight: 84 }} onChangeText={bio => setForm(f => ({ ...f, bio }))}/>
        <Field label="Konum" value={form.location} editable={!action.busy} onChangeText={location => setForm(f => ({ ...f, location }))}/>
        <Field label="Web sitesi" value={form.website} editable={!action.busy} keyboardType="url" autoCapitalize="none" onChangeText={website => setForm(f => ({ ...f, website }))}/>
      </>}
    </ScrollView>
    {resource.data && <View style={[styles.content, { paddingTop: 7, paddingBottom: 8, gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.paper }]}>
      <ErrorBox error={action.error}/>{!!notice && <Text accessibilityLiveRegion="polite" style={styles.text}>{notice}</Text>}
      <View style={[styles.row, { justifyContent: 'space-between', rowGap: 4 }]}>
        <TextAction title="Geri dön" disabled={action.busy} onPress={() => router.back()}/>
        <Button title="Değişiklikleri kaydet" icon="checkmark-outline" busy={action.busy} disabled={!dirty || form.kullaniciAdi.trim().length < 3} onPress={save}/>
      </View>
    </View>}
  </Page>;
}
export default function ProfileEdit() { const { user } = useSession(); return <MemberGate title="Profili düzenle"><EditProfile key={user?._id}/></MemberGate>; }
