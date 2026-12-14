import { afterLogin } from '../../src/components/MemberGate';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Image, Pressable, Text, View, useWindowDimensions } from 'react-native';
import splashMark from '../../assets/splash-icon.png';
import { api, ApiError } from '../../src/api';
import { chooseGoogleIdentity, googleSignInAvailable } from '../../src/googleSignIn';
import { useSession } from '../../src/session';
import { useResource } from '../../src/useResource';
import type { MobileConfig, User } from '../../src/types';
import { Button, ErrorBox, Field, Page, TextAction, Title, fonts, iconSize, radii, spacing, useAction, useUI } from '../../src/ui';
export default function Auth() {
  const { colors, styles } = useUI();
  const { mode, email: initialEmail, token: resetToken, otp: initialOtp } = useLocalSearchParams<{ mode: string; email?: string; token?: string; otp?: string }>();
  const session = useSession(); const config = useResource<MobileConfig>('/mobile/config'); const action = useAction();
  const [email, setEmail] = useState(initialEmail || ''); const [password, setPassword] = useState(''); const [username, setUsername] = useState(session.user?.kullaniciAdi || '');
  const [year, setYear] = useState(''); const [otp, setOtp] = useState(initialOtp || ''); const [accepted, setAccepted] = useState(false); const [notice, setNotice] = useState('');
  const canChooseUsername = session.user?.canChooseUsername ?? !session.user?.profileComplete;
  const accountName = session.user?.kullaniciAdi; const provider = session.user?.authProvider; const accountId = session.user?._id;
  useEffect(() => {
    if (mode === 'complete') setUsername(canChooseUsername && (provider === 'google' || provider === 'both') ? '' : accountName || '');
  }, [mode, accountId, accountName, provider, canChooseUsername]);
  useEffect(() => { setAccepted(false); setNotice(''); setPassword(''); }, [mode, config.data?.termsVersion]);
  useEffect(() => {
    if (initialEmail) setEmail(initialEmail);
    if (mode === 'reset') setOtp(initialOtp || '');
  }, [mode, initialEmail, initialOtp]);
  const navigate = (account: User) => router.replace(account.profileComplete && !account.requiresTermsAcceptance ? afterLogin() : '/auth/complete');
  const loginResult = async (path: string, body: unknown) => { const r = await api<{ token: string; user: User }>(path, 'POST', body); await session.setLogin(r.token, r.user); navigate(r.user); };
  const submit = () => action.run(async () => {
    const terms = { termsAccepted: accepted, termsVersion: config.data?.termsVersion };
    if (mode === 'login') {
      try { await loginResult('/auth/login', { email: email.trim().toLowerCase(), sifre: password, client: 'native' }); }
      catch (e) { if (e instanceof ApiError && e.body.code === 'EMAIL_NOT_VERIFIED') router.push({ pathname: '/auth/verify', params: { email } }); else throw e; }
    } else if (mode === 'register') {
      try { await api('/auth/register', 'POST', { kullaniciAdi: username, email: email.trim().toLowerCase(), sifre: password, client: 'native', ...terms }); }
      catch (e) { if (!(e instanceof ApiError && e.body.accountCreated)) throw e; }
      router.replace({ pathname: '/auth/verify', params: { email } });
    } else if (mode === 'verify') await loginResult('/auth/verify-email-otp', { email, otp, client: 'native' });
    else if (mode === 'forgot') { await api('/auth/forgot-password', 'POST', { email: email.trim(), client: 'native' }); router.push({ pathname: '/auth/reset', params: { email: email.trim() } }); }
    else if (mode === 'reset') { await api('/auth/reset-password', 'POST', { email: email.trim(), otp, newPassword: password }); setPassword(''); setOtp(''); setNotice('Şifren güncellendi. Giriş yapabilirsin.'); }
    else if (mode === 'complete') {
      if (!session.user?.profileComplete) await api('/auth/complete-profile', 'POST', { kullaniciAdi: username, birthYear: Number(year), ...terms });
      else await api('/auth/accept-terms', 'POST', terms);
      await session.refresh(); router.replace(afterLogin());
    }
  });
  if (mode === 'welcome') return <Welcome expired={session.expired}/>;
  const titles: Record<string, string> = { login: 'Giriş yap', register: 'Kayıt ol', verify: 'E-postanı doğrula', forgot: 'Şifreyi sıfırla', reset: 'Yeni şifre', complete: 'Hesabını tamamla' };
  const needsTerms = mode === 'register' || mode === 'complete';
  return <Page contentStyle={{ maxWidth: 480 }}><View style={{ paddingTop: spacing.section, paddingBottom: spacing.group }}><Title eyebrow="ACB Atölyesi">{titles[mode]}</Title></View>
    {['login', 'register', 'forgot', 'verify', 'reset'].includes(mode) && <Field label="E-posta" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email"/>}
    {(mode === 'register' || (mode === 'complete' && !session.user?.profileComplete)) && <Field label="Kullanıcı adı" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} editable={mode !== 'complete' || canChooseUsername} maxLength={30} placeholder="Kendi kullanıcı adını seç"/>}
    {['login', 'register', 'reset'].includes(mode) && <Field label={mode === 'login' ? 'Şifre' : 'Yeni şifre (en az 6 karakter)'} secureTextEntry value={password} onChangeText={setPassword} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}/>}
    {mode === 'complete' && !session.user?.profileComplete && <Field label="Doğum yılı" value={year} onChangeText={setYear} keyboardType="number-pad" maxLength={4}/>}
    {mode === 'reset' && <Text style={styles.muted}>{resetToken ? 'Bu bağlantının yerine yeni bir sıfırlama kodu iste.' : 'Adres şifre sıfırlamaya uygunsa e-postana bir kod gelecek.'}</Text>}
    {['verify', 'reset'].includes(mode) && <Field label="E-postadaki 6 haneli kod" value={otp} onChangeText={value => setOtp(value.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" maxLength={6}/>}
    {needsTerms && <View style={styles.card}><Text style={styles.muted}>Güncel metinleri okuyup açıkça kabul et.</Text>
      {config.data?.legal.map(doc => <TextAction key={doc.id} title={doc.title} icon="open-outline" onPress={() => router.push(`/legal/${doc.id}`)}/>)}
      <Pressable accessibilityRole="checkbox" accessibilityLabel="Kullanıcı Sözleşmesi’ni kabul ediyorum." accessibilityState={{ checked: accepted }}
        onPress={() => setAccepted(!accepted)} style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', gap: spacing.group, minHeight: spacing.touch,
          borderRadius: radii.small, backgroundColor: pressed ? colors.pressedSurface : 'transparent',
        })}>
        <Ionicons name={accepted ? 'checkbox-outline' : 'square-outline'} size={iconSize.action} color={accepted ? colors.accent : colors.iconSecondary}/>
        <Text style={[styles.text, { flex: 1 }]}>Kullanıcı Sözleşmesi’ni kabul ediyorum.</Text>
      </Pressable><ErrorBox error={config.error} retry={config.reload}/></View>}
    <ErrorBox error={action.error}/>
    {!!notice && <Text accessibilityLiveRegion="polite" style={[styles.muted, { color: colors.info, backgroundColor: colors.infoSurface,
      padding: spacing.inset, borderRadius: radii.small }]}>{notice}</Text>}
    <Button busy={action.busy} title={mode === 'forgot' ? 'Sıfırlama kodu gönder' : mode === 'verify' ? 'Doğrula' : mode === 'reset' ? 'Şifreyi güncelle' : mode === 'register' ? 'Hesap oluştur' : mode === 'complete' ? 'Devam et' : 'Giriş yap'} disabled={(needsTerms && (!accepted || !config.data)) || (mode === 'complete' && !session.user?.profileComplete && !/^[a-zA-Z0-9_]{3,30}$/.test(username))} onPress={submit}/>
    {mode === 'login' && <><TextAction title="Şifremi unuttum" onPress={() => router.push('/auth/forgot')}/><GoogleLogin onLogin={loginResult} run={action.run}/><View style={styles.rule}/><TextAction title="Hesap oluştur" icon="arrow-forward-outline" onPress={() => router.push('/auth/register')}/></>}
    {mode === 'reset' && <TextAction title="Yeni kod iste" onPress={() => router.push({ pathname: '/auth/forgot', params: { email } })}/>}
    {mode === 'verify' && <><Text style={styles.muted}>Doğrulama bağlantısını da kullanabilirsin. Kod almak için aşağıya dokun.</Text><Button secondary busy={action.busy} title="Doğrulama kodunu gönder" onPress={() => action.run(async () => { await api('/auth/send-verify-otp', 'POST', { email }); setNotice('Doğrulama kodu gönderildi.'); })}/><Button secondary title="Bağlantıyı tekrar gönder" onPress={() => action.run(async () => { await api('/auth/resend-verification', 'POST', { email, client: 'native' }); setNotice('Gönderim isteği işlendi.'); })}/></>}
    {!['complete', 'login'].includes(mode) && <TextAction title="Zaten hesabın var mı? Giriş yap" onPress={() => router.replace('/auth/login')}/>}
  </Page>;
}

function Welcome({ expired }: { expired: boolean }) {
  const { colors, styles } = useUI();
  const { width, height } = useWindowDimensions();
  const markSize = Math.min(204, Math.round(width * .5), Math.round(height * .26));
  const source = typeof splashMark === 'string' ? { uri: splashMark } : splashMark;

  return <Page safeTop contentStyle={{ flexGrow: 1, maxWidth: 440, paddingHorizontal: 28, paddingVertical: 24, gap: 24 }}>
    <Stack.Screen options={{ headerShown: false }}/>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <Text style={[styles.heading, { fontSize: 23 }]}>ACB Atölyesi</Text>
      <View style={[styles.rule, { flex: 1 }]}/>
    </View>

    <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 22 }}>
      <Image source={source} resizeMode="contain" style={{ width: markSize, height: markSize }} accessible={false} accessibilityIgnoresInvertColors/>
      <View style={{ gap: 10, alignSelf: 'stretch', alignItems: 'center' }}>
        <Text accessibilityRole="header" style={[styles.title, { fontSize: 42, lineHeight: 50, letterSpacing: -1.2, textAlign: 'center' }]}>
          {'Hikâyelere yer\u00a0aç.'}
        </Text>
        <Text style={[styles.prose, { maxWidth: 290, fontSize: 15, lineHeight: 25, color: colors.textSecondary, textAlign: 'center' }]}>
          Kendi hikâyeni yaz, yeni eserler oku ve yazarlarla tanış.
        </Text>
      </View>
    </View>

    <View style={{ gap: 8 }}>
      {expired && <Text accessibilityLiveRegion="polite" style={styles.muted}>Oturumun sona erdi. Cihazdaki taslakların korunuyor.</Text>}
      <Button title="Kayıt ol" onPress={() => router.push('/auth/register')}/>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 32 }}>
        <TextAction title="Giriş yap" textStyle={{ fontFamily: fonts.semibold, fontSize: 15 }} onPress={() => router.push('/auth/login')}/>
        <TextAction title="Keşfet" textStyle={{ color: colors.textSecondary, fontSize: 15 }} onPress={() => router.replace('/explore')}/>
      </View>
    </View>
  </Page>;
}

function GoogleLogin({ onLogin, run }: { onLogin: (path: string, body: unknown) => Promise<void>; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  if (!googleSignInAvailable) return null;
  return <Button secondary title="Google ile giriş yap" onPress={() => run(async () => {
    const idToken = await chooseGoogleIdentity();
    if (idToken) await onLogin('/auth/google/mobile', { idToken });
  })}/>;
}
