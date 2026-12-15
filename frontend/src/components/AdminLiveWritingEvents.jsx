import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { liveEventDate as eventDate, liveScheduleFields as scheduleFields, localEventTime, meetupBetaPending, meetupBetaSummary, workshopAdminSections } from '../../../shared/liveWritingAdmin';
import { liveWritingPath as path, participationAdminActions } from '../../../shared/liveWritingEvents.js';
import { adminDownloadArchive, adminGet, adminPatch, adminPost, adminPut } from '../lib/api';
import { confirmWorkshopDates } from '../lib/workshopDateConfirmation';
import { LiveWritingExercisePreview } from './AdminLiveWritingExercise';
import AdminLiveWritingArchive from './AdminLiveWritingArchive';
import { AdminLiveWritingModerators, LiveWritingCases } from './LiveWritingModeration';
import AdminLiveWritingEvaluation from './AdminLiveWritingEvaluation';
import { evaluationActions, evaluationStages } from '../../../shared/liveWritingEvaluationAdmin';
import { workflowLabels } from '../../../shared/liveWritingArchiveAdmin.ts';
import AdminLiveWritingEventForm, { ScoringFields } from './AdminLiveWritingEventForm';
import { ParticipantList, ParticipationControls, ParticipationOverview } from './AdminLiveWritingParticipation';
import AdminLiveWritingMonitor from './AdminLiveWritingMonitor';
import AdminLiveWritingSessions from './AdminLiveWritingSessions';
import AdminLiveWritingResultPolicy from './AdminLiveWritingResultPolicy';
import AdminLiveWritingResultTheme from './AdminLiveWritingResultTheme';
import AdminLiveWritingBeta from './AdminLiveWritingBeta';
import { workshopCanEndForTechnical, workshopOrganizations, workshopTitle } from '../../../shared/liveWritingOrganization.js';
import { liveActionLabels, liveWritingStages } from '../../../shared/liveWriting.js';
import '../styles/AdminLiveWritingEvents.css';

function WorkshopIncident({ item, reload }) {
  const [message, setMessage] = useState(item.technicalDraft?.message ?? '');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function send(action) {
    setBusy(true); setNotice('');
    try {
      await adminPatch(`${path}/${item._id}/incident`, { action, revision:item.revision, reason, message });
      setNotice(action === 'end' ? 'Oturum sonlandırıldı. Mevcut sunucu kopyaları kaydedildi.' : action === 'publish' ? 'Açıklama yayımlandı.' : 'Taslak kaydedildi.');
      setPreview(false); await reload();
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }
  return <details className="adm-live-card"><summary>Teknik aksaklık yönetimi</summary>
    {item.technicalEnd && <p>{item.technicalEnd.reason}</p>}
    <label>Açıklama ve özür mesajı<textarea rows={4} maxLength={1800} value={message} disabled={busy}
      onChange={event => { setMessage(event.target.value); setPreview(false); }}/></label>
    <div className="adm-btn-row">
      <button type="button" disabled={busy || !message.trim()} onClick={() => void send('save')}>Taslağı kaydet</button>
      <button type="button" disabled={busy || !message.trim()} onClick={() => setPreview(true)}>Önizle</button>
    </div>
    {preview && <section aria-label="Açıklama önizlemesi"><p style={{ whiteSpace:'pre-wrap' }}>{message}</p>
      <p>Etkinlik odası ve katılımcıların bildirim kutusu</p>
      <button type="button" disabled={busy} onClick={() => void send('publish')}>Açıklamayı yayımla</button>
    </section>}
    {workshopCanEndForTechnical(item.status) && <><label>Sonlandırma gerekçesi<textarea rows={2} maxLength={500} value={reason}
      disabled={busy} onChange={event => setReason(event.target.value)}/></label>
      <button type="button" disabled={busy || !reason.trim()} onClick={() => void send('end')}>Teknik nedenle sonlandır ve metinleri kurtar</button>
    </>}
    {notice && <p role="status">{notice}</p>}
  </details>;
}

const actionLabels = { ...participationAdminActions, created: 'Taslak oluşturuldu', edited: 'Etkinlik düzenlendi', result_theme: 'Sonuç teması güncellendi',
  lobby_announcement: 'Bekleme odasına duyuru gönderildi', automatic_flow: 'Otomatik katılıma geçildi' };

function WorkshopRemoval({ item, removed }) {
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const eventPath = `${path}/${item._id}`;
  const active = ['gathering', 'writing', 'writing_paused', 'submission', 'reviewing', 'review_paused'].includes(item.status);

  async function backup() {
    setBusy(true); setError(''); setReceipt(null);
    try {
      const proof = await adminDownloadArchive(`${eventPath}/deletion-backup`, AbortSignal.timeout(60_000));
      if (!proof) throw new Error('Yedek doğrulanamadı.');
      setReceipt(proof);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!window.confirm('ZIP yedeğini bilgisayarına kaydettin mi? Onaylarsan etkinlik ve ilişkili kayıtları kalıcı olarak silinecek.')) return;
    setBusy(true); setError('');
    try { await adminPost(`${eventPath}/purge`, { receipt }); removed(); }
    catch (error) { setError(error.message); if (error.status === 409) setReceipt(null); }
    finally { setBusy(false); }
  }

  return <details className="adm-live-card">
    <summary>Etkinliği sil</summary>
    {active ? <p>Silmeden önce açık oturumu bitir veya iptal et.</p> : <>
      <p>Önce ZIP yedeğini indirip bilgisayarında sakla.</p>
      <div className="adm-btn-row">
        <button type="button" className="adm-btn" disabled={busy} onClick={() => void backup()}>Silme yedeğini indir</button>
        {receipt && <button type="button" className="adm-btn adm-btn--reject" disabled={busy} onClick={() => void remove()}>Kalıcı sil</button>}
      </div>
    </>}
    {error && <p className="adm-live-error" role="alert">{error}</p>}
  </details>;
}

function EventDetail({ item, catalog, edit, editDates, save, removed, reload, followUp, manage, openSession }) {
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState('');
  const [allowSmall, setAllowSmall] = useState(false);
  const [publicReason, setPublicReason] = useState('');
  const [schedule, setSchedule] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const sending = useRef(false);
  const overview = useRef(null);
  const [advanced, setAdvanced] = useState(false);
  const [section, setSection] = useState('');
  const [exerciseOpen, setExerciseOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const needsReason = !item.automaticFlow && action && action !== 'postpone';
  const editingDates = action === 'postpone';
  const draft = item.status === 'draft';
  const scheduleInputs = item.automaticFlow ? { startsAt: scheduleFields.startsAt } : scheduleFields;
  const visibleSection = advanced && section;
  const hasResults = evaluationStages.includes(item.status);
  const canTrack = item.status === 'approved' || liveWritingStages.includes(item.status) || (item.automaticFlow && item.status === 'reviewing');
  const status = item.automaticFlow && item.status === 'approved' ? 'Planlandı' : catalog.eventStatusLabels[item.status];

  function begin(next) {
    setAction(next);
    setReason('');
    setPublicReason('');
    setAllowSmall(false);
    setError(null);
    if (next === 'postpone') setSchedule({ timeZone: item.timeZone,
      ...Object.fromEntries(Object.keys(scheduleFields).map(key => [key, localEventTime(item[key], item.timeZone)])),
    });
  }

  async function confirm(event) {
    event.preventDefault();
    if (sending.current) return;
    if (editingDates) {
      if (schedule.startsAt === localEventTime(item.startsAt, item.timeZone) && schedule.timeZone === item.timeZone) {
        setError({ message: 'Etkinlik için farklı bir başlangıç tarihi veya saati seç.' });
        return;
      }
      if (!confirmWorkshopDates(item, schedule, {
        labels: scheduleInputs,
        effect: item.automaticFlow ? 'Yeni saat katılımcılara bildirilecek. Başvurular geçerli kalacak.' :
          'Etkinlik ertelenecek. Yeni tarih için etkinliğin yeniden kesinleştirilmesi ve katılım onaylarının yenilenmesi gerekecek.',
      })) return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await save({ action, reason, ...(editingDates && { ...schedule, publicReason }), ...(action === 'approve' && { allowSmall }) });
      setAction(null);
    } catch (error) { setError(error); }
    finally { sending.current = false; setBusy(false); }
  }

  return <div className="adm-live-detail">
    <section className="adm-live-card adm-live-overview" ref={overview}>
      <header className="adm-live-heading">
        <h2>{item.organizationKind ? workshopTitle(item) : item.name}{item.beta && ' · Beta'}</h2>
        <span className="adm-live-state">{status}</span>
      </header>
      {!item.announcedAt && item.betaProgress?.remaining === 0 && item.betaProgress.completed < item.betaProgress.target &&
        <p className="adm-live-meta">{meetupBetaPending}</p>}
      <dl className="adm-live-facts">
        <div><dt>Başlangıç</dt><dd><time dateTime={item.startsAt}>{eventDate(item.startsAt, item.timeZone)}</time></dd></div>
        {item.stats && <div><dt>{item.automaticFlow ? 'Katılım' : 'Başvuru'}</dt>
          <dd>{item.automaticFlow ? `${item.stats.committed} / ${item.stats.capacity} yer dolu` : `${item.stats.activeApplications} başvuru`}
            {item.stats.waitlisted > 0 && ` · ${item.stats.waitlisted} yedek`}</dd></div>}
        {!draft && item.preview?.registration.open && <div><dt>Son başvuru</dt><dd>{eventDate(item.registrationClosesAt, item.timeZone)}</dd></div>}
      </dl>
      <div className="adm-btn-row">
        {draft && item.canEdit && <button className="adm-btn" disabled={busy} onClick={editDates}>Tarihleri düzenle</button>}
        {!draft && item.actions.includes('postpone') && <button className="adm-btn" disabled={busy} onClick={() => begin('postpone')}>Tarihi değiştir</button>}
        {item.actions.filter(next => next === 'announce' || next === 'approve').map(next => <button key={next} className="adm-btn adm-btn--approve"
          disabled={busy} onClick={() => begin(next)}>{next === 'approve' ? 'Etkinliği onayla' : 'Duyur'}</button>)}
        <button type="button" className="adm-btn" aria-expanded={advanced} onClick={() => setAdvanced(value => !value)}>
          {advanced ? 'Yönetim seçeneklerini gizle' : 'Yönetim seçenekleri'}
        </button>
      </div>
      {action && <form className="adm-live-confirm" onSubmit={confirm}>
        {action === 'approve' && <>
          <p>Etkinlik planlanan etkinlikler listesine alınacak.</p>
          {item.stats?.belowRecommendedMinimum && <label className="adm-live-check"><input type="checkbox" checked={allowSmall} disabled={busy} onChange={event => setAllowSmall(event.target.checked)} /> Önerilen katılım sayısının altında da onayla</label>}
        </>}
        {editingDates && <>
          <h3>Tarihleri düzenle</h3>
          <p className="adm-live-meta">{item.automaticFlow ? 'Başvurular yeni başlangıçtan 1 dakika önce kapanır.' : 'Yeni başlangıç ve son başvuru saatleri gelecekte olmalı. Başvurular açıldıysa mevcut açılış saatini koruyabilirsin.'}</p>
          <div className="adm-live-grid adm-live-grid--four">
            {Object.entries(scheduleInputs).map(([key, label]) => <label key={key}>{label}
              <input type="datetime-local" value={schedule[key]} disabled={busy} required onChange={event => setSchedule(current => ({ ...current, [key]: event.target.value }))} />
            </label>)}
            <label>Saat dilimi<input maxLength={80} value={schedule.timeZone} disabled={busy} required onChange={event => setSchedule(current => ({ ...current, timeZone: event.target.value }))} /></label>
            <details className="adm-live-wide"><summary>Katılımcılara not ekle</summary>
              <label>Not<textarea maxLength={240} value={publicReason} disabled={busy} onChange={event => setPublicReason(event.target.value)}/></label>
            </details>
          </div>
        </>}
        {needsReason && <label>İşlem gerekçesi<textarea value={reason} rows={2} required maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} /></label>}
        {error && <p className="adm-live-error" role="alert">{error.message} {error.status === 409 && <button type="button" className="adm-btn" onClick={reload}>Etkinliği yenile</button>}</p>}
        <div className="adm-btn-row">
          <button type="button" className="adm-btn" onClick={() => setAction(null)} disabled={busy}>Vazgeç</button>
          <button type="submit" className={`adm-btn ${action === 'cancel' ? 'adm-btn--reject' : 'adm-btn--approve'}`}
            disabled={busy || (needsReason && !reason.trim()) || (action === 'approve' && item.stats?.belowRecommendedMinimum && !allowSmall)}>
            {busy ? 'İşleniyor…' : editingDates ? 'Tarihleri kaydet' : `${actionLabels[action]} işlemini onayla`}
          </button>
        </div>
      </form>}
    </section>
    {advanced && <label className="adm-live-section-picker">Yönetim bölümü<select aria-label="Yönetim bölümü" value={section} onChange={event => setSection(event.target.value)}>
      <option value="">Bölüm seç</option>
      {Object.entries(workshopAdminSections).filter(([key]) => key !== 'results' || hasResults || item.organizationKind)
        .map(([key, title]) => <option key={key} value={key}>{title}</option>)}
    </select></label>}
    {(visibleSection === 'session' || (!visibleSection && canTrack)) && <AdminLiveWritingMonitor id={item._id} statusLabels={catalog.eventStatusLabels}
      changed={reload} automatic={item.automaticFlow} showOptions={visibleSection === 'session'} eventStatus={item.status}
      openOptions={() => { setAdvanced(true); setSection('session'); }} />}
    {visibleSection === 'participation' && <>
    <dl className="adm-live-card adm-live-facts">
      <div><dt>Başvuru açılışı</dt><dd>{eventDate(item.registrationOpensAt, item.timeZone)}</dd></div>
      <div><dt>Son başvuru</dt><dd>{eventDate(item.registrationClosesAt, item.timeZone)}</dd></div>
    </dl>
    <ParticipationOverview item={item} catalog={catalog} />
    <ParticipationControls key={item.revision} item={item} maxCapacity={catalog.initialTotalCapacity} followUp={followUp} refresh={reload} submit={manage} />
    <ParticipantList path={`${path}/${item._id}`} timeZone={item.timeZone} />
    </>}
    {visibleSection === 'session' && <>
    {item.actions.includes('cancel') && !liveWritingStages.includes(item.status) && <button className="adm-btn adm-btn--reject" disabled={busy}
      onClick={() => { begin('cancel'); overview.current?.scrollIntoView({ block: 'start' }); }}>Etkinliği iptal et</button>}
    {item.organizationKind && (item.parentEvent ?
      <button className="adm-btn" onClick={() => openSession(item.parentEvent)}>Ana etkinliği aç</button> :
      <details className="adm-live-card" open={sessionsOpen} onToggle={event => setSessionsOpen(event.currentTarget.open)}>
        <summary>Oturumları yönet</summary>
        {sessionsOpen && <AdminLiveWritingSessions item={item} openSession={openSession} statusLabels={catalog.eventStatusLabels}/>}
      </details>)}
    {item.organizationKind && item.announcedAt && item.reviewEnabled && <WorkshopIncident item={item} reload={reload}/>}
    </>}
    {visibleSection === 'appearance' && <>
    <section className="adm-live-card"><header className="adm-live-heading"><h2>Egzersiz</h2>
      {item.canEdit && <button className="adm-btn" disabled={busy} onClick={edit}>Etkinliği düzenle</button>}
    </header>
      {item.exercise ? <><p>{item.exercise.title}</p><details open={exerciseOpen} onToggle={event => setExerciseOpen(event.currentTarget.open)}><summary>Egzersizi oku</summary>
        {exerciseOpen && <LiveWritingExercisePreview exercise={item.exercise} catalog={catalog} />}
      </details></> : <p>{item.automaticFlow ? 'Sistem katalogdan bir egzersiz seçecek.' : 'Egzersiz açıklanmadan önce seçilebilir.'}</p>}
    </section>
    {item.organizationKind && <AdminLiveWritingResultTheme item={item} reload={reload}/>}
    <details className="adm-live-card"><summary>Etkinlik ayarlarını gör</summary>
      {item.shortDescription && <p>{item.shortDescription}</p>}
      {item.description && <p className="adm-live-description">{item.description}</p>}
      {item.betaProgress && <p className="adm-live-meta">{meetupBetaSummary(item.betaProgress)}</p>}
      <dl className="adm-live-grid adm-live-grid--four">
        {Object.entries(item.settings).map(([key, value]) => <div key={key}>
          <dt>{catalog.numberSettings[key]?.label || catalog.booleanSettings[key]}</dt>
          <dd>{typeof value === 'boolean' ? (value ? 'Açık' : 'Kapalı') : value}</dd>
        </div>)}
      </dl>
      <ScoringFields scoring={item.scoring} />
      <p className="adm-live-meta">{item.automaticFlow ? 'Kişisel sonuçlar değerlendirme bittiğinde açılır.' : 'Değerlendirmeler anonim yapılır. Sonuçlar yönetici onayıyla yayımlanır.'}</p>
    </details>
    </>}
    {visibleSection === 'results' && <>
      {item.organizationKind && <AdminLiveWritingResultPolicy item={item} reload={reload}/>}
      {hasResults && <AdminLiveWritingEvaluation item={item} reload={reload} statusLabels={catalog.eventStatusLabels} />}
    </>}
    {visibleSection === 'records' && <>
    {item.reviewEnabled && <>
      <AdminLiveWritingArchive key={item._id} id={item._id} />
      <AdminLiveWritingModerators key={`staff-${item._id}`} id={item._id} />
      {!item.canDelete && <LiveWritingCases key={`cases-${item._id}`} id={item._id} admin changed={reload} />}
    </>}
    <details className="adm-live-card"><summary>İşlem geçmişi</summary>
      <ol className="adm-live-history">{[...item.history].reverse().map((entry, index) => <li key={index}>
        <div><strong>{evaluationActions[entry.action.replace(/^reviews_/, '')] || liveActionLabels[entry.action] || actionLabels[entry.action] || workflowLabels[entry.action] || catalog.eventStatusLabels[entry.to] || entry.action}</strong> · {eventDate(entry.at, item.timeZone)}</div>
        {entry.by && <p className="adm-live-meta">Yönetici kimliği {entry.by}</p>}
        {entry.reason && <p>{entry.reason}</p>}
        {entry.previousSchedule && <p>Önceki başlangıç · {eventDate(entry.previousSchedule.startsAt, entry.previousSchedule.timeZone)}</p>}
        {entry.previousExercise && <details><summary>Önceki egzersiz · {entry.previousExercise.title}</summary>
          <LiveWritingExercisePreview exercise={entry.previousExercise} catalog={catalog} />
        </details>}
      </li>)}</ol>
    </details>
    </>}
    {visibleSection === 'deletion' && <WorkshopRemoval item={item} removed={removed}/>}
  </div>;
}

export default function AdminLiveWritingEvents() {
  const [query] = useSearchParams();
  const requestedEvent = query.get('event');
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [bucket, setBucket] = useState('planned');
  const [showBeta, setShowBeta] = useState(false);
  const [organization, setOrganization] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState(null);
  const [listError, setListError] = useState(null);
  const [listAttempt, setListAttempt] = useState(0);
  const [view, setView] = useState('list');
  const [item, setItem] = useState(null);
  const [openError, setOpenError] = useState(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let active = true;
    adminGet(`${path}/catalog`).then(data => { if (active) setCatalog(data); })
      .catch(error => { if (active) setCatalogError(error); });
    return () => { active = false; };
  }, [catalogAttempt]);

  useEffect(() => {
    if (view !== 'list' || !catalog || catalog.adminAccessEnabled === false) return;
    let active = true;
    adminGet(`${path}?bucket=${bucket}&page=${page}${organization && `&organization=${organization}`}`).then(data => { if (active) setList(data); })
      .catch(error => { if (active) setListError(error); });
    return () => { active = false; };
  }, [view, bucket, page, organization, listAttempt, catalog]);

  function changeList(nextBucket, nextPage) {
    if (nextBucket === bucket && nextPage === page && view === 'list') return;
    setList(null);
    setListError(null);
    setOpenError(null);
    setBucket(nextBucket);
    setPage(nextPage);
    setView('list');
  }

  const open = useCallback(async (id, current = () => true) => {
    setOpening(true);
    setOpenError(null);
    try {
      const data = await adminGet(`${path}/${id}`);
      if (!current()) return;
      setItem(data.item);
      setView('detail');
    } catch (error) { if (current()) setOpenError(error); }
    finally { if (current()) setOpening(false); }
  }, []);

  useEffect(() => {
    if (!catalog || catalog.adminAccessEnabled === false || !/^[a-f\d]{24}$/i.test(requestedEvent ?? '')) return;
    let active = true;
    void open(requestedEvent, () => active);
    return () => { active = false; };
  }, [catalog, open, requestedEvent]);

  const itemId = item?._id;
  const reload = useCallback(() => itemId && open(itemId), [itemId, open]);

  async function display(saved) {
    setItem((await adminGet(`${path}/${saved._id}`)).item);
    setBucket(Object.keys(catalog.eventBuckets).find(key => catalog.eventBuckets[key].statuses.includes(saved.status)) || 'drafts');
    setPage(1);
    setView('detail');
  }

  if (catalogError) return <p className="adm-live-error" role="alert">{catalogError.message} <button className="adm-btn" onClick={() => { setCatalogError(null); setCatalogAttempt(current => current + 1); }}>Yeniden dene</button></p>;
  if (!catalog) return <div className="adm-loading" role="status">Yükleniyor…</div>;
  if (catalog.adminAccessEnabled === false) return <p role="status">Canlı Yazı Atölyesi yönetimi bu sunucuda kapalı.</p>;

  const editing = view === 'edit' || view === 'edit-dates';

  return <div className="adm-live">
    {catalog.memberAccessEnabled === false && <p role="status">Canlı Yazı Atölyesi bu ortamda üyelere kapalı. Yayımlanan etkinlikler Akış’ta görünmez.</p>}
    {view !== 'list' && <button className="adm-btn" disabled={opening} onClick={() => changeList(bucket, page)}>← Etkinlik listesi</button>}
    {openError && <p className="adm-live-error" role="alert">{openError.message}</p>}
    {view === 'list' && <>
      <header className="adm-live-heading">
        <h2>Etkinlikler</h2>
        <button className="adm-btn adm-btn--approve" disabled={opening} onClick={() => { setOpenError(null); setView('create'); }}><Plus size={16} aria-hidden="true" /> Etkinlik oluştur</button>
      </header>
      <div className="adm-live-list-filters">
        <label>Durum<select value={bucket} disabled={opening} onChange={event => changeList(event.target.value, 1)}>
          {Object.entries(catalog.eventBuckets).filter(([key]) => key !== 'closed' || !catalog.eventBuckets.cancelled)
            .map(([key, group]) => <option key={key} value={key}>{group.label}</option>)}
        </select></label>
        <label>Tür<select value={organization} disabled={opening} onChange={event => {
          setList(null); setListError(null); setPage(1); setOrganization(event.target.value);
        }}>
          <option value="">Tümü</option>{Object.entries(workshopOrganizations).map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
        </select></label>
      </div>
      {listError ? <p className="adm-live-error" role="alert">{listError.message} <button className="adm-btn" onClick={() => { setListError(null); setListAttempt(current => current + 1); }}>Yeniden dene</button></p> : !list ? <div className="adm-loading" role="status">Yükleniyor…</div>
        : <>
          <div className="adm-table-wrap adm-live-list">
            {list.items.length ? <table className="adm-table"><thead><tr><th>Etkinlik</th><th>Başlangıç</th><th>Durum</th></tr></thead>
              <tbody>{list.items.map(row => <tr key={row._id}>
                <td><button type="button" className="adm-live-event-link" disabled={opening} onClick={() => open(row._id)}>{row.organizationKind ? workshopTitle(row) : row.name}{row.beta && ' · Beta'}</button></td>
                <td>{eventDate(row.startsAt, row.timeZone)}</td>
                <td><span className="adm-live-state">{catalog.eventStatusLabels[row.status]}</span></td>
              </tr>)}</tbody>
            </table> : <p className="adm-empty">Bu bölümde etkinlik bulunmuyor.</p>}
          </div>
          {(page > 1 || list.pages > 1) && <div className="adm-btn-row">
            <button className="adm-btn" disabled={page <= 1 || opening} onClick={() => changeList(bucket, page - 1)}>Önceki</button>
            <span>{page} / {list.pages}</span>
            <button className="adm-btn" disabled={page >= list.pages || opening} onClick={() => changeList(bucket, page + 1)}>Sonraki</button>
          </div>}
        </>}
      <details className="adm-live-beta-settings" open={showBeta} onToggle={event => setShowBeta(event.currentTarget.open)}>
        <summary>Beta ayarları</summary>
        {showBeta && <AdminLiveWritingBeta />}
      </details>
    </>}
    {(editing || view === 'create' || view === 'follow-up') && <AdminLiveWritingEventForm catalog={catalog}
      datesOnly={view === 'edit-dates'} item={editing ? item : null} source={view === 'follow-up' ? item : null}
      close={() => view === 'create' ? changeList(bucket, page) : setView('detail')} reload={() => open(item._id)}
      save={async body => {
        const target = view === 'follow-up' ? `${path}/${item._id}/follow-ups` : path;
        const { item: saved } = editing ? await adminPut(`${path}/${item._id}`, body) : await adminPost(target, body);
        if (!editing && saved.automaticFlow && !saved.announcedAt) {
          await display((await adminPatch(`${path}/${saved._id}/status`, { action: 'announce', revision: saved.revision })).item);
        } else await display(saved);
      }} />}
    {view === 'detail' && <EventDetail key={item._id} item={item} catalog={catalog} edit={() => setView('edit')}
      editDates={() => setView('edit-dates')}
      followUp={() => setView('follow-up')} reload={reload} openSession={open}
      save={async body => display((await adminPatch(`${path}/${item._id}/status`, { ...body, revision: item.revision })).item)}
      manage={async (action, body) => display((await adminPost(`${path}/${item._id}/${action === 'prepare_invitations' ? 'invitations' : 'participation'}`, body)).item)}
      removed={() => changeList(bucket, 1)} />}
  </div>;
}
