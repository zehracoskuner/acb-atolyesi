import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays } from 'lucide-react';
import { apiGet, apiPatch, apiPost } from '../lib/api';
import { useSession } from '../lib/session';
import { liveWritingParticipationApi, participationActions } from '../../../shared/liveWritingEvents.js';
import { liveWritingLeaderboardNotice, liveWritingPrivacyNotice } from '../../../shared/liveWritingPrivacy.js';
import { constructiveReviewNotice, contestCommunityNotice, workshopBetaNotice, workshopPublicationNotice } from '../../../shared/liveWritingOrganization.js';
import { communityTimeRemaining } from '../../../shared/liveWritingEvaluationClient.ts';
import { officialWebPath } from '../../../shared/liveWritingPublication.ts';
import { canApplyToWorkshop, workshopApplicationLabel, workshopConditions, workshopFeedAction, workshopFeedSchedule, workshopSubtitle, workshopTime } from '../../../shared/liveWritingAnnouncement.ts';
import { workshopWebPath } from '../../../shared/liveWritingLobby.ts';
import { archiveResultLabel, personalResultWebPath, resultDate } from '../../../shared/liveWritingPersonalResult.ts';
import { liveResultArchive } from '../lib/liveWriting';
import '../styles/LiveWritingAnnouncement.css';

const endpoint = liveWritingParticipationApi((path, method, body) => method === 'GET' ? apiGet(path) :
  method === 'PATCH' ? apiPatch(path,body) : apiPost(path,body));

export function LiveWritingArchiveLinks({ organization = 'all', title = 'Atölye Çalışmalarım' }) {
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    liveResultArchive(undefined, organization).then(page => {
      if (active) { setItems(page.items); setNext(page.nextPage); }
    }).catch(() => {});
    return () => { active = false; };
  }, [organization]);
  async function more() {
    if (busy || !next) return;
    setBusy(true); setError('');
    try { const page = await liveResultArchive(next, organization); setItems([...items, ...page.items]); setNext(page.nextPage); }
    catch { setError('Diğer çalışmalar yüklenemedi.'); }
    finally { setBusy(false); }
  }
  if (!items.length) return null;
  return <details className="live-feed-event live-feed-exercise">
    <summary>{title}</summary>
    <ul>{items.map(event => <li key={event.id}><Link to={personalResultWebPath(event.id)}>{archiveResultLabel(event)}</Link>
      {' · '}{resultDate(event.startsAt, event.timeZone)}</li>)}</ul>
    {next && <button onClick={() => void more()} disabled={busy}>Daha eski çalışmalar</button>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

export default function LiveWritingAnnouncement() {
  const account = useSession().user?._id;
  return <WorkshopAnnouncement key={account ?? 'guest'} account={account}/>;
}

function WorkshopAnnouncement({ account }) {
  const [announcements, setAnnouncements] = useState([]);
  const [recent, setRecent] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [resultNotice, setResultNotice] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [incident, setIncident] = useState(null);
  const [contests,setContests] = useState([]);
  const [contestResult,setContestResult] = useState(null);
  useEffect(() => {
    let active = true;
    let latest = 0;
    const refresh = async () => {
      const request = ++latest;
      try {
        const { item, announcements, recentParticipationId, reviews, resultNotice, highlight, incident, contests, contestResult } = await endpoint.pinned(true);
        let cards = announcements ?? (item ? [item] : []);
        if (!announcements && account) {
          // Older backends return just the featured item from /pinned.
          const page = await endpoint.list().catch(() => null);
          if (page) cards = item ? [item, ...page.items.filter(row => row.id !== item.id)] : page.items;
        }
        if (!active || request !== latest) return;
        setAnnouncements(cards); setRecent(recentParticipationId); setReviews(reviews ?? []);
        setResultNotice(resultNotice); setHighlight(highlight); setIncident(incident);
        setContests(contests ?? []); setContestResult(contestResult);
      } catch {
        if (!active || request !== latest) return;
        setAnnouncements([]); setRecent(null); setReviews([]); setResultNotice(null);
        setHighlight(null); setIncident(null); setContests([]); setContestResult(null);
      }
    };
    refresh();
    const timer = setInterval(refresh,20000);
    window.addEventListener('focus',refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus',refresh); };
  }, [account]);
  const links = <>
    {contests.map(contest => <section className="live-feed-event" key={contest.id}>
      <h3>{contest.name} #{contest.number} · Oturum {contest.sessionNumber}</h3>
      <p>Topluluk değerlendirmesi başladı · {communityTimeRemaining(contest.endsAt)}</p>
      {account && <Link to={`${workshopWebPath(contest.id)}/degerlendir?community=1`}>Değerlendirmeye katıl</Link>}
    </section>)}
    {contestResult && <p className="live-feed-event">{contestResult.name} #{contestResult.seriesNumber ?? contestResult.eventNumber}{' '}
      <Link to={officialWebPath(contestResult._id)}>Resmî yarışma sonucu</Link></p>}
    {reviews.map(review => <section className="live-feed-event" key={review.id}>
      <p>{review.name} · Oturum {review.sessionNumber ?? 1} · {review.completed}/{review.assigned} tamamlandı</p>
      {review.deadline && <p>Son değerlendirme {new Date(review.deadline).toLocaleString('tr-TR')}</p>}
      <Link to={`${workshopWebPath(review.id)}/degerlendir`} onClick={() => {
        void apiPost(`/live-writing-events/${review.id}/reviews/return`, {}).catch(() => {});
      }}>Değerlendirmeye devam et</Link>
    </section>)}
    {highlight && <details className="live-feed-event"><summary>{highlight.name} #{highlight.eventNumber} · Öne çıkan metin</summary>
      <p>{highlight.username ?? 'Anonim yazar'}</p><p style={{ whiteSpace:'pre-wrap' }}>{highlight.text}</p>
    </details>}
    {incident && <section className="live-feed-event"><h3>{incident.name} #{incident.eventNumber} · Teknik açıklama</h3>
      <p style={{ whiteSpace:'pre-wrap' }}>{incident.technicalNotice.message}</p></section>}
    {resultNotice && <p className="live-feed-event">{resultNotice.name} #{resultNotice.eventNumber} · Oturum {resultNotice.sessionNumber ?? 1} tamamlandı.
      {resultNotice.canOpen && <> <Link to={personalResultWebPath(resultNotice._id)}>Kişisel sonucunu aç</Link></>}</p>}
  </>;
  return <>
    {announcements.map(item => <WorkshopSummary key={item.id} item={item}/>)}
    {links}
    {recent && !announcements.some(item => item.id === recent || item.assignedSession?.id === recent) &&
      <Link to={workshopWebPath(recent)}>İptal edilen oturumun ayrıntıları</Link>}
  </>;
}

function WorkshopSummary({ item }) {
  const label = workshopApplicationLabel(item);
  return <section className="live-feed-event live-feed-workshop" aria-label="Canlı Yazı Atölyesi duyurusu">
    <div className="live-feed-heading">
      <div><p className="live-feed-meta">ACB Atölyesi · {workshopSubtitle(item)}</p>
        <h3>{item.name}{item.beta && <> <span className="live-feed-beta">Beta</span></>}</h3></div>
      <span className="live-feed-count">{item.activeApplications} başvuru</span>
    </div>
    <div className="live-feed-workshop-footer">
      <div className="live-feed-workshop-details">
        <p className="live-feed-meta live-feed-schedule">
          <CalendarDays size={16} aria-hidden="true" />
          <span>{workshopFeedSchedule(item)}</span>
        </p>
        {label && <p className="live-feed-status">{label}</p>}
      </div>
      <Link className="live-feed-primary" to={`${workshopWebPath(item.id)}${canApplyToWorkshop(item) ? '?apply=1' : ''}`}>
        {workshopFeedAction(item)} <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </div>
  </section>;
}

export function WorkshopApplicationDetails({ id, onApplied }) {
  const [item, setItem] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    endpoint.read(id).then(({ item }) => { if (active) setItem(item); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!item) return <p role="status">Etkinlik bilgileri yükleniyor…</p>;
  return <WorkshopAnnouncementCard item={item} onUpdate={next => {
    setItem(next);
    if (!canApplyToWorkshop(next)) onApplied();
  }}/>;
}

function WorkshopAnnouncementCard({ item, onUpdate }) {
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [consent, setConsent] = useState(false);
  const [constructive, setConstructive] = useState(false);
  const [community, setCommunity] = useState(false);
  const [visibility, setVisibility] = useState({text:'anonymous',feedback:'anonymous'});
  const [target,setTarget] = useState('');
  const person = item.participation;
  const participationLabel = workshopApplicationLabel(item);
  const slot = item.assignedSession;
  const exercise = slot ? slot.exercise : item.exercise;
  const join = canApplyToWorkshop(item);
  const notice = item.requiresPublicationConsent || item.automaticFlow ? workshopPublicationNotice : liveWritingLeaderboardNotice;
  async function run(task) {
    setBusy(true); setError('');
    try { await task(); onUpdate((await endpoint.read(item.id)).item); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  function command(action) {
    const destination = action === 'join' ? item.id : slot?.id ?? item.id;
    const request = { requestId:crypto.randomUUID(), scheduleVersion: action === 'join' ? item.scheduleVersion : slot?.scheduleVersion ?? item.scheduleVersion,
      ...(action === 'confirm' && person?.offer && { offerVersion:person.offer.version }),
      ...(action === 'join' && { visibility,leaderboardConsent:consent,
        ...((item.requiresPublicationConsent || (item.automaticFlow && consent)) && {publicationNoticeVersion:notice.version}),
        ...((constructive || item.automaticFlow) && { constructiveNoticeVersion: constructiveReviewNotice.version }),
        ...(community && item.contestCommunityNoticeVersion && { contestCommunityVersion:contestCommunityNotice.version }) }) };
    void run(() => endpoint.command(destination,action,request));
  }
  const alternatives = (item.sessions ?? []).filter(row => row.id !== slot?.id && ['approved','gathering'].includes(row.status));
  return <section className="live-feed-event workshop-lobby-body" aria-label="Etkinlik ayrıntıları">
    <div className="live-feed-heading">
      <div><p className="live-feed-meta">ACB Atölyesi · {workshopSubtitle(item)}</p>
        <h1>{item.name} {item.beta && <span className="live-feed-beta">Beta</span>}</h1></div>
      <span className="live-feed-meta">{item.activeApplications} başvuru</span>
    </div>
    {(item.description || item.shortDescription) && <p>{item.description || item.shortDescription}</p>}
    <p className="live-feed-meta">{workshopTime(slot?.startsAt ?? item.startsAt, slot?.timeZone ?? item.timeZone)} · {slot?.writingMinutes ?? item.writingMinutes} dk yazma · {slot?.reviewMinutes ?? item.reviewMinutes} dk değerlendirme</p>
    {exercise ? <details className="live-feed-exercise"><summary>{exercise.title}</summary>
      <p className="live-feed-prompt">{exercise.prompt}</p>
      {exercise.constraints && <p className="live-feed-prompt">{exercise.constraints}</p>}
    </details> : <p>Sürpriz yazı egzersizi</p>}
    {participationLabel && <p className="live-feed-status">{participationLabel}{slot && person.status !== 'waitlisted' && ` · Oturum ${slot.number}`}</p>}
    <div className="live-feed-actions">
      {person && <Link to={workshopWebPath(item.id)}>Katılım durumum</Link>}
      {!join && item.action && <button type="button" disabled={busy} onClick={() => command('confirm')}>{participationActions[item.action]}</button>}
      {!join && person?.canWithdraw && <button type="button" disabled={busy} onClick={() => command('withdraw')}>Başvuruyu geri çek</button>}
      {!join && person?.leaderboardConsent?.allowed && <button type="button" disabled={busy} onClick={() => void run(() =>
        endpoint.consent(slot?.id ?? item.id,false,item.publicationNoticeVersion))}>Yayım iznini geri çek</button>}
    </div>
    {person?.canWithdraw && alternatives.length > 0 && <form className="live-feed-actions" onSubmit={event => {
      event.preventDefault(); void run(() => endpoint.requestSession(item.id,target));
    }}><label>Başka oturum<select value={target} onChange={event => setTarget(event.target.value)}>
      <option value="">Saat seç</option>{alternatives.map(row => <option key={row.id} value={row.id}>{workshopTime(row.startsAt,row.timeZone)}</option>)}
    </select></label><button type="submit" disabled={busy || !target}>Oturum talep et</button>
      {person.requestedSession && <span className="live-feed-meta">Oturum talebin alındı.</span>}</form>}
    {!join && !person && <p>Bu etkinliğe şu anda başvuru alınmıyor.</p>}
    {join && <form className="live-feed-application" aria-labelledby={`${formId}-title`} onSubmit={event => { event.preventDefault(); command('join'); }}>
      <div className="live-feed-application-intro">
        <h4 id={`${formId}-title`}>Katılım tercihleri</h4>
        <p>{workshopConditions(item)}.</p>
        {item.beta && <p>{workshopBetaNotice}</p>}
      </div>
      <div className="live-feed-preferences">
        {[['text','Metin görünürlüğü'],['feedback','Geri bildirim görünürlüğü']].map(([field,label]) => <fieldset key={field}>
          <legend>{label}</legend>
          {[['anonymous','Anonim kalmak istiyorum'],['username','Kullanıcı adım görünebilir']].map(([value,title]) =>
            <label key={value}><input name={field} type="radio" checked={visibility[field] === value}
              onChange={() => setVisibility(current => ({ ...current,[field]:value }))} /><span>{title}</span></label>)}
        </fieldset>)}
      </div>
      <div className="live-feed-consents">
        <div className="live-feed-consent">
          <label><input type="checkbox" checked={consent} aria-describedby={`${formId}-publication`}
            onChange={event => setConsent(event.target.checked)} /><span>{notice.label}</span></label>
          <div id={`${formId}-publication`} className="live-feed-meta live-feed-consent-note">
            <p>{item.automaticFlow ? 'Paylaşım isteğe bağlıdır. İzin verirsen metnin anonimlik seçimine göre yayımlanabilir ve izni daha sonra geri alabilirsin.' : notice.detail}</p><p>{liveWritingPrivacyNotice}</p>
          </div>
        </div>
        {item.constructiveNoticeVersion && !item.automaticFlow && <div className="live-feed-consent">
          <label><input type="checkbox" checked={constructive}
            onChange={event => setConstructive(event.target.checked)} /><span>{constructiveReviewNotice.label}</span></label>
        </div>}
        {item.contestCommunityNoticeVersion && <div className="live-feed-consent">
          <label><input type="checkbox" checked={community} aria-describedby={`${formId}-community`}
            onChange={event => setCommunity(event.target.checked)} /><span>{contestCommunityNotice.label}</span></label>
          <p id={`${formId}-community`} className="live-feed-consent-note">{contestCommunityNotice.detail}</p>
        </div>}
      </div>
      {item.automaticFlow && <p className="live-feed-meta">Katılarak diğer yazarlara saygılı ve yapıcı geri bildirim vermeyi kabul edersin.</p>}
      <button type="submit" className="live-feed-primary" disabled={busy || (item.requiresPublicationConsent && !consent) ||
        (!!item.constructiveNoticeVersion && !item.automaticFlow && !constructive)}>{item.automaticFlow ? 'Katıl' : 'Başvuruyu gönder'}</button>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function WorkshopPublicationPreferences() {
  const [preferences, setPreferences] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function update(withdraw = false) {
    setBusy(true); setMessage('');
    try {
      if (withdraw) await apiPatch('/live-writing-events/publication-preferences', { allowed:false });
      setPreferences(await apiGet('/live-writing-events/publication-preferences'));
      if (withdraw) setMessage('Herkese açık atölye paylaşımların kapatıldı.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  return <details className="live-feed-event" onToggle={event => { if (event.currentTarget.open && !busy) void update(); }}>
    <summary>Atölye yayım izinlerim</summary>
    {preferences && <>
      <p>Resmî izin {preferences.official} · Profil kaydı {preferences.profile} · Vitrin metni {preferences.showcase}</p>
      <p>Bu işlem kişisel arşivini ve geçerli ödüllerini saklar.</p>
      <div className="live-feed-actions"><button type="button" disabled={busy || !(preferences.official + preferences.profile + preferences.showcase)}
        onClick={() => void update(true)}>Tüm atölye yayımlarımı kapat</button></div>
    </>}
    {message && <p role="status">{message}</p>}
  </details>;
}
