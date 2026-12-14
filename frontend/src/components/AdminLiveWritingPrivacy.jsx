import { useState } from 'react';
import { liveWritingShowcaseLabels, liveWritingVisibilityLabels } from '../../../shared/liveWritingPrivacy.js';
import { adminGet } from '../lib/api';

export default function AdminLiveWritingPrivacy({ item }) {
  const [records, setRecords] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const path = `/live-writing-events/${item._id}`;
  const criteria = new Map(item.scoring?.criteria.map(({ id, label }) => [id, label]));

  async function run(task) {
    setBusy(true);
    setError(null);
    try { await task(); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  const load = page => run(async () => setRecords(await adminGet(`${path}/privacy-records?page=${page}`)));

  return <section className="adm-live-card">
    <h2>Metin ve değerlendirme kayıtları</h2>
    <div className="adm-btn-row">
      <button type="button" className="adm-btn" disabled={busy} onClick={() => records ? setRecords(null) : load(1)}>{records ? 'Kayıtları kapat' : 'Kayıtları incele'}</button>
    </div>
    {error && <p role="alert" className="adm-live-error">{error}</p>}
    {records?.items.length === 0 && <p>Katılım kaydı bulunmuyor.</p>}
    {records?.items.map(row => <article key={row.owner.id} className="adm-live-card">
      <h3>{row.owner.username ?? row.owner.id}</h3>
      <p>Hesap kimliği {row.owner.id}</p>
      <p>Sonuçlarda metin · {liveWritingVisibilityLabels[row.visibility.text]}<br />
        Geri bildirim · {liveWritingVisibilityLabels[row.visibility.feedback]}<br />
        Etkinlik seçkisi · {liveWritingShowcaseLabels[row.showcase]}</p>
      {row.submission && <details><summary>{row.submission.group && `Grup ${row.submission.group} · `}{row.submission.code}</summary>
        <p className="adm-live-description">{row.submission.text}</p></details>}
      {row.reviews.map(review => <details key={review.reviewer.id}>
        <summary>Değerlendiren · {review.reviewer.username ?? review.reviewer.id}</summary>
        <p>Hesap kimliği {review.reviewer.id}</p>
        <p>Geri bildirim görünürlüğü · {liveWritingVisibilityLabels[review.visibility]}</p>
        {review.scores.map(score => <p key={score.criterion}>{criteria.get(score.criterion) ?? score.criterion} · {score.score}</p>)}
        {review.feedback && <p className="adm-live-description">{review.feedback}</p>}
      </details>)}
    </article>)}
    {records && <div className="adm-btn-row">
      <button type="button" className="adm-btn" disabled={busy || records.page === 1} onClick={() => load(records.page - 1)}>Önceki</button>
      <button type="button" className="adm-btn" disabled={busy || !records.nextPage} onClick={() => load(records.nextPage)}>Sonraki</button>
    </div>}
  </section>;
}
