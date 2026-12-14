import { useState } from 'react';
import { Link } from 'react-router-dom';
import { archiveResultLabel, resultDate, resultValue } from '../../../shared/liveWritingPersonalResult.ts';
import { workshopArchiveFilters, workshopWorksApi, workshopWorkWebPath } from '../../../shared/liveWritingPublication.ts';
import { useSession } from '../lib/session';
import useWorkshopView from '../lib/useWorkshopView';
import '../styles/LiveWritingPublication.css';

export default function LiveWritingWorks({ organization = 'all', title = 'Atölye Çalışmalarım', initiallyOpen = false }) {
  const account = useSession().user?._id;
  return account ? <Works key={`${account}:${initiallyOpen}`} organization={organization} title={title} initiallyOpen={initiallyOpen}/> : null;
}

function Works({ organization, title, initiallyOpen }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [filter, setFilter] = useState(organization);
  const [page, setPage] = useState(1);
  const view = useWorkshopView(open ? workshopWorksApi(filter, page) : null, { privateView: true });
  return <details className="workshop-archive" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>
    {open && <>
      {organization === 'all' && <label>Etkinlik türü <select value={filter} onChange={event => { setFilter(event.target.value); setPage(1); }}>
        {workshopArchiveFilters.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
      </select></label>}
      {view.error ? <p role="alert">Arşiv açılamadı. <button onClick={view.reload}>Yeniden dene</button></p> :
        !view.data ? <p role="status">Çalışmalar doğrulanıyor…</p> : view.data.items.length === 0 ? <p>Bu görünümde henüz çalışma yok.</p> :
          <ul className="workshop-result-list">{view.data.items.map(item => <li key={item.id}>
            <Link to={workshopWorkWebPath(item.id)}>{archiveResultLabel(item)}{item.beta ? ' · Beta' : ''}</Link>
            <span className="result-meta">{resultDate(item.startsAt, item.timeZone)}{item.words != null && ` · ${resultValue(item.words)} kelime`} · {
              item.result === 'ready' ? 'Kişisel sonuç hazır' : item.result === 'recovery' ? 'Kişisel kurtarma metni' : 'Sonuç bekleniyor'}</span>
            {item.noteId && <Link to={`/notes?note=${encodeURIComponent(item.noteId)}`}>Çalışma kopyasını aç</Link>}
          </li>)}</ul>}
      <div className="workshop-list-actions">
        {page > 1 && <button onClick={() => setPage(page - 1)}>Önceki sayfa</button>}
        {view.data?.nextPage && <button onClick={() => setPage(view.data.nextPage)}>Daha eski çalışmalar</button>}
      </div>
    </>}
  </details>;
}
