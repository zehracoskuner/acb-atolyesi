import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiPost } from '../lib/api';
import { getSession, useSession } from '../lib/session';
import useWorkshopView from '../lib/useWorkshopView';
import { personalResultWebPath, resultDate, resultNumber } from '../../../shared/liveWritingPersonalResult.ts';
import { recoveryNoteApi, workshopWorkApi } from '../../../shared/liveWritingPublication.ts';
import { ResultLayout } from '../components/LiveWritingResult';
import { PublishedWorkshopText, WorkshopReadStatus } from './LiveWritingPublic';

export default function LiveWritingWork() {
  const { id } = useParams();
  const account = useSession().user?._id;
  return account && <Work key={`${account}:${id}`} account={account} id={id}/>;
}

function Work({ id, account }) {
  const view = useWorkshopView(workshopWorkApi(id), { privateView: true });
  const navigate = useNavigate();
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const work = view.data;
  async function openNote(key) {
    if (active.current) return;
    active.current = true; setBusy(true); setMessage('');
    try {
      const { noteId } = await apiPost(recoveryNoteApi(id), { key });
      if (getSession().user?._id === account) navigate(`/notes?note=${encodeURIComponent(noteId)}`);
    } catch { setMessage('Çalışma kopyası açılamadı. Yeniden deneyebilirsin.'); }
    finally { active.current = false; setBusy(false); }
  }
  const document = (title, item, key) => <section className="workshop-private-document" key={key}>
    <PublishedWorkshopText title={title} text={item.text}/>
    <div className="result-sheet workshop-list-actions">
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(item.text); setMessage('Metin kopyalandı.'); }
        catch { setMessage('Metni seçerek kopyalayabilirsin.'); }
      }}>Metni kopyala</button>
      <button disabled={busy} onClick={() => void openNote(key)}>Not Defteri’nde çalışma kopyasını aç</button>
    </div>
  </section>;
  return <ResultLayout>
    <nav aria-label="Kişisel arşiv"><Link to="/notes">← Not Defteri</Link></nav>
    {!work ? <WorkshopReadStatus {...view}/> : <>
      <header className="result-sheet"><h1>{work.event.name}</h1>
        <p className="result-meta">{resultNumber(work.event)}{work.event.beta && ' · Beta'} · {resultDate(work.event.startsAt, work.event.timeZone)}</p>
        {work.ready && <Link to={personalResultWebPath(id)}>Kişisel sonuç, geri bildirim ve PNG seçenekleri</Link>}
        {work.reason && <p>{work.reason}</p>}
        {work.technicalNotes?.map(note => <p key={note.id}><Link to={`/notes?note=${encodeURIComponent(note.id)}`}>{note.title} · Not Defteri’nde aç</Link></p>)}
      </header>
      {message && <p role="status">{message}</p>}
      {work.exercise && <section className="result-sheet"><details><summary>Yazı egzersizi</summary>
        <h2>{work.exercise.title}</h2><p className="workshop-manuscript">{work.exercise.prompt}</p>
        {work.exercise.constraints && <p>{work.exercise.constraints}</p>}
        {work.exercise.hint && <p>{work.exercise.hint}</p>}
        {work.exercise.examples?.map((text, index) => <p key={index}>{text}</p>)}
      </details></section>}
      {work.manuscript && document('Orijinal teslim', work.manuscript, 'original')}
      {work.copies.map((copy, index) => document(`Kişisel kurtarma metni ${index + 1}`, copy, copy.key))}
      {!!work.feedback?.length && <section className="result-sheet"><h2>Alınan geri bildirimler</h2>
        {work.feedback.map((text,index) => <p key={index} style={{ whiteSpace:'pre-wrap' }}>{text}</p>)}</section>}
    </>}
  </ResultLayout>;
}
