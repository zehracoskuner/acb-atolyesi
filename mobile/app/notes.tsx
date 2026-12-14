import { useLocalSearchParams } from 'expo-router';
import { MemberGate } from '../src/components/MemberGate';
import { NoteArchive } from '../src/components/NoteArchive';
import { useSession } from '../src/session';

export default function Notes() {
  const { user } = useSession();
  const { new: newNote, local, note, atolye } = useLocalSearchParams<{ new?: string; local?: string; note?: string; atolye?: string }>();
  return <MemberGate title="Not defteri" returnTo="/notes">
    {user && <NoteArchive key={user._id} scope={{ kind: 'personal', account: user._id }} request={{ newNote, local, note }} workshopOpen={atolye === '1'}/>}
  </MemberGate>;
}
