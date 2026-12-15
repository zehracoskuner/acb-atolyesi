import { useEffect, useState } from 'react';
import {
  participationActions, participationAdminActions, participationLabels, participationStatLabels,
} from '../../../shared/liveWritingEvents.js';
import { adminGet } from '../lib/api';
import { liveEventDate as eventDate, liveParticipationBody, liveParticipationForm, liveParticipationSettings } from '../../../shared/liveWritingAdmin';
import { confirmWorkshopDates } from '../lib/workshopDateConfirmation';

const date = (value, zone) => value ? eventDate(value, zone) : '—';

export function ParticipationOverview({ item, catalog }) {
  const { stats, preview, timeZone } = item;
  if (!stats || !preview) return null;
  return <>
    <section className="adm-live-card">
      <h2>Katılım istatistikleri</h2>
      <dl className="adm-live-grid adm-live-grid--four adm-live-metrics">
        {Object.entries(participationStatLabels).filter(([key]) => stats[key] != null).map(([key, label]) =>
          <div key={key}><dt>{label}</dt><dd>{stats[key]}</dd></div>)}
        <div><dt>Tahmini grup sayısı</dt><dd>{stats.estimatedGroups.length}</dd></div>
      </dl>
      {!!stats.estimatedGroups.length && <p>Tahmini dağılım · {stats.estimatedGroups.join(' + ')}</p>}
      {stats.belowRecommendedMinimum && <p className="adm-live-warning">En az {stats.recommendedMinimum} katılımcı önerilir. Küçük bir etkinliği ayrıca onaylayabilirsiniz.</p>}
    </section>
    <section className="adm-live-card">
      <h2>Duyuru önizlemesi</h2>
      <article className="adm-live-preview">
        <p className="adm-live-meta">ACB Atölyesi · Sabitlenmiş etkinlik</p>
        <h3>{preview.name}</h3>
        <p>{preview.shortDescription}</p>
        {preview.description && <p className="adm-live-description">{preview.description}</p>}
        <p>{eventDate(preview.startsAt, timeZone)} · {timeZone}</p>
        <p>{catalog.eventTypes[preview.type]} · {preview.writingMinutes} dk yazma · {preview.reviewMinutes} dk değerlendirme · Yaklaşık {preview.estimatedMinutes} dk</p>
        {(preview.category || preview.level) && <p>{[catalog.categories[preview.category], catalog.levels[preview.level]].filter(Boolean).join(' · ')}</p>}
        <p>{preview.activeApplications} yazar katılmak istiyor · {preview.capacity} kişilik kontenjan · {preview.waitlisted} yedek</p>
        <p>{preview.approved ? 'Etkinlik kesinleşti' : 'Yönetici onayı bekleniyor'} · {preview.registration.open ? 'Başvuru açık' : 'Başvuru kapalı'}</p>
        <p>Son başvuru · {date(preview.registration.closesAt, timeZone)}</p>
        {preview.registration.priorityUntil && <p>Öncelikli davet süresi · {date(preview.registration.priorityUntil, timeZone)}</p>}
        <button type="button" className="adm-btn" disabled>{participationActions[preview.registration.full ? 'join_waitlist' : 'join']}</button>
      </article>
      {!item.automaticFlow && <><p>Kesin katılım doğrulaması · {date(preview.confirmation.opensAt, timeZone)} – {date(preview.confirmation.closesAt, timeZone)}</p>
        <p>Yedek teklifinin süresi · {preview.confirmation.offerMinutes ?? '—'} dk</p></>}
    </section>
  </>;
}

export function ParticipantList({ path, timeZone }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const params = new URLSearchParams({ page: String(page), search, status });
  const endpoint = `${path}/participants?${params}`;
  useEffect(() => {
    let active = true;
    adminGet(endpoint).then(data => { if (active) setResult({ endpoint, attempt, data }); })
      .catch(error => { if (active) setResult({ endpoint, attempt, error }); });
    return () => { active = false; };
  }, [endpoint, attempt]);
  const current = result?.endpoint === endpoint && result.attempt === attempt ? result : null;
  const list = current?.data;
  return <section className="adm-live-card">
    <h2>Katılımcılar ve yedek liste</h2>
    <form className="adm-live-grid adm-live-grid--four" onSubmit={event => { event.preventDefault(); setSearch(input.trim()); setPage(1); }}>
      <label>Kullanıcı adı veya kimliği<input value={input} maxLength={80} onChange={event => setInput(event.target.value)} /></label>
      <label>Katılım durumu<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
        <option value="">Tümü</option>
        {Object.entries(participationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <div className="adm-btn-row">
        <button type="submit" className="adm-btn">Ara</button>
        <button type="button" className="adm-btn" onClick={() => setAttempt(value => value + 1)}>Listeyi yenile</button>
      </div>
    </form>
    {current?.error && <p className="adm-live-error" role="alert">{current.error.message}</p>}
    {!current && <p role="status">Katılımcılar yükleniyor…</p>}
    {list && <>
      {list.items.length ? <div className="adm-table-wrap adm-live-list"><table className="adm-table adm-live-participants">
        <thead><tr><th>Kullanıcı</th><th>Başvuru</th><th>Durum</th><th>Onay ve yoklama</th><th>Son değişiklik</th></tr></thead>
        <tbody>{list.items.map(row => <tr key={row.userId}>
          <td><strong>{row.username ?? 'Hesap'}</strong><p className="adm-live-meta">{row.userId}</p></td>
          <td>{date(row.requestedAt, timeZone)}<p className="adm-live-meta">{row.joinCount > 1 ? 'Yeniden katıldı' : 'İlk başvuru'} · Sıra {row.queueOrder}</p></td>
          <td><span className="adm-live-state">{participationLabels[row.status]}</span>
            {row.offerExpiresAt && row.status === 'offered' && <p>Son kabul · {date(row.offerExpiresAt, timeZone)}</p>}</td>
          <td>{row.confirmedAt && <p>Onay · {date(row.confirmedAt, timeZone)}</p>}
            {row.attendance && <p>{row.attendance.kind === 'late' ? 'Geç giriş' : 'Zamanında giriş'} · {date(row.attendance.at, timeZone)}</p>}
            {row.attendanceStatus === 'no_show' && <p>Gelmedi</p>}
            {!row.confirmedAt && !row.attendance && '—'}</td>
          <td>{date(row.statusChangedAt, timeZone)}</td>
        </tr>)}</tbody>
      </table></div> : <p>Bu filtrede katılımcı bulunmuyor.</p>}
      <div className="adm-btn-row">
        <span>{list.total} kayıt</span>
        {list.pages > 1 && <>
          <button type="button" className="adm-btn" disabled={page === 1} onClick={() => setPage(page - 1)}>Önceki</button>
          <span>{page} / {list.pages}</span>
          <button type="button" className="adm-btn" disabled={page >= list.pages} onClick={() => setPage(page + 1)}>Sonraki</button>
        </>}
      </div>
    </>}
  </section>;
}

function AdminParticipationActionFields({ action, item, fields, setFields, maxCapacity }) {
  const set = key => event => setFields(current => ({ ...current, [key]: event.target.value }));
  const zone = item.timeZone;
  if (action === 'capacity') return <label>Yeni kontenjan<input type="number" required min={1} max={maxCapacity} value={fields.capacity} onChange={set('capacity')} /></label>;
  if (action === 'registration_deadline') return <label>Yeni son başvuru · {zone}
    <input type="datetime-local" required value={fields.registrationClosesAt} onChange={set('registrationClosesAt')} />
  </label>;
  if (action === 'confirmation') return <div className="adm-live-grid adm-live-grid--four">
    <label>Doğrulama başlangıcı · {zone}<input type="datetime-local" value={fields.opensAt} onChange={set('opensAt')} /></label>
    <label>Son onay · {zone}<input type="datetime-local" value={fields.closesAt} onChange={set('closesAt')} /></label>
    <label>Yer teklifi (dk)<input type="number" min={1} max={1440} required value={fields.offerMinutes} onChange={set('offerMinutes')} /></label>
    <label>Öncelikli davet (dk)<input type="number" min={1} max={1440} required value={fields.priorityMinutes} onChange={set('priorityMinutes')} /></label>
  </div>;
  return action === 'prepare_invitations' ? <p>Kaynak etkinliğin güncel yedeklerinden davet listesi hazırlanır. Davetliler öncelikli süre içinde kendileri başvurabilir.</p>
    : null;
}

export function ParticipationControls({ item, maxCapacity, followUp, submit, refresh }) {
  const [action, setAction] = useState('');
  const [fields, setFields] = useState(() => liveParticipationForm(item));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const controls = [
    ...(item.canManageParticipation ? liveParticipationSettings.filter(action => !item.automaticFlow || action !== 'confirmation') : []),
    ...(item.followUpFrom && item.status === 'draft' ? ['prepare_invitations'] : []),
  ];
  return <section className="adm-live-card">
    <h2>Katılım yönetimi</h2>
    <div className="adm-btn-row">
      {controls.map(value => <button key={value} type="button" className="adm-btn" disabled={busy} onClick={() => {
        setAction(value); setFields(liveParticipationForm(item)); setReason(''); setError(null);
      }}>{participationAdminActions[value]}</button>)}
      {item.announcedAt && <button type="button" className="adm-btn" disabled={busy} onClick={followUp}>Yedekler için yeni taslak</button>}
      <button type="button" className="adm-btn" disabled={busy} onClick={refresh}>Etkinlik verisini yenile</button>
    </div>
    {item.followUpFrom && <p>Hazırlanan öncelikli davet · {item.preparedInvitations}</p>}
    {action && <form className="adm-live-confirm" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      if (action === 'registration_deadline' && !confirmWorkshopDates(item, fields, {
        labels: { registrationClosesAt: 'Son başvuru' },
      })) return;
      if (action === 'confirmation' && !confirmWorkshopDates({ ...item.confirmation, timeZone: item.timeZone }, fields, {
        labels: { opensAt: 'Onay başlangıcı', closesAt: 'Son onay' },
      })) return;
      setBusy(true); setError(null);
      try {
        await submit(action, liveParticipationBody(action, item.revision, reason, fields));
        setAction('');
      } catch (error) { setError(error); }
      finally { setBusy(false); }
    }}>
      <h3>{participationAdminActions[action]}</h3>
      <fieldset className="adm-live-form-body" disabled={busy}>
        <AdminParticipationActionFields action={action} item={item} fields={fields} setFields={setFields} maxCapacity={maxCapacity} />
        {(!item.automaticFlow || action === 'prepare_invitations') && <label>İşlem gerekçesi<textarea value={reason} maxLength={500}
          required rows={2} onChange={event => setReason(event.target.value)} /></label>}
      </fieldset>
      <div className="adm-btn-row">
        <button type="button" className="adm-btn" disabled={busy} onClick={() => setAction('')}>Vazgeç</button>
        <button type="submit" className="adm-btn adm-btn--approve" disabled={busy || ((!item.automaticFlow || action === 'prepare_invitations') && !reason.trim())}>İşlemi onayla</button>
      </div>
    </form>}
    {error && <p className="adm-live-error" role="alert">{error.message}</p>}
  </section>;
}
