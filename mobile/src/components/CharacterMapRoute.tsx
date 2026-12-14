import { Stack, useLocalSearchParams } from 'expo-router';
import CharacterMapScreen from './CharacterMapScreen';
import { MemberGate } from './MemberGate';
import { Empty, Page } from '../ui';
import type { DialogState } from './CharacterScreens';

export function CharacterRoute({ screen }: { screen: 'list' | 'new' | 'detail' | 'edit' | 'relation' }) {
  const { workId, id, target } = useLocalSearchParams<{ workId: string; id?: string; target?: string }>();
  const initial: DialogState | undefined = screen === 'new' ? { mode: 'new' }
    : screen !== 'list' && typeof id === 'string' ? { mode: screen, id, target: typeof target === 'string' ? target : undefined }
    : undefined;
  return <>
    <Stack.Screen options={{ title: 'Karakter haritası' }}/>
    <MemberGate title="Karakter haritası">
      {typeof workId === 'string' && workId ? <CharacterMapScreen key={workId} workId={workId} initial={initial}/>
        : <Page><Empty title="Eser seçilmedi."/></Page>}
    </MemberGate>
  </>;
}
