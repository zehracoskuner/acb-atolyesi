import { useEffect, useState } from 'react';
import { liveEventDate, workshopNoticeAudiences } from '../../../shared/liveWritingAdmin';
import { liveWritingPath, participationLabels } from '../../../shared/liveWritingEvents.js';
import { adminGet, adminPost } from '../lib/api';

export default function AdminLiveWritingSessions({ item, openSession, statusLabels }) {
  const path = `${liveWritingPath}/${item._id}`;
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(null);
  const [audience, setAudience] = useState('applicants');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let active = true;
    adminGet(`${path}/sessions?page=${page}`).then(result => { if (active) setData(result); })
      .catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [path, page, revision]);
  function begin(next, suggestion = '') {
    setMode(next); setTarget(suggestion); setReason(''); setAudience('applicants');
    setMessage(''); setError(''); setRequestId(crypto.randomUUID());
  }
  async function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (mode === 'create') {
        const payload = Object.fromEntries(['writingMinutes','reviewMinutes','totalCapacity'].map(key => [key, Number(values.get(key))]));
        const { id } = await adminPost(`${path}/sessions`, { ...payload, requestId, startsAt: values.get('startsAt') });
        await openSession(id);
      } else if (mode === 'notice') {
        const { count } = await adminPost(`${path}/session-notices`, { requestId, audience, ...(audience !== 'applicants' && { sessionId: target }) });
        setMessage(`${count} uygulama içi bildirim kaydedildi.`);
      } else {
        await adminPost(`${path}/sessions/transfer`, { user: mode.user, from: mode.session, target, reason });
        setMessage(item.automaticFlow ? 'Katılımcının oturumu değişti.' : 'Katılımcı aktarıldı ve yeniden onay bekliyor.');
      }
      setMode(null);
      setRevision(value => value + 1);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  const selection = data?.slots.filter(slot => typeof mode !== 'object' || (slot.assignable && slot.free > 0 && slot.id !== mode?.session)) ?? [];
  return <section className="adm-live-card">
    <h2>Oturumlar ve kapasite</h2>
    {data && <>
      <p>{data.slots.length} oturum · {data.activeApplications} aktif başvuru · {data.unassigned} atama bekleyen · Tahmini eşzamanlı kapasite {data.estimatedPeak}</p>
      <p className="adm-live-meta">İlk pilot hedefi 15 katılımcı. Gösterilen yoğunluk planlama tahminidir.</p>
      {data.overlaps.map(row => <p key={`${row.left}-${row.right}`} className="adm-live-warning">Oturum {row.left} ve {row.right} arasında {row.minutes} dakika çakışma.</p>)}
      <div className="adm-table-wrap adm-live-list"><table className="adm-table adm-live-participants"><thead><tr><th>Oturum</th><th>Başlangıç ve bitiş</th><th>Kapasite</th><th>Kesin</th><th>Onay bekliyor</th><th>Yedek</th><th>Boş</th></tr></thead>
        <tbody>{data.slots.map(slot => <tr key={slot.id}>
          <td>{slot.id === item._id ? `Oturum ${slot.number}` :
            <button className="adm-btn" type="button" onClick={() => openSession(slot.id)}>Oturum {slot.number}</button>}</td>
          <td>{liveEventDate(slot.startsAt, slot.timeZone)} – {liveEventDate(slot.endsAt, slot.timeZone)} · {statusLabels[slot.status]}</td>
          <td>{slot.capacity}</td><td>{slot.confirmed}</td><td>{slot.pendingConfirmation}</td><td>{slot.waitlisted}</td><td>{slot.free}</td>
        </tr>)}</tbody></table></div>
      <div className="adm-btn-row">
        {!['cancelled','completed'].includes(item.status) && <button className="adm-btn" type="button" onClick={() => begin('create')}>Oturum ekle</button>}
        {item.announcedAt && <button className="adm-btn" type="button" onClick={() => begin('notice')}>Oturum bildirimi</button>}
      </div>
      {data.people.map(person => <div className="adm-btn-row" key={person.user}>
        <span>#{person.order} · {person.username} · Oturum {data.slots.find(slot => slot.id === person.session)?.number} · {participationLabels[person.status]}</span>
        {person.requestedSession && <span>Talep: Oturum {data.slots.find(slot => slot.id === person.requestedSession)?.number}</span>}
        {person.movable && data.slots.some(slot => slot.id !== person.session && slot.assignable && slot.free > 0) &&
          <button className="adm-btn" type="button" onClick={() => begin(person, person.suggestion || '')}>
            {person.suggestion ? 'Önerilen oturuma aktar' : 'Oturumu değiştir'}
          </button>}
      </div>)}
      {(page > 1 || data.nextPage) && <div className="adm-btn-row">
        <button className="adm-btn" disabled={page <= 1} onClick={() => setPage(page-1)}>Önceki</button>
        <button className="adm-btn" disabled={!data.nextPage} onClick={() => setPage(data.nextPage)}>Sonraki</button>
      </div>}
    </>}
    {mode && <form className="adm-live-confirm" onSubmit={submit}>
      {mode === 'create' ? <>
        <label>Oturum başlangıcı ({item.timeZone})<input name="startsAt" type="datetime-local" required/></label>
        <div className="adm-live-grid">{Object.entries({ writingMinutes:'Yazma süresi',reviewMinutes:'Değerlendirme süresi',totalCapacity:'Kontenjan' })
          .map(([key,label]) => <label key={key}>{label}<input required name={key} type="number" min="1" defaultValue={item.settings[key]}/></label>)}</div>
        <p>Oturumu kaydettikten sonra egzersizi, açıklama zamanını ve oturum takvimini düzenleyebilirsiniz.</p>
      </> : <>
        {mode === 'notice' && <label>Bildirim alıcıları<select value={audience} onChange={event => setAudience(event.target.value)}>
          {Object.entries(workshopNoticeAudiences).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>}
        {(mode !== 'notice' || audience !== 'applicants') && <label>Hedef oturum<select required value={target} onChange={event => setTarget(event.target.value)}>
          <option value="">Oturum seç</option>{selection.map(slot => <option key={slot.id} value={slot.id}>Oturum {slot.number} · {liveEventDate(slot.startsAt,slot.timeZone)}</option>)}
        </select></label>}
        {typeof mode === 'object' && !item.automaticFlow && <label>Aktarım gerekçesi<textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)}/></label>}
      </>}
      <div className="adm-btn-row"><button type="button" className="adm-btn" disabled={busy} onClick={() => setMode(null)}>Vazgeç</button>
        <button className="adm-btn adm-btn--approve" disabled={busy}>{mode === 'notice' ? 'Uygulama içi bildirimi oluştur' : mode === 'create' ? 'Oturumu kaydet' : item.automaticFlow ? 'Oturumu değiştir' : 'Aktar ve yeniden onay iste'}</button>
      </div>
    </form>}
    {message && <p role="status">{message}</p>}
    {error && <p className="adm-live-error" role="alert">{error}</p>}
  </section>;
}
