import { useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../api';
import { chooseGoogleIdentity, googleSignInAvailable } from '../googleSignIn';
import { useSession } from '../session';
import { Button, ErrorBox, Field, spacing, useAction, useUI } from '../ui';
import { router } from 'expo-router';

export function GoogleLinkPanel() {
  const { user, refresh } = useSession();
  const { styles } = useUI();
  const action = useAction();
  const [password, setPassword] = useState('');
  const [linked, setLinked] = useState(false);
  if (!user || !googleSignInAvailable) return null;
  return <View style={{ gap: spacing.fine }}>
    <Text accessibilityRole="header" style={styles.heading}>Google hesabı</Text>
    {user.googleLinked || linked ? <Text accessibilityLiveRegion="polite" style={styles.muted}>Google hesabın bağlı.</Text>
      : user.hasPassword ? <>
        <Field label="Google bağlamak için mevcut ACB şifren" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword}/>
        <Button secondary title="Google hesabını bağla" busy={action.busy} disabled={!password} onPress={() => action.run(async () => {
          const idToken = await chooseGoogleIdentity();
          if (!idToken) return;
          await api('/auth/google/link/mobile', 'POST', { currentPassword: password, idToken });
          setPassword(''); setLinked(true);
          await refresh();
        })}/>
      </> : <Button secondary title="E-postanla şifre belirle" onPress={() => router.push('/auth/forgot')}/>}
    <ErrorBox error={action.error}/>
  </View>;
}
