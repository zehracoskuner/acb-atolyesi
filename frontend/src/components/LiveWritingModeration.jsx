import { useState } from 'react';
import { adminGet, adminPatch, adminPost, apiGet, apiPatch, apiPost } from '../lib/api';
import { liveWritingPath } from '../../../shared/liveWritingEvents.js';
import { archiveQuery, archiveRowKey, caseActions } from '../../../shared/liveWritingArchiveAdmin.ts';
import { ArchiveRecord } from './AdminLiveWritingArchive';
import '../styles/AdminLiveWritingEvents.css';

const moderatorPath = `/moderator${liveWritingPath}`;
const permissionLabels = { pause: 'Duraklatabilir', resume: 'Devam ettirebilir', extend: 'Ortak süreyi uzatabilir' };
const Action = ({ children, ...props }) => <button type="button" className="adm-btn" {...props}>{children}</button>;

export function AdminLiveWritingModerators({ id }) {
  const path = `${liveWritingPath}/${id}/moderators`;
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(next = 1, query = '') {
    setBusy(true); setError('');
    try { setData(await adminGet(`${path}?${archiveQuery({ page: next, search: query })}`)); setPage(next); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  async function change(action) {
    setBusy(true); setError('');
    try {
      const { user, pause, resume, extend } = selected;
      await adminPatch(`${path}/${user}`, { action, pause: !!pause, resume: !!resume, extend: !!extend, reason });
      setSelected(null); setReason('');
      await load(page);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <section className="adm-live-card" aria-label="Etkinlik moderatörleri">
    <h2>Etkinlik moderatörleri</h2>
    {!data && <Action disabled={busy} onClick={() => load()}>Moderatörleri yönet</Action>}
    {error && <p role="alert" className="adm-live-error">{error}</p>}
    {data && <>
      <form className="adm-live-confirm" onSubmit={event => { event.preventDefault(); load(1, search); }}>
        <label>Moderatör kullanıcı adı<input value={search} maxLength={64} onChange={event => setSearch(event.target.value)} /></label>
        <button className="adm-btn" disabled={busy || !search.trim()}>Moderatör ara</button>
      </form>
      {data.candidates.map(row => <Action key={row.user} disabled={busy}
        onClick={() => { setSelected(data.items.find(item => item.user === row.user) ?? row); setReason(''); }}>{row.username} · seç</Action>)}
      {data.items.map(row => <ArchiveRecord key={row.user} record={{ username: row.username ?? row.user }}>
        <p className="adm-live-meta">{row.active ? 'Etkin atama' : 'Genel moderatör yetkisi yok'} · {
          Object.keys(permissionLabels).filter(key => row[key]).map(key => permissionLabels[key]).join(', ') || 'Standart yetkiler'}</p>
        <Action disabled={busy} onClick={() => { setSelected(row); setReason(''); }}>Yetkileri düzenle</Action>
      </ArchiveRecord>)}
      {selected && <div className="adm-live-confirm">
        <h3>{selected.username ?? selected.user} · Moderatör yetkileri</h3>
        {Object.entries(permissionLabels).map(([key, label]) => <label className="adm-live-check" key={key}>
          <input type="checkbox" checked={!!selected[key]} onChange={event => setSelected({ ...selected, [key]: event.target.checked })} /> {label}</label>)}
        <label>İşlem gerekçesi<input maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <div className="adm-btn-row">
          <Action disabled={busy || !reason.trim()} onClick={() => change('assign')}>Atamayı ve yetkileri kaydet</Action>
          {data.items.some(row => row.user === selected.user) && <Action disabled={busy || !reason.trim()} onClick={() => change('revoke')}>Atamayı kaldır</Action>}
        </div>
      </div>}
      {page > 1 && <Action disabled={busy} onClick={() => load(page - 1)}>Önceki sayfa</Action>}
      {data.nextPage && <Action disabled={busy} onClick={() => load(data.nextPage)}>Sonraki sayfa</Action>}
    </>}
  </section>;
}

export function LiveWritingCases({ id, admin = false, changed }) {
  const path = admin ? `${liveWritingPath}/${id}/moderation-cases` : `${moderatorPath}/${id}`;
  const [view, setView] = useState('cases');
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [assignment, setAssignment] = useState();
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load(nextView = view, nextPage = 1, nextAssignment) {
    setBusy(true); setError('');
    try {
      const result = await (admin ? adminGet : apiGet)(`${path}?${archiveQuery({ page: nextPage, view: nextView, assignment: nextAssignment })}`);
      setData(result); setAssignment(nextAssignment); setView(nextView); setPage(nextPage);
    } catch (cause) { setData(null); setError(cause.message); }
    finally { setBusy(false); }
  }
  async function act(action, target) {
    setBusy(true); setError('');
    try {
      if (target) {
        await (admin ? adminPost : apiPost)(`${path}${admin ? '' : '/cases'}/${target}`, { action, reason });
        await load('cases', 1, target);
        if (action === 'accept') changed?.();
      } else {
        await apiPatch(`${path}/timeline`, { action, reason, revision: data.revision, ...(action === 'extend' && { minutes: Number(minutes) }) });
        await load(view, page, assignment);
      }
      setReason('');
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  const item = data?.item;
  const actions = item?.status === 'open' ? ['claim'] : item?.status === 'reviewing' && (item.claimedByMe || admin)
    ? item.textOnly ? ['note', ...(admin ? ['reject'] : [])]
      : ['note', ...(item.feedback && !item.hidden ? ['hide'] : []), ...(item.lateFeedback && !item.lateHidden ? ['hide_late'] : []), ...(item.recordedAt && !item.invalid ? ['propose'] : [])]
    : item?.status === 'proposed' && admin ? ['accept','reject'] : [];
  return <section className="adm-live-card" aria-label="Moderasyon vakaları">
    <h2>Moderasyon vakaları</h2>
    {!data && <Action disabled={busy} onClick={() => load('cases')}>Vakaları yükle</Action>}
    {error && <p role="alert" className="adm-live-error">{error}</p>}
    {data && <>
      <p className="adm-live-meta">{data.name} · {data.assigned} atama · {data.incomplete} eksik</p>
      {!admin && <p>{data.stats.map(row => `${row._id} ${row.count}`).join(' · ')}</p>}
      <div className="adm-btn-row">
        <Action disabled={busy} onClick={() => load('cases')}>Vaka listesi</Action>
        <Action disabled={busy} onClick={() => load('assignments')}>Anonim atamalar</Action>
        <Action disabled={busy} onClick={() => load('suspicious')}>İnceleme işaretleri</Action>
        {!admin && <Action disabled={busy} onClick={() => load('participants')}>Anonim teslim durumları</Action>}
      </div>
      <label>İşlem gerekçesi<textarea value={reason} maxLength={500} rows={2} onChange={event => setReason(event.target.value)} /></label>
      {!admin && <div className="adm-btn-row">
        {data.actions.includes('extend') && <label>Uzatma (dakika)<input inputMode="numeric" value={minutes} onChange={event => setMinutes(event.target.value)} /></label>}
        {[...data.actions, 'technical'].map(action => <Action key={action} disabled={busy || !reason.trim()} onClick={() => act(action)}>{caseActions[action]}</Action>)}
      </div>}
      {item && <ArchiveRecord record={item}>
        <h3>Vaka ayrıntısı</h3>
        {item.feedback && <p className="adm-live-description">{item.feedback}</p>}
        {item.text && <p className="adm-live-description" style={{ whiteSpace:'pre-wrap' }}>{item.text}</p>}
        {item.lateFeedback && <p className="adm-live-description">Geç · {item.lateFeedback}</p>}
        {item.reports?.map((report, index) => <ArchiveRecord key={archiveRowKey(report, index)} record={report} />)}
        {item.history?.map((entry, index) => <ArchiveRecord key={archiveRowKey(entry, index)} record={entry} />)}
        <div className="adm-btn-row">{[...actions, ...(admin && item.hidden ? ['restore'] : []), ...(admin && item.lateHidden ? ['restore_late'] : [])].map(action => <Action key={action} disabled={busy || !reason.trim()}
          onClick={() => act(action, item.assignment)}>{action === 'reject' && item.textOnly ? 'Metin bildirimini kapat' : caseActions[action]}</Action>)}</div>
      </ArchiveRecord>}
      {data.items?.length === 0 && <p>Bu kapsamda kayıt bulunamadı.</p>}
      {data.items?.map((row, index) => <ArchiveRecord key={archiveRowKey(row, index)} record={row}>
        {view === 'cases' && <Action disabled={busy} onClick={() => load('cases', 1, row.assignment)}>Vakayı aç</Action>}
        {['assignments','suspicious'].includes(view) && <Action disabled={busy || !reason.trim()} onClick={() => act('open', row.assignment)}>{caseActions.open}</Action>}
      </ArchiveRecord>)}
      {page > 1 && <Action disabled={busy} onClick={() => load(view, page - 1)}>Önceki sayfa</Action>}
      {data.nextPage && <Action disabled={busy} onClick={() => load(view, data.nextPage)}>Sonraki sayfa</Action>}
    </>}
  </section>;
}

export function ModeratorLiveWriting() {
  const [events, setEvents] = useState(null);
  const [page, setPage] = useState(1);
  const [id, setId] = useState(null);
  const [error, setError] = useState('');
  async function load(next) {
    setError('');
    try { setEvents(await apiGet(`${moderatorPath}?page=${next}`)); setPage(next); }
    catch (cause) { setEvents(null); setError(cause.message); }
  }
  return <section className="adm-live-card">
    <Action onClick={() => load(1)}>Atandığım etkinlikleri getir</Action>
    {error && <p role="alert" className="adm-live-error">{error}</p>}
    {events?.items.map(row => <Action key={row._id} onClick={() => setId(row._id)}>{row.name}</Action>)}
    {events?.items.length === 0 && <p>Atandığınız etkinlik bulunmuyor.</p>}
    {page > 1 && <Action onClick={() => load(page - 1)}>Önceki sayfa</Action>}
    {events?.nextPage && <Action onClick={() => load(events.nextPage)}>Sonraki sayfa</Action>}
    {id && <LiveWritingCases key={id} id={id} />}
  </section>;
}
