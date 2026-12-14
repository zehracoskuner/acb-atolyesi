import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { api } from '../api';
import { useSession } from '../session';
import { Button, ErrorBox, Field, TextAction, spacing, useAction, useUI } from '../ui';

export function AccountDeletionPanel() {
  const { user, deleteAccount } = useSession();
  const { styles } = useUI();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [grant, setGrant] = useState('');
  if (!user) return null;
  const hasPassword = user.hasPassword ?? user.authProvider !== 'google';
  const verify = (body: { currentPassword?: string; code?: string; sendCode?: boolean }) => action.run(async () => {
    const result = await api<{ grant?: string; codeSent?: boolean }>('/user/account/confirmation', 'POST', body);
    if (result.codeSent) setCodeSent(true);
    if (result.grant) { setGrant(result.grant); setPassword(''); setCode(''); }
  });
  function cancel() {
    setOpen(false); setPassword(''); setCode(''); setCodeSent(false); setGrant('');
  }

  if (!open) return <TextAction title="Hesabımı sil" icon="trash-outline" danger onPress={() => setOpen(true)}/>;
  return <View style={{ ...styles.card, gap: spacing.group }}>
    <Text accessibilityRole="header" style={styles.heading}>Hesabını sil</Text>
    <Text style={styles.muted}>{grant ? 'Hesabın doğrulandı. Eserlerin ve bu cihaza ait özel kayıtların kalıcı olarak silinecek.' : 'Devam etmek için hesabını yeniden doğrula.'}</Text>
    {!grant && (hasPassword ? <Field label="Mevcut ACB parolan" secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword}/>
      : <>
        <Button secondary title={codeSent ? 'Yeni kod iste' : 'Doğrulanmış e-postama kod gönder'} busy={action.busy} onPress={() => verify({ sendCode: true })}/>
        {codeSent && <Field label="E-postadaki silme kodu" keyboardType="number-pad" autoComplete="one-time-code" value={code}
          onChangeText={value => setCode(value.replace(/\D/g, '').slice(0, 6))} maxLength={6}/>}
      </>)}
    <ErrorBox error={action.error}/>
    {grant ? <TextAction title="Kalıcı olarak sil" icon="trash-outline" danger disabled={action.busy} onPress={() => action.run(async () => {
      try { await deleteAccount(grant); router.replace('/auth/welcome'); }
      finally { setGrant(''); }
    })}/> : <Button title="Kimliğimi doğrula" busy={action.busy} disabled={hasPassword ? !password : code.length !== 6}
      onPress={() => verify(hasPassword ? { currentPassword: password } : { code })}/>}
    <TextAction title="Vazgeç" disabled={action.busy} onPress={cancel}/>
  </View>;
}
