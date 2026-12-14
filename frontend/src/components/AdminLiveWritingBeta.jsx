import { useEffect, useState } from 'react';
import { meetupBetaPending, meetupBetaSummary } from '../../../shared/liveWritingAdmin';
import { liveWritingPath } from '../../../shared/liveWritingEvents.js';
import { adminGet, adminPatch } from '../lib/api';

const path = `${liveWritingPath}/meetup-beta`;

export default function AdminLiveWritingBeta() {
  const [policy, setPolicy] = useState(null);
  const [reload, setReload] = useState(0);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    adminGet(path).then(data => { if (active) setPolicy(data); })
      .catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [reload]);
  const refresh = () => { setReload(value => value + 1); setError(''); };
  async function extend(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await adminPatch(path, { target: Number(form.target), reason: form.reason, revision: form.revision });
      setPolicy(current => ({ ...current, ...next }));
      setForm(null);
      refresh();
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <section className="adm-live-card">
    <header className="adm-live-heading">
      <h3>Birlikte Yazıyoruz beta hedefi</h3>
      <button className="adm-btn" type="button" disabled={busy} onClick={refresh}>Beta durumunu yenile</button>
    </header>
    {policy ? <>
      <p>{meetupBetaSummary(policy)}</p>
      {policy.remaining === 0 && policy.completed < policy.target && <p className="adm-live-meta">{meetupBetaPending}</p>}
      {!form && <div className="adm-btn-row"><button type="button" className="adm-btn" onClick={() =>
        setForm({ target: policy.target + 1, revision: policy.revision, reason: '' })}>Beta hedefini artır</button></div>}
      {!!policy.history?.length && <details><summary>Beta hedefi değişiklikleri</summary>
        <ul>{policy.history.map(entry => <li key={entry.target}>{entry.previousTarget} → {entry.target} · {entry.reason}</li>)}</ul>
      </details>}
    </> : !error && <p role="status">Beta durumu yükleniyor…</p>}
    {form && <form className="adm-live-confirm" onSubmit={extend}>
      <label>Yeni beta hedefi<input type="number" min={policy.target + 1} step="1" required disabled={busy}
        value={form.target} onChange={event => setForm({ ...form, target: event.target.value })}/></label>
      <label>Hedef artışı gerekçesi<textarea maxLength={500} rows={2} required disabled={busy}
        value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })}/></label>
      <div className="adm-btn-row">
        <button type="button" className="adm-btn" disabled={busy} onClick={() => { setForm(null); refresh(); }}>Vazgeç</button>
        <button className="adm-btn adm-btn--approve" disabled={busy || !form.reason.trim()}>Yeni beta hedefini kaydet</button>
      </div>
    </form>}
    {error && <p className="adm-live-error" role="alert">{error}</p>}
  </section>;
}
