import { useCallback } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { JournalComposer } from '../src/components/JournalComposer';
import { MemberGate } from '../src/components/MemberGate';
import { useSession } from '../src/session';
import { Page } from '../src/ui';

export default function Compose() {
  const { user } = useSession();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const close = useCallback(() => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)'); }, []);
  return <MemberGate title="Paylaşım">{user && <Page safeTop contentStyle={{ maxWidth: 680 }}>
    <JournalComposer key={`${user._id}:${id ?? 'new'}`} userId={user._id} id={id} onClose={close}/>
  </Page>}</MemberGate>;
}
