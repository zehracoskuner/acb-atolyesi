import { afterLogin } from '../../src/components/MemberGate';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import splashMark from '../../assets/splash-icon.png';
import { api, ApiError } from '../../src/api';
import { chooseGoogleIdentity } from '../../src/googleSignIn';
import { LoginScene, useLoginMotion } from '../../src/components/LoginScene';
import { appColors, type AppColors } from '../../src/palette';
import { useSession } from '../../src/session';
import { useResource } from '../../src/useResource';
import type { MobileConfig, User } from '../../src/types';
import { Button, ErrorBox, Field, IconButton, Page, ScreenColors, TextAction, Title, fonts, iconSize, radii, spacing, useAction, useUI } from '../../src/ui';

const splashSource = typeof splashMark === 'string' ? { uri: splashMark } : splashMark;
const libraryColors = appColors('vanilla', 'dark');
const loginColors: AppColors = {
  ...libraryColors,
  surface: `${libraryColors.surface}F5`,
};

export default function Auth() {
  const { colors, styles, dark } = useUI();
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
  if (mode === 'login') return <ScreenColors.Provider value={dark ? loginColors : null}>
    <LoginForm email={email} password={password} setEmail={setEmail} setPassword={setPassword}
      busy={action.busy} error={action.error} submit={submit} google={() => action.run(async () => {
        const idToken = await chooseGoogleIdentity(config.data?.googleWebClientId);
        if (idToken) await loginResult('/auth/google/mobile', { idToken });
      })}/>
  </ScreenColors.Provider>;
  const titles: Record<string, string> = { verify: 'E-postanı doğrula', forgot: 'Şifreyi sıfırla', reset: 'Yeni şifre', complete: 'Hesabını tamamla' };
  const needsTerms = mode === 'register' || mode === 'complete';
  const loginLink = <TextAction title="Zaten hesabın var mı? Giriş yap" onPress={() => router.replace('/auth/login')}/>;
  const fields = <>
    {['register', 'forgot', 'verify', 'reset'].includes(mode) && <Field label="E-posta" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email"/>}
    {(mode === 'register' || (mode === 'complete' && !session.user?.profileComplete)) && <Field label="Kullanıcı adı" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} editable={mode !== 'complete' || canChooseUsername} maxLength={30} placeholder="Kendi kullanıcı adını seç"/>}
    {['register', 'reset'].includes(mode) && <Field label="Yeni şifre (en az 6 karakter)" secureTextEntry value={password} onChangeText={setPassword} autoComplete="new-password"/>}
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
    {mode === 'reset' && <TextAction title="Yeni kod iste" onPress={() => router.push({ pathname: '/auth/forgot', params: { email } })}/>}
    {mode === 'verify' && <><Text style={styles.muted}>Doğrulama bağlantısını da kullanabilirsin. Kod almak için aşağıya dokun.</Text><Button secondary busy={action.busy} title="Doğrulama kodunu gönder" onPress={() => action.run(async () => { await api('/auth/send-verify-otp', 'POST', { email }); setNotice('Doğrulama kodu gönderildi.'); })}/><Button secondary title="Bağlantıyı tekrar gönder" onPress={() => action.run(async () => { await api('/auth/resend-verification', 'POST', { email, client: 'native' }); setNotice('Gönderim isteği işlendi.'); })}/></>}
  </>;
  if (mode === 'register') return <AuthPage title="Kayıt ol" footer={loginLink}>{fields}</AuthPage>;
  return <Page contentStyle={{ maxWidth: 480 }}>
    <View style={{ paddingTop: spacing.section, paddingBottom: spacing.group }}><Title eyebrow="ACB Atölyesi">{titles[mode]}</Title></View>
    {fields}
    {mode !== 'complete' && loginLink}
  </Page>;
}

function AuthPage({ title, footer, children }: PropsWithChildren<{ title: string; footer: ReactNode }>) {
  const { colors, styles, dark, setMode } = useUI();
  const [paused, setPaused] = useState(false);
  const motionAllowed = useLoginMotion() && dark;
  return <Page contentStyle={loginLayout.page} backdrop={<LoginScene dark={dark} motionAllowed={motionAllowed} paused={paused}/>}>
    <Stack.Screen options={{ headerStyle: { backgroundColor: colors.navigationSurface }, headerTintColor: colors.iconPrimary, statusBarStyle: dark ? 'light' : 'dark' }}/>
    <View style={[loginLayout.panel, { backgroundColor: colors.surface, borderColor: colors.divider }]}>
      <View style={loginLayout.heading}>
        <Text accessibilityRole="header" style={[styles.title, loginLayout.title]}>{title}</Text>
        <View style={[loginLayout.themeSwitch, { borderColor: colors.divider }]}>
          <IconButton icon={dark ? 'sunny-outline' : 'moon-outline'}
            label={dark ? 'Açık temaya geç' : 'Gece Kütüphanesi temasına geç'}
            onPress={() => setMode(dark ? 'light' : 'dark')}/>
        </View>
      </View>
      {children}
    </View>
    <View style={[loginLayout.footer, motionAllowed && loginLayout.footerWithMotion]}>
      <View style={[loginLayout.footerAction, { backgroundColor: colors.surface }]}>{footer}</View>
      {motionAllowed && <View style={[loginLayout.motion, { backgroundColor: colors.surface }]}>
        <IconButton icon={paused ? 'play-outline' : 'pause-outline'} label={paused ? 'Arka planı oynat' : 'Arka planı duraklat'}
          onPress={() => setPaused(value => !value)}/>
      </View>}
    </View>
  </Page>;
}

function LoginForm({ email, password, setEmail, setPassword, busy, error, submit, google }: {
  email: string; password: string; setEmail: (value: string) => void; setPassword: (value: string) => void;
  busy: boolean; error: unknown; submit: () => void; google: () => Promise<void>;
}) {
  const { styles, dark } = useUI();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [usingGoogle, setUsingGoogle] = useState(false);
  const keyboardAppearance = dark ? 'dark' : 'light';
  return <AuthPage title="Giriş yap"
    footer={<TextAction title="Hesap oluştur" icon="arrow-forward-outline" onPress={() => router.push('/auth/register')}/>}>
      <Field label="E-posta" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false}
        keyboardType="email-address" keyboardAppearance={keyboardAppearance} autoComplete="email" style={loginLayout.field}/>
      <View>
        <Field label="Şifre" secureTextEntry={!passwordVisible} value={password} onChangeText={setPassword}
          autoCapitalize="none" autoCorrect={false} autoComplete="current-password" keyboardAppearance={keyboardAppearance} returnKeyType="go"
          onSubmitEditing={submit} style={[loginLayout.field, loginLayout.password]}/>
        <View style={loginLayout.visibility}>
          <IconButton icon={passwordVisible ? 'eye-off-outline' : 'eye-outline'}
            label={passwordVisible ? 'Şifreyi gizle' : 'Şifreyi göster'} onPress={() => setPasswordVisible(visible => !visible)}/>
        </View>
      </View>
      <View style={loginLayout.recovery}>
        <TextAction title="Şifremi unuttum" onPress={() => router.push('/auth/forgot')}/>
      </View>
      <ErrorBox error={error}/>
      <Button title="Giriş yap" busy={busy && !usingGoogle} disabled={busy && usingGoogle} onPress={submit} style={loginLayout.button}/>
      <View style={loginLayout.alternative}>
        <View style={[styles.rule, loginLayout.rule]}/><Text style={styles.helper}>veya</Text><View style={[styles.rule, loginLayout.rule]}/>
      </View>
      <Button secondary title="Google ile giriş yap" busy={busy && usingGoogle} disabled={busy && !usingGoogle}
        style={loginLayout.button} onPress={() => { setUsingGoogle(true); void google().finally(() => setUsingGoogle(false)); }}/>
  </AuthPage>;
}

function Welcome({ expired }: { expired: boolean }) {
  const { colors, styles } = useUI();
  const { width, height } = useWindowDimensions();
  const markSize = Math.min(204, Math.round(width * .5), Math.round(height * .26));
  return <Page safeTop contentStyle={{ flexGrow: 1, maxWidth: 440, paddingHorizontal: 28, paddingVertical: 24, gap: 24 }}>
    <Stack.Screen options={{ headerShown: false }}/>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <Text style={[styles.heading, { fontSize: 23 }]}>ACB Atölyesi</Text>
      <View style={[styles.rule, { flex: 1 }]}/>
    </View>

    <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 22 }}>
      <Image source={splashSource} resizeMode="contain" style={{ width: markSize, height: markSize }} accessible={false} accessibilityIgnoresInvertColors/>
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

const loginLayout = StyleSheet.create({
  page: { maxWidth: 460, paddingHorizontal: 18, paddingTop: 28, gap: 14 },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.inset },
  title: { flex: 1, fontSize: 34, lineHeight: 44, letterSpacing: -.9 },
  themeSwitch: { borderWidth: 1, borderRadius: radii.pill },
  panel: { padding: 16, borderRadius: 20, borderWidth: 1, gap: 12 },
  field: { minHeight: 52, borderRadius: radii.surface },
  password: { paddingRight: 52 },
  visibility: { position: 'absolute', right: 4, bottom: 4 },
  recovery: { alignItems: 'flex-end', marginTop: -8, marginBottom: -4 },
  button: { alignSelf: 'stretch', minHeight: 50, borderRadius: radii.surface },
  alternative: { flexDirection: 'row', alignItems: 'center', gap: spacing.inset },
  rule: { flex: 1 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 8 },
  footerWithMotion: { justifyContent: 'space-between' },
  footerAction: { borderRadius: radii.pill, paddingHorizontal: spacing.inset },
  motion: { borderRadius: radii.pill },
});
