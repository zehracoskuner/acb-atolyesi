import { memo, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import TopBar from '../components/TopBar';
import { openLiveEvaluationSession } from '../lib/liveWriting';
import { useSession } from '../lib/session';
import { workshopSubtitle } from '../../../shared/liveWritingAnnouncement.ts';
import { communityTimeRemaining, contestReadingApi, scoreLabels } from '../../../shared/liveWritingEvaluationClient.ts';
import { reviewForm, reviewItemLabel, reviewItemStatus, reviewOverview, reviewReminder, reviewReportReasons,
  watchEvaluation } from '../../../shared/liveWritingEvaluationScreen.ts';
import { constructiveReviewNotice, workshopFeedbackFields } from '../../../shared/liveWritingOrganization.js';
import { apiGet, apiPost, apiPut } from '../lib/api';
import '../styles/LiveWritingScreen.css';
import '../styles/LiveEvaluationScreen.css';
import { personalResultWebPath, workshopHasResultLink } from '../../../shared/liveWritingPersonalResult.ts';

export default function LiveEvaluationScreen() {
  const { id } = useParams();
  const [query] = useSearchParams();
  const account = useSession().user?._id;
  useEffect(() => {
    const typography = document.createElement('link');
    typography.rel = 'stylesheet';
    typography.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600&display=swap';
    document.head.appendChild(typography);
    return () => typography.remove();
  }, []);
  if (id && account && query.get('community') === '1') return <CommunityReading key={`${account}:${id}`} id={id}/>;
  return id && account ? <Evaluation key={`${account}:${id}`} id={id} account={account}/> : null;
}

const communityRequest = (path, method, body) => method === 'GET' ? apiGet(path) : method === 'PUT' ? apiPut(path,body) : apiPost(path,body);

function CommunityReading({ id }) {
  const [agree,setAgree] = useState(false);
  const [item,setItem] = useState(null);
  const [scores,setScores] = useState({});
  const [feedback,setFeedback] = useState('');
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  const [reason,setReason] = useState('');
  const command = useRef(null);
  const endpoint = contestReadingApi(communityRequest,id,constructiveReviewNotice.version);
  const assignment = item?.assignment;
  useEffect(() => {
    if (!assignment) return;
    let active = true;
    const check = () => contestReadingApi(communityRequest,id,constructiveReviewNotice.version).check(assignment).catch(() => {
      if (active) { setItem(null); setNotice('Atamanın erişimi doğrulanamadı. Yeni metin isteyebilirsin.'); }
    });
    const timer = setInterval(check, 15000);
    window.addEventListener('focus',check);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus',check); };
  },[assignment,id]);
  async function run(task) {
    if (busy) return;
    setBusy(true); setNotice('');
    try { await task(); } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }
  return <><TopBar/><main className="live-evaluation"><section className="live-eval-flow">
    <header className="live-eval-head"><h1>Kalem Ustaları · Topluluk değerlendirmesi</h1></header>
    {item ? <>
      <p>{communityTimeRemaining(item.endsAt)} · Atama bitişi {new Date(item.expiresAt).toLocaleTimeString('tr-TR')}</p>
      <Reading text={item.text} scale={1}/>
      <form className="live-eval-flow" onSubmit={event => { event.preventDefault(); void run(async () => {
        command.current ??= crypto.randomUUID(); await endpoint.submit(item.assignment,command.current,scores,feedback);
        setItem(null); setNotice('Değerlendirmen kaydedildi.');
      }); }}>
        {item.criteria.map(({ id:key,label }) => <fieldset className="live-eval-score" key={key} disabled={busy}><legend>{label}</legend><div>
          {[1,2,3,4,5].map(value => <label key={value}><input type="radio" required name={key} value={value} checked={scores[key] === value}
            onChange={() => setScores(current => ({ ...current,[key]:value }))}/><span>{value}</span></label>)}
        </div></fieldset>)}
        <label className="live-eval-field">Yapıcı geri bildirim (isteğe bağlı)<textarea maxLength={500} value={feedback} onChange={event => setFeedback(event.target.value)}/></label>
        <button className="live-eval-primary" disabled={busy || Object.keys(scores).length !== item.criteria.length}>Değerlendirmeyi gönder</button>
      </form>
      <details><summary>Metni bildir</summary><select aria-label="Bildirim nedeni" value={reason} onChange={event => setReason(event.target.value)}>
        <option value="">Neden seç</option>{Object.entries(reviewReportReasons).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
      </select><button type="button" disabled={!reason || busy} onClick={() => void run(async () => { await endpoint.report(item.assignment,reason); setNotice('Bildirimin alındı.'); })}>Bildir</button></details>
    </> : <>
      <label><input type="checkbox" checked={agree} onChange={event => setAgree(event.target.checked)}/> {constructiveReviewNotice.label}</label>
      <button type="button" disabled={!agree || busy} onClick={() => void run(async () => {
        const { item:next } = await endpoint.next(); command.current = null; setScores({}); setFeedback(''); setReason(''); setItem(next);
        if (!next) setNotice('Şu anda sana uygun yeni metin bulunamadı.');
      })}>Değerlendirilecek metin al</button>
    </>}
    {notice && <p role="status">{notice}</p>}
  </section></main></>;
}

const Reading = memo(function Reading({ text, scale }) {
  return <article aria-label="Anonim metin" className="live-eval-prose" style={{ '--review-scale':scale }}>{text}</article>;
});

function Evaluation({ account, id }) {
  const navigate = useNavigate();
  const [state, setState] = useState(null);
  const [active, setActive] = useState('');
  const [tab, setTab] = useState('reading');
  const [notice, setNotice] = useState('');
  const [reason, setReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scale, setScale] = useState(1);
  const session = useRef(null);
  const locked = useRef(false);
  const title = useRef(null);
  const initial = useRef(true);
  useEffect(() => {
    const current = openLiveEvaluationSession(account,id);
    session.current = current;
    const stop = watchEvaluation(current, setState);
    void current.ready.catch(() => setNotice('Değerlendirme oturumu yüklenemedi.'));
    return () => { stop(); void current.close(); };
  }, [account,id]);
  useEffect(() => {
    if (initial.current) { initial.current = false; return; }
    title.current?.focus({ preventScroll:true });
    window.scrollTo(0,0);
  }, [active,tab]);

  const sample = state?.sample;
  const view = state && reviewOverview(state);
  const row = view?.rows.find(item => item.assignment === active);
  const index = view?.rows.findIndex(item => item.assignment === active) ?? -1;
  const form = state && active ? reviewForm(state, active) : null;
  const availableCopy = active && state?.pending[active];
  const next = view?.rows.find((item, position) => position > index && ['pending','reading','draft'].includes(item.status) && !item.invalid) ??
    view?.rows.find(item => item.assignment !== active && ['pending','reading','draft'].includes(item.status) && !item.invalid);
  const confirmed = Boolean(row?.status === 'completed' || row?.lateReceipt);

  function open(assignment) {
    const current = session.current.snapshot();
    const selected = current.sample?.items.find(item => item.assignment === assignment);
    if (!selected && !current.pending[assignment]) return;
    setActive(assignment); setTab(selected?.text ? 'reading' : 'form'); setNotice(''); setReason(''); setReporting(false);
    if (selected?.status === 'pending' && selected.text) void currentCommand(assignment, 'reading');
  }

  async function currentCommand(assignment, action, input, options) {
    try { await session.current.stage(assignment, action, input, options); }
    catch { setNotice('Bu işlem henüz kaydedilemedi. Değerlendirme ve cihaz kaydı durumunu kontrol et.'); }
  }
  function edit(field, value) {
    if (!form?.editable || locked.current) return;
    const input = { ...form.input, [field]:value };
    const count = [...input.feedbackParts.liked].length + [...input.feedbackParts.improve].length;
    void currentCommand(active, 'draft', input, { auto:true, localOnly:form.late || count > form.limit });
  }
  async function run(work, failure) {
    if (locked.current || !session.current) return;
    locked.current = true; setBusy(true); setNotice('');
    try { await work(session.current); }
    catch { setNotice(failure); }
    finally { locked.current = false; setBusy(false); }
  }
  const feedbackFields = sample?.feedbackFields ?? workshopFeedbackFields;

  return <div className="live-writer-page live-evaluation-page">
    <TopBar canNavigate={async () => {
      try { await session.current?.flush(); return true; }
      catch { return window.confirm('Cihaz kaydı doğrulanamadı. Geri bildirimini kopyalamak için ekranda kalabilirsin. Ayrılmak istiyor musun?'); }
    }}/>
    <main className="live-evaluation" aria-label="Anonim değerlendirme">
      <Link to={`/yazi-atolyesi/${id}`}>‹ Etkinliğe dön</Link>
      <header className="live-eval-head">
        <h1>{sample?.name ?? 'Anonim değerlendirme'} {sample?.beta && <small>Beta</small>}</h1>
        {sample?.name && <p>{workshopSubtitle(sample)}{sample.sessionNumber > 1 && ` · Oturum ${sample.sessionNumber}`}</p>}
      </header>
      <div className="live-eval-clock">
        <span role="timer" aria-label={`Kalan ortak değerlendirme süresi ${view?.clock ?? 'bilinmiyor'}`}>{view?.clock ?? '—'}</span>
        {sample?.reviewLiveEndsAt && <p>Canlı değerlendirme sonu {new Date(sample.reviewLiveEndsAt).toLocaleTimeString('tr-TR', { hour:'2-digit', minute:'2-digit' })}.
          {sample.reviewAsyncOpen && ' Açık pencere boyunca Akış’tan geri dönebilirsin.'}</p>}
        {sample?.technicalNotice && <p role="status" style={{ whiteSpace:'pre-wrap' }}>{sample.technicalNotice}</p>}
        {!!view?.assigned && <span>{view.completed} / {view.assigned} metin değerlendirildi</span>}
        <span>{view?.connection ?? 'Oturum doğrulanıyor'}</span>
      </div>
      <div aria-live="polite" className="live-eval-note">{[view?.saving,view?.status,notice].filter(Boolean).join(' · ')}</div>
      {sample && workshopHasResultLink(sample) && <Link to={personalResultWebPath(id)} onClick={async event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        try { await session.current?.flush(); navigate(personalResultWebPath(id)); }
        catch { setNotice('Cihaz kaydını doğruladıktan sonra sonucunu açabilirsin.'); }
      }}>Kişisel sonucum</Link>}
      {(state?.offline || state?.error) && !state.denied && <button type="button" onClick={() => void session.current?.refresh()}>Bağlantıyı dene</button>}

      {sample?.agreement?.accepted === false && sample.progress.validSubmission && <section className="live-eval-flow">
        <h2>Yapıcı değerlendirme onayı</h2><p>{sample.agreement.label}</p>
        <button type="button" className="live-eval-primary" disabled={state.offline || busy}
          onClick={() => run(current => current.agree(), 'Onay doğrulanamadı. Bağlantıyı kontrol et.')}>Onayla</button>
      </section>}

      {!active && sample?.agreement?.accepted !== false && <section className="live-eval-flow">
        <h2 ref={title} tabIndex={-1}>{view?.finished ? 'Değerlendirmelerini tamamladın' : 'Anonim değerlendirme'}</h2>
        {view?.finished && <p>Diğer yazarların gelişimine katkı sağladığın için teşekkürler.</p>}
        {view?.assigned > 0 && <p>{view.assigned} atama · {view.remaining} kalan · {view.feedbackCount} yazılı geri bildirim</p>}
        {sample && !view?.rows.length && !view?.closed && sample.status === 'reviewing' && <p>Bu oturumda erişilebilir ataman bulunmuyor.</p>}
        <ul className="live-eval-list">
          {view?.rows.map((item, position) => <li key={item.assignment}>
            <div><strong>{reviewItemLabel(position)}{item.extra && ' · Ek atama'}</strong><span>{reviewItemStatus(item,state)}</span></div>
            <button type="button" onClick={() => open(item.assignment)} aria-label={`${reviewItemLabel(position)} ${item.status === 'expired' ? 'geç geri bildirim' : 'aç'}`}>
              {item.status === 'expired' && !item.lateReceipt ? 'Geç geri bildirim' : 'Aç'}</button>
          </li>)}
        </ul>
        {sample?.extraAvailable && state.remaining !== 0 && <section className="live-eval-flow">
          <h3>Gönüllü ek değerlendirme</h3><p>{sample.suggestedExtrasRemaining > 0 ?
            `İstersen ${sample.suggestedExtrasRemaining} gönüllü değerlendirme yapabilirsin.` : 'Uygun metinler oldukça değerlendirmeye devam edebilirsin.'}</p>
          <button type="button" disabled={state.offline || busy} onClick={() => run(async current => {
            const assignment = await current.extra();
            if (assignment) open(assignment);
            else setNotice('Şu anda uygun ek atama bulunmuyor.');
          }, 'Ek atama doğrulanamadı. Bağlantıyı kontrol edip tekrar deneyebilirsin.')}>Ek değerlendirme al</button>
        </section>}
        {view?.privateCopies.map((assignment,index) => <button type="button" key={assignment} onClick={() => open(assignment)}>
          Cihazdaki geri bildirim {index + 1}</button>)}
      </section>}

      {active && form && <section className="live-eval-flow">
        <div className="live-eval-tabs">
          <button type="button" onClick={() => { setActive(''); setNotice(''); }}>‹ Atamalara dön</button>
          {row?.text && <button type="button" aria-pressed={tab === 'reading'} onClick={() => setTab('reading')}>Metni oku</button>}
          <button type="button" aria-pressed={tab === 'form'} onClick={() => setTab('form')}>Değerlendirme</button>
        </div>
        <h2 ref={title} tabIndex={-1}>{index < 0 ? 'Cihazındaki geri bildirim' : reviewItemLabel(index)}</h2>
        {row?.text && tab === 'reading' ? <>
          <div className="live-eval-tabs" aria-label="Okuma yazı boyutu">
            {[1,1.2,1.4].map(value => <button type="button" aria-pressed={scale === value} key={value} onClick={() => setScale(value)}>{`%${Math.round(value*100)}`}</button>)}
          </div>
          <Reading text={row.text} scale={scale}/>
          <div className="live-eval-tabs">
            <button type="button" className="live-eval-primary" onClick={() => setTab('form')}>Değerlendirmeye geç</button>
            {row.reported ? <span>Metin bildirimi alındı.</span> : <button type="button" onClick={() => setReporting(!reporting)}>Metni bildir</button>}
            {row.extra && row.status !== 'completed' && <button type="button" disabled={state.offline || busy}
              onClick={() => run(async current => { await current.stage(active,'decline'); setActive(''); }, 'Ek atama geri çevrilemedi.')}>Ek atamayı bırak</button>}
          </div>
          {reporting && <form className="live-eval-flow" onSubmit={event => {
            event.preventDefault();
            void run(async current => { await current.report(active,reason); setReporting(false); }, 'Metin bildirimi doğrulanamadı.');
          }}><label>Bildirim nedeni <select value={reason} onChange={event => setReason(event.target.value)}>
            <option value="">Neden seç</option>{Object.entries(reviewReportReasons).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
          </select></label><button type="submit" disabled={!reason || busy || state.offline}>Bildirimi gönder</button></form>}
        </> : <>
          {form.late ? <p>Yazdığın yorum geç geri bildirim olarak iletilir. Puanlara ve sıralamaya eklenmez.</p> : <p>{reviewReminder}</p>}
          {form.late && !row?.lateReceipt && !state.lateAllowed && <p>Geç geri bildirim penceresi kapalı. Kendi yorumunu burada okuyabilirsin.</p>}
          {!row?.text && !confirmed && !form.late && <p>Anonim metin şu anda erişilebilir değil.</p>}
          {form.conflict && row && !form.late && <div className="live-eval-flow" role="status">
            <p>Sunucu sürümü değişti. Cihazdaki yorumun aşağıda duruyor.</p>
            {row.text && ['pending','reading','draft'].includes(row.status) && <div className="live-eval-tabs">
              <button type="button" onClick={() => run(current => current.retain(active), 'Cihaz taslağı eşitlenemedi.')}>Cihazdaki taslağı kullan</button>
              <button type="button" onClick={() => { if (window.confirm('Cihaz taslağı kaldırılsın mı?')) void run(current => current.discard(active), 'Cihaz taslağı kaldırılamadı.'); }}>Sunucu taslağını aç</button>
            </div>}
          </div>}
          {form.scoring?.criteria.map(({ id:criterion, label, question }) => <fieldset key={criterion} className="live-eval-score" disabled={!form.editable}>
            <legend>{label}</legend>{question && <p>{question}</p>}
            <div>{Array.from({ length:form.scoring.maxScore-form.scoring.minScore+1 }, (_, offset) => {
              const score = form.scoring.minScore + offset;
              return <label key={score} title={scoreLabels[offset]}><input type="radio" name={criterion} value={score}
                aria-label={`${score} · ${scoreLabels[offset] ?? label}`} checked={form.draft.scores[criterion] === score}
                onChange={() => edit('scores',{ ...form.draft.scores, [criterion]:score })}/><span>{score}</span></label>;
            })}</div>
          </fieldset>)}
          {(row || availableCopy) && <>
            {Object.entries(feedbackFields).map(([key,label]) => <label className="live-eval-field" key={key}>
              <span>{label}</span><textarea rows={3} readOnly={!form.editable} value={form.draft.feedback[key]}
                onChange={event => edit('feedbackParts',{ ...form.draft.feedback, [key]:event.target.value })}/>
            </label>)}
            <p className="live-eval-note">{form.draft.count} / {form.limit} karakter{form.draft.count > form.limit && ' · Sınırı aşan taslak cihazda kalır.'}</p>
          </>}
          {confirmed && <p role="status">{row?.lateReceipt ? 'Geç geri bildirimin kaydedildi.' : row?.invalid ? 'Değerlendirme geçersiz olarak işaretlendi.'
            : !sample?.scoring && !form.draft.count ? 'Okuma tamamlandı.' : 'Değerlendirmen kaydedildi.'}</p>}
          {confirmed && next && <button type="button" onClick={() => open(next.assignment)}>Sonraki metne geç</button>}
          {!confirmed && row && <button type="button" className="live-eval-primary" disabled={!form.ready || busy} onClick={() => {
            const input = form.late ? { feedbackParts:form.input.feedbackParts } : form.input;
            void currentCommand(active,form.late ? 'late' : 'complete',input);
          }}>{form.actionLabel}</button>}
        </>}
      </section>}
    </main>
  </div>;
}
