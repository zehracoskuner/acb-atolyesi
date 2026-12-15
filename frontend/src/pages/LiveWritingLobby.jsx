import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import Footer from '../components/Footer';
import TopBar from '../components/TopBar';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';
import { useSession } from '../lib/session';
import { workshopSubtitle, workshopTime } from '../../../shared/liveWritingAnnouncement.ts';
import { personalResultWebPath, workshopHasResultLink } from '../../../shared/liveWritingPersonalResult.ts';
import { officialWebPath } from '../../../shared/liveWritingPublication.ts';
import { WorkshopApplicationDetails } from '../components/LiveWritingAnnouncement';
import { EXPLORE_PATH } from '../lib/routes.js';
import { createWorkshopLobby, lobbyConnectionText, lobbyCountdown, workshopLobbyPath, workshopLobbyView } from '../../../shared/liveWritingLobby.ts';
import { workshopHasClosed } from '../../../shared/liveWritingEvents.js';
import '../styles/LiveWritingAnnouncement.css';
import '../styles/LiveWritingLobby.css';

const idle = { sample:null, connection:'checking', error:null, time:null, visited:false };

export default function LiveWritingLobby() {
  const { id } = useParams();
  const account = useSession().user?._id;
  return account ? <Workshop key={`${account}:${id}`} id={id}/> : null;
}

function Workshop({ id }) {
  const [query, setQuery] = useSearchParams();
  const visiting = query.get('room') === '1';
  const applying = query.get('apply') === '1';
  const highlighted = query.get('highlight') === '1';
  const initialVisit = useRef(visiting);
  const controller = useRef(null);
  const [state, setState] = useState(idle);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [target, setTarget] = useState('');
  useEffect(() => {
    const current = createWorkshopLobby(visit => apiGet(`${workshopLobbyPath(id)}${visit ? '?room=1' : ''}`));
    current.setVisit(initialVisit.current);
    controller.current = current;
    const update = current.subscribe(setState);
    const network = () => current.setConnected(navigator.onLine);
    const visibility = () => current.setActive(document.visibilityState !== 'hidden');
    network();
    visibility();
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('offline',network);
    window.addEventListener('online',network);
    return () => {
      update(); current.close();
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('offline',network);
      window.removeEventListener('online',network);
    };
  },[id]);
  useEffect(() => { controller.current?.setVisit(visiting); },[visiting]);
  const { sample, connection, time, visited } = state;
  const member = sample?.participation;
  const room = sample?.room;
  const canAct = connection === 'ready' && !pending;
  const entered = visiting && visited && room?.admitted;
  const closed = sample && workshopHasClosed(sample.status);
  const writing = visiting && visited && connection === 'ready' && (room?.writingReady || (sample?.status === 'writing_paused' && room?.writingAccess));
  const view = sample && workshopLobbyView(sample,time);
  const option = sample?.options.find(row => row.id === target);
  const countdown = lobbyCountdown(time,sample?.schedule.startsAt);
  async function run(work) {
    if (!canAct) return;
    setPending(true); setError('');
    try { await work(); await controller.current?.refresh(); }
    catch (cause) { setError(cause.message); await controller.current?.refresh(); }
    finally { setPending(false); }
  }
  const command = (action) => apiPost(`/live-writing-events/${sample.schedule.id}/participation/${action}`, {
    scheduleVersion:sample.scheduleVersion, requestId:crypto.randomUUID(),
    ...(action === 'confirm' && member.offer && { offerVersion:member.offer.version }),
  });
  const enter = () => run(async () => {
    if (!room.admitted) await command('check-in');
    setQuery({ room:'1' },{ replace:true });
  });
  const back = <Link to={`${EXPLORE_PATH}?view=feed`}>← Akışa dön</Link>;
  function applied() {
    setQuery(previous => { const next = new URLSearchParams(previous); next.delete('apply'); return next; }, { replace:true });
    void controller.current?.refresh();
  }
  if (applying || (!visiting && connection === 'denied' && state.error?.status === 404)) return <div className="workshop-lobby-page">
    <TopBar/><main className="workshop-lobby">{back}<WorkshopApplicationDetails key={id} id={id} onApplied={applied}/>
      {highlighted && <WorkshopHighlight id={id}/>}</main><Footer style={{ color:'inherit' }}/>
  </div>;
  if (writing) return <Navigate replace to={`/yazi-atolyesi/${sample.schedule.id}/yaz`}/>;
  return <div className="workshop-lobby-page"><TopBar/>
    <main className="workshop-lobby">
      {back}
      {highlighted && <WorkshopHighlight id={id}/>}
      <section className="live-feed-event workshop-lobby-body workshop-lobby-participation">
        <div className="workshop-lobby-heading">
          {sample && <p className="live-feed-meta">{workshopSubtitle(sample)}</p>}
          <h1>{sample?.name ?? 'Canlı Yazı Atölyesi'} {sample?.beta && <span className="live-feed-beta">Beta</span>}</h1>
        </div>
        {connection !== 'ready' && <p className="workshop-connection" role="status">{lobbyConnectionText[connection]}</p>}
        {connection === 'denied' && <p>{state.error?.message || 'Bu oturuma erişilemiyor.'}</p>}
        {!sample && connection === 'unavailable' && <button type="button" onClick={() => controller.current?.refresh()}>Tekrar dene</button>}
        {sample && <>
          <div className="workshop-lobby-status">
            <h2>{entered ? 'Bekleme odası' : view.title}</h2>
            <p className="live-feed-schedule"><CalendarDays size={16} aria-hidden="true" />
              <span>{sample.assigned ? `Oturum ${sample.schedule.number} · ` : 'Etkinlik saati · '}
                <time dateTime={sample.schedule.startsAt}>{workshopTime(sample.schedule.startsAt,sample.schedule.timeZone)}</time></span>
            </p>
            <p className="live-feed-meta">{sample.schedule.writingMinutes} dk yazma · {sample.schedule.reviewMinutes} dk okuma ve değerlendirme</p>
            {!entered && sample.previousSchedule && <p className="live-feed-meta">Önceki saat · <time dateTime={sample.previousSchedule.startsAt}>
              {workshopTime(sample.previousSchedule.startsAt,sample.previousSchedule.timeZone)}</time></p>}
            {sample.exerciseTitle && !sample.exercise && <p><strong>Yazı egzersizi</strong> · {sample.exerciseTitle}</p>}
          </div>
          {(sample.technicalNotice || sample.technicalEnd) && <p role="status" style={{ whiteSpace:'pre-wrap' }}>{sample.technicalNotice || sample.technicalEnd}</p>}
          {sample.lobbyAnnouncement && <p className="workshop-lobby-welcome" role="status" style={{ whiteSpace:'pre-wrap' }}><strong>Oda duyurusu</strong><br/>{sample.lobbyAnnouncement.message}</p>}
          {entered ? <>
            <div className="workshop-lobby-arrival">
              <p>Atölyeye giriş yaptın. {member.attendance?.kind === 'late' && 'Geç giriş yaptın. Ortak süre herkes için aynı.'}</p>
              <div className="workshop-lobby-clock">
                {sample.status === 'writing_paused' ? <p>Yazmaya ara verildi.</p> : countdown === '0:00'
                  ? <p>Yazma başlayınca ekran kendiliğinden açılacak.</p>
                  : <><p>Planlanan başlangıca kalan</p><strong>{countdown ?? '—'}</strong></>}
              </div>
            </div>
            {sample.organizationKind === 'contest' ? <div>
              <p>Değerlendirme anonimdir{sample.rankingEnabled ? ' ve derece grup içinde hesaplanır' : ''}. Ortak süreyi takip et.</p>
              <ul>{sample.criteria.map(label => <li key={label}>{label}</li>)}</ul>
              {(sample.trophyEnabled || sample.criterionAwardsEnabled) && <p>Ödüller önceden açıklanan koşullara göre yönetici onayıyla verilir.</p>}
            </div> : sample.welcomeMessage && <div className="workshop-lobby-welcome">
              {sample.welcomeMessage.split(/\n\s*\n/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
              <p className="workshop-lobby-rules">{sample.workshopRules}</p>
            </div>}
            <p className="live-feed-meta">Yazarken kendi sesini, değerlendirirken başka bir yazarın emeğini hatırla.</p>
          </> : <>
            <p className="workshop-lobby-next">{view.detail}</p>
            {sample.scheduleNote && <p>{sample.scheduleNote}</p>}
            {!closed && member.status === 'confirmed' && !room.checkInOpen && !room.admitted && time < Date.parse(room.opensAt) &&
              <p>Oda açılışı · {workshopTime(room.opensAt,sample.schedule.timeZone)}</p>}
            <div className="workshop-actions">
              {sample.reviewAccess ? <Link to={`/yazi-atolyesi/${sample.schedule.id}/degerlendir`}>Değerlendirmeye geç</Link> :
                !closed && room.writingAccess && ['writing','writing_paused','submission'].includes(sample.status) ? <Link to={`/yazi-atolyesi/${sample.schedule.id}/yaz`}>Yazma ekranına dön</Link> : !closed && (room.checkInOpen || room.admitted) &&
                <button type="button" className="workshop-primary" disabled={!canAct} onClick={enter}>{room.writingReady ? 'Yazmaya geç' : 'Bekleme odasına gir'}</button>}
              {!closed && member.canWithdraw && <button type="button" disabled={!canAct} onClick={() => run(() => command('withdraw'))}>Katılımımı geri çek</button>}
              {(sample.hasPersonalResult ?? workshopHasResultLink(sample)) && <Link to={personalResultWebPath(sample.schedule.id)}>Kişisel sonucum</Link>}
              {sample.technicalEnd && member.attendance && <>
                <Link to={`/yazi-atolyesi/${sample.schedule.id}/yaz`}>Cihazdaki taslağı kurtar</Link>
                <Link to={`/yazi-atolyesi/${sample.schedule.id}/arsiv`}>Atölye Çalışmalarımı aç</Link>
              </>}
              {sample.officialPublished && <Link to={officialWebPath(sample.schedule.id)}>Resmî yarışma sonuçları</Link>}
            </div>
            {!!sample.options.length && <form className="workshop-actions" onSubmit={event => {
              event.preventDefault();
              if (option) void run(() => apiPost(`/live-writing-events/${sample.rootId}/session-request`,{ target:option.id }));
            }}>
              <label>Başka oturum<select value={target} onChange={event => setTarget(event.target.value)}>
                <option value="">Saat seç</option>{sample.options.map(row => <option key={row.id} value={row.id}>{workshopTime(row.startsAt,row.timeZone)}</option>)}
              </select></label>
              <button disabled={!canAct || !option}>Başka oturum talep et</button>
              {member.requestedSession && <span>Oturum talebin alındı.</span>}
            </form>}
          </>}
          {(entered || sample.exercise) && (sample.exercise ? <details className="live-feed-exercise">
            <summary>{sample.exercise.title}</summary>
            <p className="live-feed-prompt">{sample.exercise.prompt}</p>
            {sample.exercise.constraints && <p className="live-feed-prompt">{sample.exercise.constraints}</p>}
          </details> : <p>Sürpriz yazı egzersizi</p>)}
          {(sample.publicationAllowed || sample.contestCommunityAllowed) && <div className="workshop-lobby-permissions">
            <h3>Paylaşım izinleri</h3>
            {sample.publicationAllowed && <button type="button" disabled={!canAct} onClick={() => void run(() =>
              apiPatch(`/live-writing-events/${sample.schedule.id}/leaderboard-consent`, { allowed:false }))}>Metnimin yayım iznini geri al</button>}
            {sample.contestCommunityAllowed && <button type="button" disabled={!canAct} onClick={() => void run(() =>
              apiDelete(`/live-writing-events/${sample.schedule.id}/community-consent`))}>Topluluk değerlendirmesi iznimi geri al</button>}
          </div>}
        </>}
        {error && <p role="alert">{error}</p>}
      </section>
    </main><Footer style={{ color:'inherit' }}/></div>;
}

function WorkshopHighlight({ id }) {
  const [text, setText] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    apiGet(`/live-writing-events/${id}/highlight`).then(value => { if (active) setText(value); })
      .catch(cause => { if (active) setError(cause.status === 404 ? 'Öne çıkan metin artık erişilebilir değil.' : cause.message); });
    return () => { active = false; };
  }, [id]);
  if (error) return <p role="status">{error}</p>;
  return text && <section className="live-feed-event" aria-label="Öne çıkan metin">
    <h2>Öne çıkan metin</h2><p>{text.username ?? 'Anonim yazar'}</p><p style={{ whiteSpace:'pre-wrap' }}>{text.text}</p>
  </section>;
}
