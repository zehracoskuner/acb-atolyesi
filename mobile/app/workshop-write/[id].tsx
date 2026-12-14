import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Modal, Platform, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused, useNavigation, usePreventRemove } from '@react-navigation/native';
import { workshopSubtitle } from '../../../shared/liveWritingAnnouncement';
import { confirmWritingMessage, leaveWritingMessage, watchWritingScreen, writingStatus,
  type WritingSession, type WritingSnapshot } from '../../../shared/liveWritingScreen';
import type { LiveRoom } from '../../../shared/liveWriting.js';
import { activeAccountId } from '../../src/api';
import { KeyboardViewport } from '../../src/components/KeyboardViewport';
import { openLiveWritingSession } from '../../src/liveWriting';
import { overlayColors } from '../../src/palette';
import { useSession } from '../../src/session';
import { Button, TextAction, useUI } from '../../src/ui';

export default function LiveWritingScreen() {
  const { id } = useLocalSearchParams<{ id:string }>();
  const account = useSession().user?._id;
  return id && account ? <Writer key={`${account}:${id}`} account={account} id={id}/> : null;
}

const Exercise = memo(function Exercise({ exercise, open, toggle }: { exercise?:LiveRoom['exercise']; open:boolean; toggle:() => void }) {
  const { styles, colors } = useUI();
  const { height, fontScale } = useWindowDimensions();
  if (!exercise) return null;
  return <View style={{ flexShrink:1, borderBottomWidth:1, borderColor:colors.border }}>
    <TextAction title={`${open ? 'Egzersizi daralt' : 'Egzersizi aç'} · ${exercise.title}`} onPress={toggle}/>
    {open && <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight:Math.min(height * (fontScale > 1.2 ? .14 : .21), 150) }}>
      <Text style={[styles.text, { paddingVertical:5 }]}>{exercise.prompt}</Text>
      {!!exercise.constraints && <Text style={styles.muted}>{exercise.constraints}</Text>}
      {!!exercise.hint && <Text style={styles.muted}>{exercise.hint}</Text>}
      {exercise.examples?.map((example, index) => <Text key={index} style={styles.muted}>{example}</Text>)}
    </ScrollView>}
  </View>;
});

type Selection = { start:number; end:number };
type Edit = { text:string; selection:Selection };

const DraftInput = memo(function DraftInput({ session, editable, keyboard }: { session:WritingSession|null; editable:boolean; keyboard:boolean }) {
  const { styles } = useUI();
  const [text, setText] = useState('');
  const [restoreSelection, setRestoreSelection] = useState<Selection>();
  const selection = useRef<Selection>({ start:0, end:0 });
  const current = useRef('');
  const history = useRef<{ undo:Edit[]; redo:Edit[] }>({ undo:[], redo:[] });
  const lastEdit = useRef(-Infinity);
  useEffect(() => {
    if (!session) return;
    const read = () => {
      const next = session.snapshot().text;
      if (next === current.current) return;
      current.current = next;
      history.current = { undo:[], redo:[] };
      lastEdit.current = -Infinity;
      setText(next);
    };
    read();
    return session.subscribe(read);
  }, [session]);
  useEffect(() => {
    if (!restoreSelection) return;
    const reset = setTimeout(() => setRestoreSelection(undefined), 100);
    return () => clearTimeout(reset);
  }, [restoreSelection]);
  const edit = (value:string) => {
    const next = value.replace(/\r\n?/g, '\n');
    if (!session || next === current.current) return;
    const previous = current.current;
    current.current = next;
    if (!session.edit(next)) { current.current = previous; return; }
    const now = performance.now();
    const past = history.current;
    if (now - lastEdit.current > 650 || Math.abs(previous.length - next.length) > 1 || past.redo.length) {
      past.undo = [...past.undo.slice(-29), { text:previous, selection:selection.current }];
    }
    lastEdit.current = now;
    past.redo = [];
    setText(next);
  };
  const restore = (from:'undo'|'redo') => {
    const past = history.current;
    const previous = past[from].at(-1);
    if (!previous || !session) return;
    const replaced = current.current;
    current.current = previous.text;
    if (!session.edit(previous.text)) { current.current = replaced; return; }
    past[from].pop();
    past[from === 'undo' ? 'redo' : 'undo'].push({ text:replaced, selection:selection.current });
    lastEdit.current = -Infinity;
    setText(previous.text);
    setRestoreSelection(previous.selection);
  };
  return <View style={{ flex:1, minHeight:65, gap:2 }}>
    <TextInput accessibilityLabel="Etkinlik metnin" multiline scrollEnabled value={text} editable={editable}
      placeholder={editable ? 'Metnini buraya yaz…' : ''} autoCorrect={false} autoComplete="off" spellCheck={false}
      style={[styles.input, { flex:1, textAlignVertical:'top', minHeight:60, paddingVertical:10 }]}
      selection={restoreSelection} onSelectionChange={({ nativeEvent }) => { selection.current = nativeEvent.selection; }} onChangeText={edit}/>
    {editable && !keyboard && <View style={styles.row}>
      <TextAction title="Geri al" disabled={!history.current.undo.length} onPress={() => restore('undo')}/>
      <TextAction title="Yinele" disabled={!history.current.redo.length} onPress={() => restore('redo')}/>
    </View>}
  </View>;
});

type Dialog = 'submit' | 'takeover' | 'leave' | 'unsafe-leave' | 'copy' | 'recovery' | null;

function Writer({ id, account }: { id:string; account:string }) {
  const { styles, colors } = useUI();
  const { top } = useSafeAreaInsets();
  const navigation = useNavigation();
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const [session, setSession] = useState<Awaited<ReturnType<typeof openLiveWritingSession>>|null>(null);
  const [state, setState] = useState<WritingSnapshot|null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [focus, setFocus] = useState(false);
  const [exerciseOpen, setExerciseOpen] = useState(true);
  const [keyboard, setKeyboard] = useState(false);
  const [canLeave, setCanLeave] = useState(false);
  const [notice, setNotice] = useState('');
  const leaving = useRef<(() => void)|null>(null);
  const busy = useRef(false);
  useEffect(() => {
    let active = true;
    let cleanup: (() => void)|undefined;
    void openLiveWritingSession(account, id, focusedRef.current).then(current => {
      if (!active) { void current.close(); return; }
      setSession(current);
      const stop = watchWritingScreen(current, setState);
      cleanup = () => { stop(); void current.close(); };
    }).catch(() => { if (active) setNotice('Yazma oturumu açılamadı. Katılım ekranından yeniden deneyebilirsin.'); });
    return () => { active = false; cleanup?.(); };
  }, [account, id]);
  useEffect(() => { session?.setFocused(focused); }, [session, focused]);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const room = state?.room;
  const view = state && writingStatus(state);
  const reviewReady = Boolean(focused && room?.reviewAccess && room.status === 'reviewing' && view?.receipt?.eligible);
  useEffect(() => {
    if (reviewReady && activeAccountId() === account) {
      Keyboard.dismiss();
      router.replace({ pathname:'/workshop-review/[id]', params:{ id } });
    }
  }, [account, id, reviewReady]);
  const showRecovery = !!state?.text.trim() && Boolean(state.storageError || state.conflict || state.writerRequired || !state.editable || state.words > (room?.maxWords ?? Infinity));
  const leave = async (action:() => void, confirmed = false) => {
    if (keyboard) { Keyboard.dismiss(); return; }
    leaving.current = action;
    if (!confirmed && session?.snapshot().dirty) { setDialog('leave'); return; }
    await session?.flushLocal();
    if (session?.snapshot().storageError && session.snapshot().text) { setDialog('unsafe-leave'); return; }
    setCanLeave(true);
  };
  usePreventRemove(!!session && !canLeave && activeAccountId() === account, ({ data }) => {
    void leave(() => navigation.dispatch(data.action));
  });
  useEffect(() => { if (canLeave) leaving.current?.(); }, [canLeave]);

  const run = async (operation:() => unknown|Promise<unknown>, error:string) => {
    if (!session || busy.current) return;
    busy.current = true;
    setDialog(null); setNotice('');
    try { await operation(); }
    catch { setNotice(error); }
    finally { busy.current = false; setState(session.snapshot()); }
  };
  const submit = () => void run(async () => {
    try {
      const result = await session?.submit(true);
      if (!result?.text.submission) setNotice('Bu sürüm için geçerli teslim doğrulanmadı. Metnin kişisel taslak olarak kalabilir.');
    } catch (failure) {
      await session?.refresh();
      if (!session?.snapshot().remote?.submission) throw failure;
    }
  }, 'Teslim onayı alınamadı. Bağlantıyı ve oturum durumunu kontrol edip tekrar deneyebilirsin.');
  const toggleExercise = useCallback(() => {
    if (keyboard) { Keyboard.dismiss(); setExerciseOpen(true); }
    else setExerciseOpen(open => !open);
  }, [keyboard]);
  const dismiss = () => setDialog(null);

  return <SafeAreaView edges={['top','left','right','bottom']} style={{ flex:1, backgroundColor:colors.background }}>
    <KeyboardViewport androidWindowTop={top}>
      <View accessibilityLabel="Canlı yazma ekranı" style={{ flex:1, width:'100%', maxWidth:780, alignSelf:'center', gap:5, paddingHorizontal:12, paddingBottom:5 }}>
        {!focus && !keyboard && <>
          <TextAction title="‹ Katılıma dön" onPress={() => void leave(() => router.replace({ pathname:'/workshop/[id]', params:{ id } }))}/>
          <Text accessibilityRole="header" style={styles.heading}>{room?.name ?? 'Canlı Yazı Atölyesi'}{room?.beta && <Text style={styles.metadata}>  Beta</Text>}</Text>
          {room && <Text style={styles.metadata}>{workshopSubtitle(room)}{(room.sessionNumber ?? 0) > 1 && ` · Oturum ${room.sessionNumber}`}</Text>}
        </>}
        <View style={[styles.row, { justifyContent:'space-between', borderBottomWidth:1, borderColor:colors.border }]}>
          <Text accessibilityLabel={`Ortak kalan süre ${view?.clock ?? 'bilinmiyor'}`} style={styles.text}>{view?.clock ?? '—'}</Text>
          {room && <Text style={styles.text}>{state.words} / {room.maxWords} kelime</Text>}
          <TextAction title={focus ? 'Odaktan çık' : 'Odak modu'} onPress={() => {
            if (!focus) setExerciseOpen(false);
            setFocus(!focus);
          }}/>
        </View>
        <Exercise exercise={room?.exercise} open={exerciseOpen && !keyboard} toggle={toggleExercise}/>
        {!keyboard && !focus && <Text style={styles.muted}>{view?.connection ?? 'Oturum doğrulanıyor'}</Text>}
        {!!view?.lastMinute && <Text style={styles.muted}>Son dakika</Text>}
        {!!view?.message && <Text accessibilityLiveRegion="polite" style={styles.text}>{view.message}</Text>}
        {!!(room?.technicalNotice || room?.technicalEnd) && <Text accessibilityLiveRegion="polite" style={styles.text}>{room.technicalNotice || room.technicalEnd}</Text>}
        {!!room?.technicalEnd && <Text accessibilityLiveRegion="polite" style={styles.text}>{state?.dirty ? 'Cihazdaki son kopya sunucu tarafından henüz doğrulanmadı.' :
          state?.remote?.technicalNoteId ? 'Kurtarma kopyası Not Defteri’ne kaydedildi.' : 'Doğrulanmış kurtarma kopyası bulunamadı.'}</Text>}
        {!focus && !keyboard && !!room?.extendedMinutes && <Text style={styles.muted}>Ortak yazma süresine {room.extendedMinutes} dakika eklendi.</Text>}
        {!!view?.receipt?.eligible && <Text style={styles.muted}>{view.reviewOpened ? 'Değerlendirme aşaması açıldı.'
          : view.evaluating ? 'Ortak yazma tamamlandı.' : 'Değerlendirme aşamasının açılması bekleniyor.'}</Text>}
        {view?.differentReceipt && <><Text style={styles.muted}>Aşağıdaki kişisel kopya teslim edilen sürümden farklı.</Text>
          <TextAction title="Teslim edilen sürümü gör" onPress={() => setDialog('copy')}/></>}
        <DraftInput session={session} editable={Boolean(state?.editable && !state.submitting)} keyboard={keyboard}/>
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          {[state?.restoredLocally && 'Cihazındaki taslak geri yüklendi',view?.device,view?.sync,view?.limit, (focus || keyboard) && state?.connection === 'offline' && view?.connection,notice].filter(Boolean).join(' · ')}
        </Text>
        {!keyboard && <View style={styles.row}>
          {room?.reviewAccess && view?.evaluating && <TextAction title="Anonim değerlendirmeye geç"
            onPress={() => void leave(() => router.replace({ pathname:'/workshop-review/[id]', params:{ id } }))}/>}
          {(state?.writerRequired || state?.conflict) && room?.status === 'writing' && state.connection === 'online' && !view?.receipt &&
            <TextAction title="Yazmayı devral" onPress={() => setDialog('takeover')}/>}
          {showRecovery && <TextAction title="Kopyalamak için metni seç" onPress={() => setDialog('copy')}/>}
          {!focus && !!state?.remote?.recovery.length && <TextAction title="Kurtarma kopyaları" onPress={() => setDialog('recovery')}/>}
          {showRecovery && state?.dirty && state.connection === 'online' && !state.syncing &&
            <TextAction title="Kişisel kopyayı sakla" onPress={() => void run(() => session?.recover(), 'Kişisel kurtarma kaydı doğrulanamadı. Cihazındaki metni kopyalayabilirsin.')}/>}
          {state?.connection === 'offline' && <TextAction title="Bağlantıyı dene" onPress={() => void session?.refresh()}/>}
          {room && !room.finalizedAt && !view?.receipt && ['writing','writing_paused','submission'].includes(room.status) &&
            <Button title="Teslim et" disabled={!state.canSubmit || state.submitting} onPress={() => setDialog('submit')}/>}
        </View>}
      </View>
    </KeyboardViewport>
    <Modal transparent visible={!!dialog} animationType="none" onRequestClose={dismiss}>
      <View style={{ flex:1, justifyContent:'center', backgroundColor:overlayColors.scrim, padding:16 }}>
        <View accessibilityViewIsModal style={[styles.card, { gap:10, width:'100%', maxWidth:500, alignSelf:'center', maxHeight:'85%' }]}>
          {dialog === 'submit' && <><Text accessibilityRole="header" style={styles.heading}>Metnini teslim et</Text>
            <Text style={styles.text}>{confirmWritingMessage}</Text>
            <Text style={styles.muted}>{state?.words} / {room?.maxWords} kelime · {view?.connection}</Text>
            <Button title="Teslimi onayla" disabled={!state?.canSubmit} onPress={submit}/></>}
          {dialog === 'takeover' && <><Text accessibilityRole="header" style={styles.heading}>Yazma oturumunu devral</Text>
            <Text style={styles.text}>Bu cihaz aktif olacak. Ortak süre işlemeye devam eder. Ayrı taslaklar kurtarma alanında saklanır.</Text>
            <Button title="Sunucu taslağını aç" onPress={() => void run(() => session?.takeWriter({ keepLocal:false }), 'Devralma tamamlanamadı. Taslak durumunu kontrol et.')}/>
            {(state?.dirty || state?.recoverySaved) && <Button secondary title="Cihazdaki taslağı kullan" onPress={() => void run(() => session?.takeWriter({ keepLocal:true }), 'Devralma tamamlanamadı. Taslak durumunu kontrol et.')}/>}</>}
          {dialog === 'copy' && <><Text accessibilityRole="header" style={styles.heading}>Metnini seç ve kopyala</Text>
            <ScrollView style={{ flexShrink:1 }}><Text selectable style={styles.text}>{state?.text}</Text>
              {view?.differentReceipt && <><Text style={styles.heading}>Teslim edilen sürüm</Text><Text selectable style={styles.text}>{view.receipt?.text}</Text></>}
            </ScrollView></>}
          {dialog === 'recovery' && <><Text accessibilityRole="header" style={styles.heading}>Kişisel kurtarma kopyaları</Text>
            <ScrollView style={{ flexShrink:1 }}>{state?.remote?.recovery.map(copy => <Text key={copy.key} selectable style={[styles.text,{ marginBottom:12 }]}>{copy.text}</Text>)}</ScrollView></>}
          {dialog === 'leave' && <><Text style={styles.text}>{leaveWritingMessage}</Text>
            <Button title="Ayrıl" onPress={() => { dismiss(); if (leaving.current) void leave(leaving.current,true); }}/></>}
          {dialog === 'unsafe-leave' && <><Text style={styles.text}>Cihaz kaydı başarısız oldu. Metnini kopyalamak için burada kalabilirsin.</Text>
            <Button title="Yine de ayrıl" onPress={() => { dismiss(); setCanLeave(true); }}/></>}
          <Button secondary title={dialog === 'copy' || dialog === 'recovery' ? 'Kapat' : 'Vazgeç'} onPress={dismiss}/>
        </View>
      </View>
    </Modal>
  </SafeAreaView>;
}
