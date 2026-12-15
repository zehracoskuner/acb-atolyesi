import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { liveEventDate as eventDate, liveScheduleFields as scheduleFields, localEventTime, meetupBetaPending, meetupBetaSummary } from '../../../shared/liveWritingAdmin';
import { liveWritingPath as path, participationAdminActions } from '../../../shared/liveWritingEvents.js';
import { adminDelete, adminGet, adminPatch, adminPost, adminPut } from '../lib/api';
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
  const [feed, setFeed] = useState(!!item.technicalDraft?.feed);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function send(action) {
    setBusy(true); setNotice('');
    try {
      await adminPatch(`${path}/${item._id}/incident`, { action, revision:item.revision, reason, message, feed });
      setNotice(action === 'end' ? 'Oturum sonlandırıldı. Mevcut sunucu kopyaları kaydedildi.' : action === 'publish' ? 'Açıklama yayımlandı.' : 'Taslak kaydedildi.');
      setPreview(false); await reload();
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }
  return <details className="adm-live-card"><summary>Teknik aksaklık yönetimi</summary>
    {item.technicalEnd && <p>{item.technicalEnd.reason}</p>}
    <label>Açıklama ve özür mesajı<textarea rows={4} maxLength={1800} value={message} disabled={busy}
      onChange={event => { setMessage(event.target.value); setPreview(false); }}/></label>
    <label><input type="checkbox" checked={feed} disabled={busy} onChange={event => { setFeed(event.target.checked); setPreview(false); }}/> Akış’ta da yayımla</label>
    <div className="adm-btn-row">
      <button type="button" disabled={busy || !message.trim()} onClick={() => void send('save')}>Taslağı kaydet</button>
      <button type="button" disabled={busy || !message.trim()} onClick={() => setPreview(true)}>Önizle</button>
    </div>
    {preview && <section aria-label="Açıklama önizlemesi"><p style={{ whiteSpace:'pre-wrap' }}>{message}</p>
      <p>Etkinlik odası ve katılımcı kutusu{feed && ' · Akış'}</p>
      <button type="button" disabled={busy} onClick={() => void send('publish')}>Açıklamayı yayımla</button>
    </section>}
    {workshopCanEndForTechnical(item.status) && <><label>Sonlandırma gerekçesi<textarea rows={2} maxLength={500} value={reason}
      disabled={busy} onChange={event => setReason(event.target.value)}/></label>
      <button type="button" disabled={busy || !reason.trim()} onClick={() => void send('end')}>Teknik nedenle sonlandır ve metinleri kurtar</button>
    </>}
    {notice && <p role="status">{notice}</p>}
  </details>;
}

const actionLabels = { ...participationAdminActions, created: 'Taslak oluşturuldu', edited: 'Etkinlik düzenlendi', result_theme: 'Sonuç teması güncellendi' };

function EventDetail({ item, catalog, edit, editDates, save, remove, reload, followUp, manage, openSession }) {
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState('');
  const [allowSmall, setAllowSmall] = useState(false);
  const [publicReason, setPublicReason] = useState('');
  const [schedule, setSchedule] = useState(() => ({ timeZone: item.timeZone,
    ...Object.fromEntries(Object.keys(scheduleFields).map(key => [key, localEventTime(item[key], item.timeZone)])),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const sending = useRef(false);
  const needsReason = action && !['delete', 'postpone'].includes(action);
  const editingDates = action === 'postpone';
  const draft = item.status === 'draft';

  async function confirm(event) {
    event.preventDefault();
    if (sending.current) return;
    if (editingDates) {
      if (schedule.startsAt === localEventTime(item.startsAt, item.timeZone) && schedule.timeZone === item.timeZone) {
        setError({ message: 'Etkinlik için farklı bir başlangıç tarihi veya saati seç.' });
        return;
      }
      if (!confirmWorkshopDates(item, schedule, {
        effect: 'Etkinlik ertelenecek. Yeni tarih için etkinliğin yeniden kesinleştirilmesi ve katılım onaylarının yenilenmesi gerekecek.',
      })) return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      if (action === 'delete') await remove();
      else await save({ action, reason, ...(editingDates && { ...schedule, publicReason }), ...(action === 'approve' && { allowSmall }) });
    } catch (error) { setError(error); }
    finally { sending.current = false; setBusy(false); }
  }

  return <div className="adm-live-detail">
    <section className="adm-live-card">
      <header className="adm-live-heading">
        <div><p className="adm-live-meta">{item.organizationKind && `${workshopOrganizations[item.organizationKind].label} · `}{catalog.eventTypes[item.type]}</p>
          <h2>{item.organizationKind ? workshopTitle(item) : item.name}{item.beta && ' · Beta'}</h2></div>
        <span className="adm-live-state">{catalog.eventStatusLabels[item.status]}</span>
      </header>
      <p>{item.shortDescription}</p>
      {item.betaProgress && <p className="adm-live-meta">{meetupBetaSummary(item.betaProgress)}</p>}
      {!item.announcedAt && item.betaProgress?.remaining === 0 && item.betaProgress.completed < item.betaProgress.target &&
        <p className="adm-live-meta">{meetupBetaPending}</p>}
      {item.description && <p className="adm-live-description">{item.description}</p>}
      <dl className="adm-live-grid adm-live-grid--four">
        {Object.entries(scheduleFields).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{eventDate(item[key], item.timeZone)}</dd></div>)}
        <div><dt>Saat dilimi</dt><dd>{item.timeZone}</dd></div>
      </dl>
      <div className="adm-btn-row">
        {draft && item.canEdit && <button className="adm-btn" disabled={busy} onClick={editDates}>Tarihleri düzenle</button>}
        {item.canEdit && <button className="adm-btn" disabled={busy} onClick={edit}>Etkinliği düzenle</button>}
        {item.actions.filter(next => Object.hasOwn(actionLabels, next) &&
          (next !== 'cancel' || !liveWritingStages.includes(item.status))).map(next => <button key={next} className={`adm-btn ${next === 'approve' ? 'adm-btn--approve' : ''}`}
          disabled={busy} onClick={() => { setAction(next); setReason(''); setPublicReason(''); setAllowSmall(false); setError(null); }}>
          {next === 'postpone' && !draft ? 'Tarihleri düzenle' : actionLabels[next]}
        </button>)}
        {item.canDelete && <button className="adm-btn adm-btn--reject" disabled={busy} onClick={() => { setAction('delete'); setError(null); }}>Taslağı sil</button>}
      </div>
      {action && <form className="adm-live-confirm" onSubmit={confirm}>
        {action === 'delete' && <p>Bu taslak listeden kaldırılacak ve geri alınamayacak.</p>}
        {action === 'approve' && <>
          <p>Etkinlik planlanan etkinlikler listesine alınacak.</p>
          {item.stats?.belowRecommendedMinimum && <label className="adm-live-check"><input type="checkbox" checked={allowSmall} disabled={busy} onChange={event => setAllowSmall(event.target.checked)} /> Önerilen katılım sayısının altında da onayla</label>}
        </>}
        {editingDates && <>
          <h3>Tarihleri düzenle</h3>
          <p className="adm-live-meta">Yeni başlangıç ve son başvuru saatleri gelecekte olmalı. Başvurular açıldıysa mevcut açılış saatini koruyabilirsin.</p>
          <div className="adm-live-grid adm-live-grid--four">
            {Object.entries(scheduleFields).map(([key, label]) => <label key={key}>{label}
              <input type="datetime-local" value={schedule[key]} disabled={busy} required onChange={event => setSchedule(current => ({ ...current, [key]: event.target.value }))} />
            </label>)}
            <label>Saat dilimi<input maxLength={80} value={schedule.timeZone} disabled={busy} required onChange={event => setSchedule(current => ({ ...current, timeZone: event.target.value }))} /></label>
            <label className="adm-live-wide">Katılımcılara açıklama (isteğe bağlı)<textarea maxLength={240} value={publicReason}
              disabled={busy} onChange={event => setPublicReason(event.target.value)}/></label>
          </div>
        </>}
        {action !== 'delete' && <label>İşlem gerekçesi{editingDates && ' (isteğe bağlı)'}<textarea value={reason} rows={2} required={needsReason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} /></label>}
        {error && <p className="adm-live-error" role="alert">{error.message} {error.status === 409 && <button type="button" className="adm-btn" onClick={reload}>Güncel ayrıntıları aç</button>}</p>}
        <div className="adm-btn-row">
          <button type="button" className="adm-btn" onClick={() => setAction(null)} disabled={busy}>Vazgeç</button>
          <button type="submit" className={`adm-btn ${action === 'delete' || action === 'cancel' ? 'adm-btn--reject' : 'adm-btn--approve'}`}
            disabled={busy || (needsReason && !reason.trim()) || (action === 'approve' && item.stats?.belowRecommendedMinimum && !allowSmall)}>
            {busy ? 'İşleniyor…' : editingDates ? 'Tarihleri kaydet' : action === 'delete' ? 'Silmeyi onayla' : `${actionLabels[action]} işlemini onayla`}
          </button>
        </div>
      </form>}
    </section>
      <AdminLiveWritingMonitor id={item._id} statusLabels={catalog.eventStatusLabels} changed={reload}
        onPoolReady={evaluationStages.includes(item.status) ? undefined : reload} />
    <ParticipationOverview item={item} catalog={catalog} />
    <ParticipationControls item={item} maxCapacity={catalog.initialTotalCapacity} followUp={followUp} refresh={reload} submit={manage} />
    <ParticipantList path={`${path}/${item._id}`} timeZone={item.timeZone} />
    {item.organizationKind && (item.parentEvent ?
      <button className="adm-btn" onClick={() => openSession(item.parentEvent)}>Ana etkinliği aç</button> :
      <AdminLiveWritingSessions item={item} openSession={openSession} statusLabels={catalog.eventStatusLabels}/>)}
    <section className="adm-live-card"><h2>Sabitlenmiş egzersiz</h2>
      {item.exercise ? <><LiveWritingExercisePreview exercise={item.exercise} catalog={catalog} />
        <p className="adm-live-meta">Kaydedildi · {eventDate(item.exercise.capturedAt, item.timeZone)}</p></> :
        <p>Egzersiz açıklanmadan önce seçilebilir.</p>}
      {item.exerciseRevealedAt && <p>Açıklandı · {eventDate(item.exerciseRevealedAt, item.timeZone)}</p>}
    </section>
    {item.organizationKind && <AdminLiveWritingResultPolicy item={item} reload={reload}/>}
    {item.organizationKind && <AdminLiveWritingResultTheme key={item._id} item={item} reload={reload}/>}
    <section className="adm-live-card"><h2>Etkinlik ayarları</h2>
      <dl className="adm-live-grid adm-live-grid--four">
        {Object.entries(item.settings).map(([key, value]) => <div key={key}>
          <dt>{catalog.numberSettings[key]?.label || catalog.booleanSettings[key]}</dt>
          <dd>{typeof value === 'boolean' ? (value ? 'Açık' : 'Kapalı') : value}</dd>
        </div>)}
      </dl>
      <ScoringFields scoring={item.scoring} />
      <p className="adm-live-meta">Değerlendirmeler anonim yapılır. Sonuçlar yönetici onayıyla yayımlanır.</p>
    </section>
    {evaluationStages.includes(item.status) && <AdminLiveWritingEvaluation item={item} reload={reload} statusLabels={catalog.eventStatusLabels} />}
    {item.organizationKind && item.announcedAt && item.reviewEnabled && <WorkshopIncident key={item._id} item={item} reload={reload}/>}
    {item.reviewEnabled && <>
      <AdminLiveWritingArchive key={item._id} id={item._id} />
      <AdminLiveWritingModerators key={`staff-${item._id}`} id={item._id} />
      {!item.canDelete && <LiveWritingCases key={`cases-${item._id}`} id={item._id} admin changed={reload} />}
    </>}
    <section className="adm-live-card"><h2>Yönetici işlem geçmişi</h2>
      <ol className="adm-live-history">{[...item.history].reverse().map((entry, index) => <li key={index}>
        <div><strong>{evaluationActions[entry.action.replace(/^reviews_/, '')] || liveActionLabels[entry.action] || actionLabels[entry.action] || workflowLabels[entry.action] || catalog.eventStatusLabels[entry.to] || entry.action}</strong> · {eventDate(entry.at, item.timeZone)}</div>
        {entry.by && <p className="adm-live-meta">Yönetici kimliği {entry.by}</p>}
        {entry.reason && <p>{entry.reason}</p>}
        {entry.previousSchedule && <p>Önceki başlangıç · {eventDate(entry.previousSchedule.startsAt, entry.previousSchedule.timeZone)}</p>}
        {entry.previousExercise && <details><summary>Önceki egzersiz · {entry.previousExercise.title}</summary>
          <LiveWritingExercisePreview exercise={entry.previousExercise} catalog={catalog} />
        </details>}
      </li>)}</ol>
    </section>
  </div>;
}

export default function AdminLiveWritingEvents() {
  const [query] = useSearchParams();
  const requestedEvent = query.get('event');
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [bucket, setBucket] = useState('drafts');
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
    if (view !== 'list') return;
    let active = true;
    adminGet(`${path}?bucket=${bucket}&page=${page}${organization && `&organization=${organization}`}`).then(data => { if (active) setList(data); })
      .catch(error => { if (active) setListError(error); });
    return () => { active = false; };
  }, [view, bucket, page, organization, listAttempt]);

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
    if (!/^[a-f\d]{24}$/i.test(requestedEvent ?? '')) return;
    let active = true;
    void open(requestedEvent, () => active);
    return () => { active = false; };
  }, [open, requestedEvent]);

  async function display(saved) {
    setItem((await adminGet(`${path}/${saved._id}`)).item);
    setBucket(Object.keys(catalog.eventBuckets).find(key => catalog.eventBuckets[key].statuses.includes(saved.status)) || 'drafts');
    setPage(1);
    setView('detail');
  }

  if (catalogError) return <p className="adm-live-error" role="alert">{catalogError.message} <button className="adm-btn" onClick={() => { setCatalogError(null); setCatalogAttempt(current => current + 1); }}>Yeniden dene</button></p>;
  if (!catalog) return <div className="adm-loading" role="status">Yükleniyor…</div>;

  const editing = view === 'edit' || view === 'edit-dates';

  return <div className="adm-live">
    {catalog.memberAccessEnabled === false && <p role="status">Canlı Yazı Atölyesi bu ortamda üyelere kapalı. Yayımlanan etkinlikler Akış’ta görünmez.</p>}
    {view !== 'list' && <button className="adm-btn" disabled={opening} onClick={() => changeList(bucket, page)}>← Etkinlik listesi</button>}
    {openError && <p className="adm-live-error" role="alert">{openError.message}</p>}
    {view === 'list' && <>
      <header className="adm-live-heading">
        <h2>{catalog.eventBuckets[bucket].label}</h2>
        <button className="adm-btn adm-btn--approve" disabled={opening} onClick={() => { setOpenError(null); setView('create'); }}><Plus size={16} aria-hidden="true" /> Etkinlik oluştur</button>
      </header>
      <AdminLiveWritingBeta />
      <nav className="adm-live-tabs" aria-label="Etkinlik durumuna göre listeler">
        {Object.entries(catalog.eventBuckets).map(([key, group]) => <button className="adm-btn" key={key} aria-pressed={bucket === key}
          disabled={opening} onClick={() => changeList(key, 1)}>{group.label}</button>)}
      </nav>
      <label>Organizasyon türü <select value={organization} onChange={event => {
        setList(null); setListError(null); setPage(1); setOrganization(event.target.value);
      }}>
        <option value="">Tümü</option>{Object.entries(workshopOrganizations).map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
      </select></label>
      {listError ? <p className="adm-live-error" role="alert">{listError.message} <button className="adm-btn" onClick={() => { setListError(null); setListAttempt(current => current + 1); }}>Yeniden dene</button></p> : !list ? <div className="adm-loading" role="status">Yükleniyor…</div>
        : <>
          <div className="adm-table-wrap adm-live-list">
            {list.items.length ? <table className="adm-table"><thead><tr><th>Etkinlik</th><th>Başlangıç</th><th>Durum</th><th>İşlem</th></tr></thead>
              <tbody>{list.items.map(row => <tr key={row._id}>
                <td><strong className="adm-td-main">{row.organizationKind ? workshopTitle(row) : row.name}{row.beta && ' · Beta'}</strong><p>{row.shortDescription}</p></td>
                <td>{eventDate(row.startsAt, row.timeZone)}<p className="adm-live-meta">{row.timeZone}</p></td>
                <td><span className="adm-live-state">{catalog.eventStatusLabels[row.status]}</span></td>
                <td><button className="adm-btn" disabled={opening} onClick={() => open(row._id)} aria-label={`${row.name} ayrıntılarını aç`}>Ayrıntıları aç</button></td>
              </tr>)}</tbody>
            </table> : <p className="adm-empty">Bu bölümde etkinlik bulunmuyor.</p>}
          </div>
          {(page > 1 || list.pages > 1) && <div className="adm-btn-row">
            <button className="adm-btn" disabled={page <= 1 || opening} onClick={() => changeList(bucket, page - 1)}>Önceki</button>
            <span>{page} / {list.pages}</span>
            <button className="adm-btn" disabled={page >= list.pages || opening} onClick={() => changeList(bucket, page + 1)}>Sonraki</button>
          </div>}
        </>}
    </>}
    {(editing || view === 'create' || view === 'follow-up') && <AdminLiveWritingEventForm catalog={catalog}
      datesOnly={view === 'edit-dates'} item={editing ? item : null} source={view === 'follow-up' ? item : null}
      close={() => view === 'create' ? changeList(bucket, page) : setView('detail')} reload={() => open(item._id)}
      save={async body => {
        const target = view === 'follow-up' ? `${path}/${item._id}/follow-ups` : path;
        await display((editing ? await adminPut(`${path}/${item._id}`, body) : await adminPost(target, body)).item);
      }} />}
    {view === 'detail' && <EventDetail key={`${item._id}-${item.revision}`} item={item} catalog={catalog} edit={() => setView('edit')}
      editDates={() => setView('edit-dates')}
      followUp={() => setView('follow-up')} reload={() => open(item._id)} openSession={open}
      save={async body => display((await adminPatch(`${path}/${item._id}/status`, { ...body, revision: item.revision })).item)}
      manage={async (action, body) => display((await adminPost(`${path}/${item._id}/${action === 'prepare_invitations' ? 'invitations' : 'participation'}`, body)).item)}
      remove={async () => { await adminDelete(`${path}/${item._id}?revision=${item.revision}`); changeList('drafts', 1); }} />}
  </div>;
}
