import { memo, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused, useNavigation, usePreventRemove } from '@react-navigation/native';
import { Alert, AppState, Keyboard, Pressable, Switch, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { workshopSubtitle } from '../../../shared/liveWritingAnnouncement';
import { communityTimeRemaining, contestReadingApi, scoreLabels, type ContestReading, type EvaluationInput, type FeedbackParts } from '../../../shared/liveWritingEvaluationClient';
import { reviewForm, reviewItemLabel, reviewItemStatus, reviewOverview, reviewReminder, reviewReportReasons, watchEvaluation,
  type EvaluationSnapshot } from '../../../shared/liveWritingEvaluationScreen';
import { constructiveReviewNotice, workshopFeedbackFields } from '../../../shared/liveWritingOrganization.js';
import { api } from '../../src/api';
import { randomUUID } from 'expo-crypto';
import { personalResultMobilePath, workshopHasResultLink } from '../../../shared/liveWritingPersonalResult';
import { openLiveEvaluationSession } from '../../src/liveWriting';
import { FocusedInput, FocusedScrollView, KeyboardViewport } from '../../src/components/KeyboardViewport';
import { defaultReaderPrefs, parseReaderPrefs, readerPrefsKey, type ReaderPrefs } from '../../src/readerModel';
import { useSession } from '../../src/session';
import { Button, Chip, Field, Page, SectionHeading, TextAction, fonts, useUI } from '../../src/ui';

export default function LiveEvaluationScreen() {
  const { id, community } = useLocalSearchParams<{ id:string; community?:string }>();
  const account = useSession().user?._id;
  if (id && account && community === '1') return <CommunityReading key={`${account}:${id}`} id={id}/>;
  return id && account ? <Evaluation key={`${account}:${id}`} id={id} account={account}/> : null;
}

function CommunityReading({ id }: { id:string }) {
  const { styles } = useUI();
  const [agree,setAgree] = useState(false);
  const [item,setItem] = useState<ContestReading|null>(null);
  const [scores,setScores] = useState<Record<string,number>>({});
  const [feedback,setFeedback] = useState('');
  const [notice,setNotice] = useState('');
  const [reason,setReason] = useState('');
  const [busy,setBusy] = useState(false);
  const command = useRef<string|null>(null);
  const endpoint = contestReadingApi(api,id,constructiveReviewNotice.version);
  const assignment = item?.assignment;
  useEffect(() => {
    if (!assignment) return;
    let active = true;
    const check = () => contestReadingApi(api,id,constructiveReviewNotice.version).check(assignment).catch(() => {
      if (active) { setItem(null); setNotice('Atamanın erişimi doğrulanamadı. Yeni metin isteyebilirsin.'); }
    });
    const timer = setInterval(check,15000);
    const listener = AppState.addEventListener('change', next => { if (next === 'active') void check(); });
    return () => { active = false; clearInterval(timer); listener.remove(); };
  },[assignment,id]);
  const run = async (task:()=>Promise<void>) => {
    if (busy) return;
    setBusy(true); setNotice('');
    try { await task(); } catch { setNotice('İşlem doğrulanamadı. Bağlantını ve değerlendirme süresini kontrol et.'); }
    finally { setBusy(false); }
  };
  return <Page><SectionHeading title="Kalem Ustaları · Topluluk değerlendirmesi"/>
    {item ? <>
      <Text style={styles.muted}>{communityTimeRemaining(item.endsAt)} · Atama bitişi {new Date(item.expiresAt).toLocaleTimeString('tr-TR')}</Text>
      <Text selectable style={styles.prose}>{item.text}</Text>
      {item.criteria.map(({ id:key,label }) => <View key={key}><Text style={styles.label}>{label}</Text>
        <View style={styles.row}>{[1,2,3,4,5].map(value => <Chip key={value} title={String(value)} selected={scores[key] === value}
          disabled={busy} onPress={() => setScores(previous => ({ ...previous,[key]:value }))}/>)}</View>
      </View>)}
      <Field label="Yapıcı geri bildirim (isteğe bağlı)" multiline maxLength={500} value={feedback} editable={!busy} onChangeText={setFeedback}/>
      <Button title="Değerlendirmeyi gönder" disabled={busy || Object.keys(scores).length !== item.criteria.length} onPress={() => void run(async () => {
        command.current ??= randomUUID(); await endpoint.submit(item.assignment,command.current,scores,feedback); setItem(null); setNotice('Değerlendirmen kaydedildi.');
      })}/>
      <Text style={styles.label}>Metni bildir</Text><View style={styles.row}>{Object.entries(reviewReportReasons).map(([value,label]) =>
        <Chip key={value} title={label} selected={reason === value} onPress={() => setReason(value)}/>)}</View>
      <Button secondary title="Bildir" disabled={!reason || busy} onPress={() => void run(async () => { await endpoint.report(item.assignment,reason); setNotice('Bildirimin alındı.'); })}/>
    </> : <>
      <View style={styles.row}><Switch accessibilityLabel={constructiveReviewNotice.label} value={agree} onValueChange={setAgree}/>
        <Text style={[styles.text,{ flex:1 }]}>{constructiveReviewNotice.label}</Text></View>
      <Button title="Değerlendirilecek metin al" disabled={!agree || busy} onPress={() => void run(async () => {
        const { item:next } = await endpoint.next(); command.current = null; setScores({}); setFeedback(''); setReason(''); setItem(next);
        if (!next) setNotice('Şu anda sana uygun yeni metin bulunamadı.');
      })}/>
    </>}
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.muted}>{notice}</Text>}
  </Page>;
}

const Reading = memo(function Reading({ text, prefs }: { text:string; prefs:ReaderPrefs }) {
  const { colors } = useUI();
  return <Text selectable style={{ fontFamily:prefs.serif ? fonts.reading : fonts.body,
    fontSize:prefs.size, lineHeight:prefs.size * prefs.spacing, color:colors.textPrimary, paddingVertical:8 }}>{text}</Text>;
});

type Session = ReturnType<typeof openLiveEvaluationSession>;
type Tab = 'reading'|'form';

function Evaluation({ account, id }: { account:string; id:string }) {
  const { styles, colors } = useUI();
  const { top } = useSafeAreaInsets();
  const focused = useIsFocused();
  const initialFocus = useRef(focused);
  const navigation = useNavigation();
  const [session, setSession] = useState<Session|null>(null);
  const [state, setState] = useState<EvaluationSnapshot|null>(null);
  const [active, setActive] = useState('');
  const [tab, setTab] = useState<Tab>('reading');
  const [prefs, setPrefs] = useState(defaultReaderPrefs);
  const [reason, setReason] = useState<keyof typeof reviewReportReasons>();
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [canLeave, setCanLeave] = useState(false);
  const leaving = useRef<(() => void)|null>(null);
  const locked = useRef(false);
  useEffect(() => {
    const current = openLiveEvaluationSession(account,id,initialFocus.current);
    setSession(current);
    const stop = watchEvaluation(current, setState);
    let mounted = true;
    void current.ready.catch(() => { if (mounted) setNotice('Değerlendirme oturumu yüklenemedi.'); });
    void AsyncStorage.getItem(readerPrefsKey(account)).then(raw => { if (mounted) setPrefs(parseReaderPrefs(raw)); }).catch(() => {});
    return () => { mounted = false; stop(); void current.close(); };
  }, [account,id]);
  useEffect(() => { session?.setFocused(focused); }, [session, focused]);
  useEffect(() => { if (canLeave) leaving.current?.(); }, [canLeave]);

  const leave = async (action:() => void) => {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    leaving.current = action;
    try { await session?.flush(); setCanLeave(true); }
    catch { Alert.alert('Cihaz kaydı doğrulanamadı', 'Geri bildirimini kopyalamak için burada kalabilirsin.', [
      { text:'Kal', style:'cancel' },{ text:'Ayrıl', onPress:() => setCanLeave(true) },
    ]); }
  };
  usePreventRemove(!!session && !canLeave, ({ data }) => { void leave(() => navigation.dispatch(data.action)); });

  const sample = state?.sample;
  const view = state && reviewOverview(state);
  const row = view?.rows.find(item => item.assignment === active);
  const index = view?.rows.findIndex(item => item.assignment === active) ?? -1;
  const form = state && active ? reviewForm(state,active) : null;
  const availableCopy = active && state?.pending[active];
  const next = view?.rows.find((item, position) => position > index && ['pending','reading','draft'].includes(item.status) && !item.invalid) ??
    view?.rows.find(item => item.assignment !== active && ['pending','reading','draft'].includes(item.status) && !item.invalid);
  const confirmed = Boolean(row?.status === 'completed' || row?.lateReceipt);
  const feedbackFields = sample?.feedbackFields ?? workshopFeedbackFields;

  function open(assignment:string) {
    const current = session?.snapshot();
    const selected = current?.sample?.items.find(item => item.assignment === assignment);
    if (!selected && !current?.pending[assignment]) return;
    Keyboard.dismiss(); setActive(assignment); setTab(selected?.text ? 'reading' : 'form'); setNotice(''); setReason(undefined); setReporting(false);
    if (selected?.status === 'pending' && selected.text) void command(assignment, 'reading');
  }
  async function command(assignment:string, action:Parameters<Session['stage']>[1], input?:EvaluationInput, options?:Parameters<Session['stage']>[3]) {
    try { await session?.stage(assignment,action,input,options); }
    catch { setNotice('Bu işlem henüz kaydedilemedi. Değerlendirme ve cihaz kaydı durumunu kontrol et.'); }
  }
  function edit(input:EvaluationInput) {
    if (!form?.editable || locked.current) return;
    const count = [...(input.feedbackParts?.liked ?? '')].length + [...(input.feedbackParts?.improve ?? '')].length;
    void command(active,'draft',input,{ auto:true, localOnly:form.late || count > form.limit });
  }
  async function run(work:(current:Session) => unknown|Promise<unknown>, failure:string) {
    if (!session || locked.current) return;
    locked.current = true; setBusy(true); setNotice('');
    try { await work(session); }
    catch { setNotice(failure); }
    finally { locked.current = false; setBusy(false); }
  }

  return <SafeAreaView edges={['top','left','right','bottom']} style={{ flex:1, backgroundColor:colors.background }}>
    <KeyboardViewport androidWindowTop={top}>
      <View style={{ flex:1, width:'100%', maxWidth:750, alignSelf:'center', paddingHorizontal:14 }}>
        <View style={[styles.row,{ paddingVertical:7, borderBottomWidth:1, borderColor:colors.border }]}>
          <Text accessibilityLabel={`Kalan ortak değerlendirme süresi ${view?.clock ?? 'bilinmiyor'}`} style={styles.text}>{view?.clock ?? '—'}</Text>
          {!!sample?.reviewLiveEndsAt && <Text style={styles.muted}>Canlı değerlendirme sonu {new Date(sample.reviewLiveEndsAt).toLocaleTimeString('tr-TR', { hour:'2-digit', minute:'2-digit' })}.{sample.reviewAsyncOpen && ' Açık pencere boyunca Akış’tan geri dönebilirsin.'}</Text>}
          {!!sample?.technicalNotice && <Text accessibilityLiveRegion="polite" style={styles.text}>{sample.technicalNotice}</Text>}
          {!!view?.assigned && <Text style={styles.text}>{view.completed} / {view.assigned} metin değerlendirildi</Text>}
          <Text style={styles.muted}>{view?.connection ?? 'Oturum doğrulanıyor'}</Text>
        </View>
        <FocusedScrollView key={`${active}:${tab}`} keyboardShouldPersistTaps="handled" keyboardRevealInset={15}
          contentContainerStyle={{ gap:10, paddingTop:8, paddingBottom:28 }}>
          <TextAction title="‹ Etkinliğe dön" onPress={() => void leave(() => router.replace({ pathname:'/workshop/[id]', params:{ id } }))}/>
          <Text accessibilityRole="header" style={styles.heading}>{sample?.name ?? 'Anonim değerlendirme'}{sample?.beta && <Text style={styles.metadata}>  Beta</Text>}</Text>
          {!!sample?.name && <Text style={styles.muted}>{workshopSubtitle(sample)}{(sample.sessionNumber ?? 0)>1 && ` · Oturum ${sample.sessionNumber}`}</Text>}
          {!!(view?.saving || view?.status || notice) && <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {[view?.saving,view?.status,notice].filter(Boolean).join(' · ')}</Text>}
          {sample && workshopHasResultLink(sample) && <TextAction title="Kişisel sonucum"
            onPress={() => void leave(() => router.replace(personalResultMobilePath(id)))}/>}
          {!!(state?.offline || state?.error) && !state?.denied && <TextAction title="Bağlantıyı dene" onPress={() => void session?.refresh()}/>}
          {sample?.agreement?.accepted === false && sample.progress.validSubmission && <>
            <Text accessibilityRole="header" style={styles.heading}>Yapıcı değerlendirme onayı</Text><Text style={styles.text}>{sample.agreement.label}</Text>
            <Button title="Onayla" disabled={busy || !!state?.offline} onPress={() => void run(current => current.agree(), 'Onay doğrulanamadı.')}/>
          </>}
          {!active && sample?.agreement?.accepted !== false && <>
            <Text accessibilityRole="header" style={styles.heading}>{view?.finished ? 'Değerlendirmelerini tamamladın' : 'Anonim değerlendirme'}</Text>
            {view?.finished && <Text style={styles.text}>Diğer yazarların gelişimine katkı sağladığın için teşekkürler.</Text>}
            {!!view?.assigned && <Text style={styles.muted}>{view.assigned} atama · {view.remaining} kalan · {view.feedbackCount} yazılı geri bildirim</Text>}
            {sample && state && !view?.rows.length && !view?.closed && sample.status === 'reviewing' && <Text style={styles.muted}>Bu oturumda erişilebilir ataman bulunmuyor.</Text>}
            {state && view?.rows.map((item, position) => <View key={item.assignment} style={[styles.row,{ justifyContent:'space-between', borderBottomWidth:1, borderColor:colors.border, paddingVertical:5 }]}>
              <View style={{ flexShrink:1 }}><Text style={styles.text}>{reviewItemLabel(position)}{item.extra && ' · Ek atama'}</Text>
                <Text style={styles.muted}>{reviewItemStatus(item,state)}</Text></View>
              <TextAction title={`${reviewItemLabel(position)} ${item.status === 'expired' && !item.lateReceipt ? 'geç geri bildirim' : 'aç'}`} onPress={() => open(item.assignment)}/>
            </View>)}
            {sample?.extraAvailable && state?.remaining !== 0 && <>
              <Text accessibilityRole="header" style={styles.heading}>Gönüllü ek değerlendirme</Text>
              <Text style={styles.text}>{(sample.suggestedExtrasRemaining ?? 0) > 0 ?
                `İstersen ${sample.suggestedExtrasRemaining} gönüllü değerlendirme yapabilirsin.` : 'Uygun metinler oldukça değerlendirmeye devam edebilirsin.'}</Text>
              <Button secondary title="Ek değerlendirme al" disabled={busy || !!state?.offline} onPress={() => void run(async current => {
                const assignment = await current.extra();
                if (assignment) open(assignment);
                else setNotice('Şu anda uygun ek atama bulunmuyor.');
              }, 'Ek atama doğrulanamadı. Bağlantıyı kontrol edip tekrar deneyebilirsin.')}/>
            </>}
            {view?.privateCopies.map((assignment,index) => <Button secondary title={`Cihazdaki geri bildirim ${index + 1}`} key={assignment}
              onPress={() => open(assignment)}/>)}
          </>}

          {active && form && state && <>
            <View style={styles.row}>
              <TextAction title="‹ Atamalara dön" onPress={() => { Keyboard.dismiss(); setActive(''); setNotice(''); }}/>
              {!!row?.text && <Chip title="Metni oku" selected={tab === 'reading'} onPress={() => { Keyboard.dismiss(); setTab('reading'); }}/>}
              <Chip title="Değerlendirme" selected={tab === 'form'} onPress={() => setTab('form')}/>
            </View>
            <Text accessibilityRole="header" style={styles.heading}>{index < 0 ? 'Cihazındaki geri bildirim' : reviewItemLabel(index)}</Text>
            {row?.text && tab === 'reading' ? <>
              <View style={styles.row}><Text style={styles.muted}>Yazı boyutu</Text>
                <Chip title="A−" disabled={prefs.size <= 14} onPress={() => setPrefs(previous => ({ ...previous,size:Math.max(14,previous.size-2) }))}/>
                <Chip title="A+" disabled={prefs.size >= 34} onPress={() => setPrefs(previous => ({ ...previous,size:Math.min(34,previous.size+2) }))}/></View>
              <Reading text={row.text} prefs={prefs}/>
              <Button title="Değerlendirmeye geç" onPress={() => setTab('form')}/>
              {row.reported ? <Text style={styles.muted}>Metin bildirimi alındı.</Text> : <TextAction title="Metni bildir" onPress={() => setReporting(!reporting)}/>}
              {row.extra && row.status !== 'completed' && <TextAction title="Ek atamayı bırak" disabled={state.offline || busy}
                onPress={() => void run(async current => { await current.stage(active,'decline'); setActive(''); }, 'Ek atama geri çevrilemedi.')}/>}
              {reporting && <><Text style={styles.text}>Bildirim nedeni</Text><View style={styles.row}>
                {(Object.keys(reviewReportReasons) as (keyof typeof reviewReportReasons)[]).map(key => <Chip key={key}
                  title={reviewReportReasons[key]} selected={reason === key} onPress={() => setReason(key)}/>)}
              </View><Button secondary title="Bildirimi gönder" disabled={!reason || busy || state.offline} onPress={() => {
                if (reason) void run(async current => { await current.report(active,reason); setReporting(false); }, 'Metin bildirimi doğrulanamadı.');
              }}/></>}
            </> : <>
              <Text style={styles.text}>{form.late ? 'Yazdığın yorum geç geri bildirim olarak iletilir. Puanlara ve sıralamaya eklenmez.' : reviewReminder}</Text>
              {form.late && !row?.lateReceipt && !state.lateAllowed && <Text style={styles.muted}>Geç geri bildirim penceresi kapalı. Kendi yorumunu burada okuyabilirsin.</Text>}
              {!row?.text && !confirmed && !form.late && <Text style={styles.muted}>Anonim metin şu anda erişilebilir değil.</Text>}
              {form.conflict && row && !form.late && <>
                <Text style={styles.muted}>Sunucu sürümü değişti. Cihazdaki yorumun aşağıda duruyor.</Text>
                {!!row.text && ['pending','reading','draft'].includes(row.status) && <View style={styles.row}>
                  <TextAction title="Cihazdaki taslağı kullan" onPress={() => void run(current => current.retain(active), 'Cihaz taslağı eşitlenemedi.')}/>
                  <TextAction title="Sunucu taslağını aç" onPress={() => Alert.alert('Cihaz taslağı kaldırılsın mı?', undefined,[
                    { text:'Vazgeç', style:'cancel' },{ text:'Aç', onPress:() => void run(current => current.discard(active), 'Cihaz taslağı kaldırılamadı.') },
                  ])}/>
                </View>}
              </>}
              {form.scoring?.criteria.map(({ id:criterion,label,question }) => <View key={criterion} style={{ gap:4, paddingBottom:6, borderBottomWidth:1, borderColor:colors.border }}>
                <Text style={[styles.text,{ fontFamily:fonts.semibold }]}>{label}</Text>{!!question && <Text style={styles.muted}>{question}</Text>}
                <View style={styles.row}>{Array.from({ length:form.scoring!.maxScore-form.scoring!.minScore+1 }, (_, offset) => {
                  const score = form.scoring!.minScore + offset;
                  const checked = form.draft.scores[criterion] === score;
                  return <Pressable key={score} disabled={!form.editable} accessibilityRole="radio" accessibilityLabel={`${label} ${score} · ${scoreLabels[offset]}`}
                    accessibilityState={{ checked, disabled:!form.editable }} onPress={() => edit({ ...form.input,scores:{ ...form.draft.scores,[criterion]:score } })}
                    style={{ width:46,minHeight:44,alignItems:'center',justifyContent:'center',borderWidth:1,borderRadius:7,borderColor:colors.border,
                      backgroundColor:checked ? colors.selectedSurface : colors.background }}>
                    <Text style={[styles.text,{ fontFamily:checked ? fonts.semibold : fonts.body }]}>{score}</Text>
                  </Pressable>;
                })}</View>
              </View>)}
              {(row || availableCopy) && <>
                {(Object.keys(feedbackFields) as (keyof FeedbackParts)[]).map(key => <View key={key} style={{ gap:4 }}>
                  <Text style={styles.text}>{feedbackFields[key]}</Text>
                  {form.editable ? <FocusedInput accessibilityLabel={feedbackFields[key]} multiline
                    value={form.draft.feedback[key]} style={[styles.input,{ minHeight:84, maxHeight:176,textAlignVertical:'top' }]}
                    onChangeText={text => edit({ ...form.input,feedbackParts:{ ...form.draft.feedback,[key]:text } })}/> :
                    <Text selectable style={styles.text}>{form.draft.feedback[key] || '—'}</Text>}
                </View>)}
                <Text style={styles.muted}>{form.draft.count} / {form.limit} karakter{form.draft.count > form.limit && ' · Sınırı aşan taslak cihazda kalır.'}</Text>
              </>}
              {confirmed && <Text accessibilityLiveRegion="polite" style={styles.muted}>{row?.lateReceipt ? 'Geç geri bildirimin kaydedildi.'
                : row?.invalid ? 'Değerlendirme geçersiz olarak işaretlendi.' : !sample?.scoring && !form.draft.count ? 'Okuma tamamlandı.' : 'Değerlendirmen kaydedildi.'}</Text>}
              {confirmed && next && <Button secondary title="Sonraki metne geç" onPress={() => open(next.assignment)}/>}
              {!confirmed && row && <Button title={form.actionLabel} disabled={!form.ready || busy} onPress={() => {
                Keyboard.dismiss();
                void command(active, form.late ? 'late' : 'complete', form.late ? { feedbackParts:form.input.feedbackParts } : form.input);
              }}/>}
            </>}
          </>}
        </FocusedScrollView>
      </View>
    </KeyboardViewport>
  </SafeAreaView>;
}
