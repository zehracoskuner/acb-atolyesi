import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';
import { activeAccountId } from '../src/api';
import { MemberGate } from '../src/components/MemberGate';
import { newFormDraft } from '../src/formDrafts';
import { noteHtmlFromText, sharedNoteText } from '../src/sharedNote';
import { useSession } from '../src/session';
import { Button, Empty, ErrorBox, Loading, Page, Title, useAction, useUI } from '../src/ui';

function SharedContent({ userId }: { userId: string }) {
  const { styles } = useUI();
  const [text, setText] = useState<string>();
  const [error, setError] = useState<unknown>();
  const action = useAction();
  useEffect(() => {
    let active = true;
    if (Platform.OS === 'web') setText('');
    else void import('expo-sharing').then(sharing => {
      if (active) setText(sharedNoteText(sharing.getSharedPayloads()));
    }).catch(failure => { if (active) setError(failure); });
    return () => { active = false; };
  }, []);

  const consume = (save: boolean) => action.run(async () => {
    const sharing = await import('expo-sharing');
    const current = sharedNoteText(sharing.getSharedPayloads());
    if (activeAccountId() !== userId || !current || current !== text) throw new Error('Paylaşılan içerik değişti. Paylaş menüsünden tekrar aç.');
    if (!save) {
      sharing.clearSharedPayloads();
      router.replace('/notes');
      return;
    }
    const draft = newFormDraft(userId, { kind: 'personal' });
    await draft.edit({ content: noteHtmlFromText(current) });
    if (sharedNoteText(sharing.getSharedPayloads()) === current) sharing.clearSharedPayloads();
    if (activeAccountId() === userId) router.replace({ pathname: '/notes', params: { local: draft.draft.localId } });
  });

  return <Page>
    <Title>Paylaşılan içerik</Title>
    {text === undefined && !error && <Loading/>}
    {text === '' && <Empty title="Paylaşılan bir metin veya bağlantı yok."/>}
    {!!text && <>
      <Text selectable style={styles.text}>{text}</Text>
      <Button title="Not taslağına ekle" icon="add-outline" busy={action.busy} onPress={() => consume(true)}/>
      <Button secondary title="Vazgeç" disabled={action.busy} onPress={() => consume(false)}/>
    </>}
    <ErrorBox error={error || action.error}/>
  </Page>;
}
export default function SharedNote() {
  const { user } = useSession();
  const { request } = useLocalSearchParams<{ request?: string }>();
  return <MemberGate title="Paylaşılan içerik" returnTo="/shared-note">
    {user && <SharedContent key={`${user._id}:${request}`} userId={user._id}/>}
  </MemberGate>;
}
