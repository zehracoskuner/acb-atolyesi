import { memo, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import TopBar from '../components/TopBar';
import { openLiveWritingSession } from '../lib/liveWriting';
import { useSession } from '../lib/session';
import { workshopSubtitle } from '../../../shared/liveWritingAnnouncement.ts';
import { confirmWritingMessage, leaveWritingMessage, watchWritingScreen, writingStatus } from '../../../shared/liveWritingScreen.ts';
import '../styles/LiveWritingScreen.css';

export default function LiveWritingScreen() {
  const { id } = useParams();
  const account = useSession().user?._id;
  return account && id ? <Writer key={`${account}:${id}`} account={account} id={id}/> : null;
}

const Exercise = memo(function Exercise({ exercise, open, onToggle }) {
  if (!exercise) return null;
  return <section className="live-writer-exercise">
    <button type="button" aria-expanded={open} aria-controls="live-writer-prompt" onMouseDown={event => event.preventDefault()} onClick={onToggle}>
      {open ? 'Egzersizi daralt' : 'Egzersizi aç'} · {exercise.title}
    </button>
    <div id="live-writer-prompt" hidden={!open} tabIndex={open ? 0 : -1}>
      <p>{exercise.prompt}</p>{exercise.constraints && <p>{exercise.constraints}</p>}
      {exercise.hint && <p>{exercise.hint}</p>}
      {exercise.examples?.map((example, index) => <p key={index}>{example}</p>)}
    </div>
  </section>;
});

const DraftInput = memo(function DraftInput({ session, editable, field }) {
  const [text, setText] = useState('');
  useEffect(() => {
    if (!session) return;
    const read = () => setText(session.snapshot().text);
    read();
    return session.subscribe(read);
  }, [session]);
  return <textarea ref={field} aria-label="Etkinlik metnin" readOnly={!editable} value={text} autoComplete="off" spellCheck
    placeholder={editable ? 'Metnini buraya yaz…' : ''} onChange={event => session?.edit(event.target.value)}/>;
});

function Confirm({ title, close, children }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="live-writer-dialog" ref={dialog} aria-labelledby="live-writer-dialog-title" onCancel={close}>
    <h2 id="live-writer-dialog-title">{title}</h2>{children}
    <button type="button" autoFocus onClick={close}>Vazgeç</button>
  </dialog>;
}

function Writer({ account, id }) {
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [state, setState] = useState(null);
  const [exerciseOpen, setExerciseOpen] = useState(true);
  const [focus, setFocus] = useState(false);
  const [modal, setModal] = useState('');
  const [notice, setNotice] = useState('');
  const action = useRef(false);
  const field = useRef(null);
  useEffect(() => {
    const current = openLiveWritingSession(account, id);
    setSession(current);
    const stop = watchWritingScreen(current, setState);
    const unload = event => {
      const draft = current.snapshot();
      void current.flushLocal();
      if (draft.dirty && !draft.localCurrent) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', unload);
    return () => { stop(); window.removeEventListener('beforeunload', unload); void current.close(); };
  }, [account, id]);

  const room = state?.room;
  const view = state && writingStatus(state);
  const reviewReady = Boolean(room?.reviewAccess && room.status === 'reviewing' && view?.receipt?.eligible);
  useEffect(() => {
    if (reviewReady) navigate(`/yazi-atolyesi/${id}/degerlendir`, { replace:true });
  }, [id, navigate, reviewReady]);
  const showRecovery = !!state?.text.trim() && Boolean(state.storageError || state.conflict || state.writerRequired || !state.editable || state.words > (room?.maxWords ?? Infinity));
  const canLeave = async () => {
    const draft = session?.snapshot();
    if (draft?.dirty && !window.confirm(leaveWritingMessage)) return false;
    await session?.flushLocal();
    const current = session?.snapshot();
    return !(current?.storageError && current.text) || window.confirm('Cihaz kaydı başarısız oldu. Metnini kopyalamak için burada kalabilirsin. Ayrılmak istiyor musun?');
  };
  const confirmLeave = async path => { if (await canLeave()) navigate(path); };
  const run = async (operation, failure) => {
    if (action.current || !session) return;
    action.current = true;
    setModal(''); setNotice('');
    try { await operation(); }
    catch { setNotice(failure); }
    finally { action.current = false; setState(session.snapshot()); }
  };
  const submit = () => run(async () => {
    try {
      const result = await session.submit(true);
      if (!result?.text.submission) setNotice('Bu sürüm için geçerli teslim doğrulanmadı. Metnin kişisel taslak olarak kalabilir.');
    } catch (failure) {
      await session.refresh();
      if (!session.snapshot().remote?.submission) throw failure;
    }
  }, 'Teslim onayı alınamadı. Bağlantıyı ve oturum durumunu kontrol edip tekrar deneyebilirsin.');
  const toggleExercise = useRef(() => setExerciseOpen(open => !open)).current;

  return <div className={`live-writer-page${focus ? ' live-writer-focused' : ''}`}>
    {!focus && <div onClickCapture={event => {
      const link = event.target.closest('a');
      if (!link || event.ctrlKey || event.metaKey || event.shiftKey || link.target || link.origin !== location.origin) return;
      event.preventDefault(); void confirmLeave(`${link.pathname}${link.search}${link.hash}`);
    }}><TopBar canNavigate={canLeave}/></div>}
    <main className="live-writer" aria-label="Canlı yazma ekranı">
      <header className="live-writer-header">
        <div>
          {!focus && <><button type="button" onClick={() => void confirmLeave(`/yazi-atolyesi/${id}`)}>‹ Katılıma dön</button>
            <h1>{room?.name ?? 'Canlı Yazı Atölyesi'} {room?.beta && <small>Beta</small>}</h1>
            {room && <span>{workshopSubtitle(room)}{room.sessionNumber > 1 && ` · Oturum ${room.sessionNumber}`}</span>}</>}
        </div>
        <button type="button" aria-pressed={focus} onMouseDown={event => event.preventDefault()} onClick={() => {
          if (!focus) setExerciseOpen(false);
          setFocus(!focus);
        }}>{focus ? 'Odaktan çık' : 'Odak modu'}</button>
      </header>
      <div className="live-writer-bar">
        <span role="timer" aria-label={`Ortak kalan süre ${view?.clock ?? 'bilinmiyor'}`}>{view?.clock ?? '—'}</span>
        {room && <span>{state.words} / {room.maxWords} kelime</span>}
        {!focus && <span>{view?.connection ?? 'Oturum doğrulanıyor'}</span>}
        {view?.lastMinute && <span>Son dakika</span>}
      </div>
      <Exercise exercise={room?.exercise} open={exerciseOpen} onToggle={toggleExercise}/>
      {view?.message && <p role="status" className="live-writer-message">{view.message}</p>}
      {(room?.technicalNotice || room?.technicalEnd) && <p role="status" style={{ whiteSpace:'pre-wrap' }}>{room.technicalNotice || room.technicalEnd}</p>}
      {room?.technicalEnd && <p role="status">{state.dirty ? 'Cihazdaki son kopya sunucu tarafından henüz doğrulanmadı.' :
        state.remote?.technicalNoteId ? 'Kurtarma kopyası Not Defteri’ne kaydedildi.' : 'Doğrulanmış kurtarma kopyası bulunamadı.'}</p>}
      {!focus && room?.extendedMinutes > 0 && <p>Ortak yazma süresine {room.extendedMinutes} dakika eklendi.</p>}
      {view?.receipt?.eligible && !view.evaluating && <p>Değerlendirme aşamasının açılması bekleniyor.</p>}
      {view?.receipt?.eligible && view.evaluating && <p>{view.reviewOpened ? 'Değerlendirme aşaması açıldı.' : 'Ortak yazma tamamlandı.'}</p>}
      {view?.differentReceipt && <details><summary>Teslim edilen sürümü gör</summary><p className="live-writer-copy">{view.receipt.text}</p></details>}
      {view?.differentReceipt && <p>Aşağıdaki kişisel kopya teslim edilen sürümden farklı.</p>}
      <DraftInput session={session} editable={Boolean(state?.editable && !state.submitting)} field={field}/>
      {!focus && !!state?.remote?.recovery.length && <details><summary>Kişisel kurtarma kopyaları</summary>
        {state.remote.recovery.map(copy => <p key={copy.key} className="live-writer-copy">{copy.text}</p>)}
      </details>}
      <div className="live-writer-feedback" aria-live="polite" aria-atomic="true">
        {[state?.restoredLocally && 'Cihazındaki taslak geri yüklendi', view?.device, view?.sync, view?.limit, focus && state?.connection === 'offline' && view.connection, notice].filter(Boolean).join(' · ')}
      </div>
      <div className="live-writer-actions">
        {room?.reviewAccess && view?.evaluating && <button type="button" onClick={() => void confirmLeave(`/yazi-atolyesi/${id}/degerlendir`)}>Anonim değerlendirmeye geç</button>}
        {(state?.writerRequired || state?.conflict) && room?.status === 'writing' && state.connection === 'online' && !view.receipt &&
          <button type="button" onClick={() => setModal('takeover')}>Yazmayı devral</button>}
        {showRecovery && <button type="button" onClick={() => run(async () => {
          try { await navigator.clipboard.writeText(session.snapshot().text); setNotice('Kişisel metnin kopyalandı.'); }
          catch { field.current?.focus(); field.current?.select(); setNotice('Metin seçildi. Tarayıcının kopyalama komutunu kullanabilirsin.'); }
        }, 'Metin kopyalanamadı.')}>Metni kopyala</button>}
        {showRecovery && state.dirty && state.connection === 'online' && !state.syncing &&
          <button type="button" onClick={() => run(() => session.recover(), 'Kişisel kurtarma kaydı doğrulanamadı. Cihazındaki metni kopyalayabilirsin.')}>Kişisel kopyayı sakla</button>}
        {state?.connection === 'offline' && <button type="button" onClick={() => void session.refresh()}>Bağlantıyı dene</button>}
        {room && !room.finalizedAt && !view.receipt && ['writing','writing_paused','submission'].includes(room.status) &&
          <button type="button" className="live-writer-primary" disabled={!state.canSubmit || state.submitting} onClick={() => setModal('submit')}>Teslim et</button>}
      </div>
    </main>
    {modal === 'submit' && <Confirm title="Metnini teslim et" close={() => setModal('')}>
      <p>{confirmWritingMessage}</p><p>{state.words} / {room?.maxWords} kelime · {view.connection}</p>
      <button type="button" className="live-writer-primary" disabled={!state.canSubmit} onClick={submit}>Teslimi onayla</button>
    </Confirm>}
    {modal === 'takeover' && <Confirm title="Yazma oturumunu devral" close={() => setModal('')}>
      <p>Bu sekme aktif olacak. Ortak süre işlemeye devam eder. Ayrı taslaklar kurtarma alanında saklanır.</p>
      <button type="button" onClick={() => run(() => session.takeWriter({ keepLocal:false }), 'Devralma tamamlanamadı. Taslak durumunu kontrol et.')}>Sunucu taslağını aç</button>
      {(state.dirty || state.recoverySaved) && <button type="button" onClick={() => run(() => session.takeWriter({ keepLocal:true }), 'Devralma tamamlanamadı. Taslak durumunu kontrol et.')}>Cihazdaki taslağı kullan</button>}
    </Confirm>}
  </div>;
}
