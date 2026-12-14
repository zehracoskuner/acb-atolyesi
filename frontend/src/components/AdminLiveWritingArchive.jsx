import { useEffect, useRef, useState } from 'react';
import { adminDownloadArchive, adminGet } from '../lib/api';
import { liveWritingPath } from '../../../shared/liveWritingEvents.js';
import { archiveCategories, archiveFilterFields, archiveQuery, archiveRecordHeading, archiveRecordLines, archiveRowKey,
  archiveSummaryCells, archiveViews } from '../../../shared/liveWritingArchiveAdmin.ts';

export function ArchiveRecord({ record, children }) {
  const title = archiveRecordHeading(record);
  return <article className="adm-live-card">
    {title && <strong>{title}</strong>}
    {archiveRecordLines(record).map((line, index) => <p key={index} className="adm-live-meta">{line}</p>)}
    {record.text && <p className="adm-live-description">{record.text}</p>}
    {children}
  </article>;
}

export default function AdminLiveWritingArchive({ id }) {
  const path = `${liveWritingPath}/${id}/archive`;
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState('summary');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({});
  const [applied, setApplied] = useState({});
  const [details, setDetails] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const download = useRef(null);
  const read = useRef(null);
  useEffect(() => () => { download.current?.abort(); read.current?.abort(); }, []);

  function load(nextCategory, nextPage = 1, nextFilters = applied, nextDetails = null) {
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    setCategory(nextCategory); setPage(nextPage); setDetails(nextDetails); setData(null); setError('');
    adminGet(`${path}?${archiveQuery({ ...nextFilters, ...nextDetails, category: nextCategory, page: nextPage })}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
  }
  async function getZip(type, selected) {
    if (download.current) return;
    const controller = new AbortController();
    download.current = controller;
    setBusy(true); setError('');
    try {
      await adminDownloadArchive(`${path}/download?${archiveQuery(type === 'full' ? { type } : { ...applied, type, categories: selected })}`, controller.signal);
      if (category === 'history') load('history');
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause.message);
    } finally {
      download.current = null; setBusy(false);
    }
  }
  const summary = data?.summary;
  const inDetail = ['detail','person'].includes(category);
  return <section className="adm-live-card" aria-label="Arşiv ve raporlar">
    <h2>Arşiv ve raporlar</h2>
    <button type="button" className="adm-btn" onClick={() => {
      setOpen(!open);
      if (!open) load('summary');
      else { read.current?.abort(); download.current?.abort(); setData(null); }
    }}>{open ? 'Arşivi kapat' : 'Arşivi incele'}</button>
    {open && <>
      <div className="adm-btn-row" aria-label="Arşiv görünümleri">
        {Object.entries(archiveViews).map(([key, label]) => <button type="button" className="adm-btn" key={key}
          aria-pressed={category === key} onClick={() => load(key)}>{label}</button>)}
      </div>
      <details className="adm-live-card"><summary>Arşiv filtreleri</summary>
        <form onSubmit={event => {
          event.preventDefault(); setApplied(filters); load(inDetail ? 'summary' : category, 1, filters);
        }}><div className="adm-live-grid adm-live-grid--four">
          {archiveFilterFields.map(({ key, label, options }) => <label key={key}>{label}
            {options ? <select value={filters[key] ?? ''} onChange={event => setFilters({ ...filters, [key]: event.target.value })}>
              <option value="">Tümü</option>{Object.entries(options).map(([option, name]) => <option key={option} value={option}>{name}</option>)}
            </select> : <input maxLength={key === 'user' ? 24 : 4} inputMode={key === 'user' ? 'text' : 'numeric'}
              value={filters[key] ?? ''} onChange={event => setFilters({ ...filters, [key]: event.target.value })} />}
          </label>)}
        </div><div className="adm-btn-row"><button className="adm-btn" type="submit">Filtreleri uygula</button>
          <button className="adm-btn" type="button" onClick={() => { setFilters({}); setApplied({}); load('summary', 1, {}); }}>Temizle</button></div></form>
      </details>
      {Object.values(applied).some(Boolean) && <p className="adm-live-meta">Filtreler etkin</p>}
      <div className="adm-btn-row">
        <button type="button" className="adm-btn" disabled={busy || !summary} onClick={() => getZip('full')}>
          {summary?.preliminary ? 'Tam ön inceleme arşivini indir' : 'Tam kesinleşmiş arşivi indir'}</button>
        <button type="button" className="adm-btn" disabled={busy || !summary} onClick={() => getZip('filtered')}>Filtreli arşivi indir</button>
        {Object.hasOwn(archiveCategories, category) && <button type="button" className="adm-btn" disabled={busy || !summary}
          onClick={() => getZip('filtered', category)}>{archiveCategories[category]} dosyasını indir</button>}
        {busy && <button type="button" className="adm-btn" onClick={() => download.current?.abort()}>İndirmeyi iptal et</button>}
      </div>
      {error && <p role="alert" className="adm-live-error">{error}</p>}
      {!data && !error && <p role="status">Arşiv yükleniyor…</p>}
      {summary && <p className="adm-live-meta">{summary.preliminary ? 'Ön inceleme' : 'Kesinleşmiş arşiv'} · Sonuç sürümü {summary.version ?? '—'}</p>}
      {category === 'summary' && summary && <dl className="adm-live-grid adm-live-grid--four">
        {archiveSummaryCells(summary).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}
      </dl>}
      {inDetail && data && <>
        <h3>{category === 'detail' ? 'Metin ayrıntısı' : 'Katılımcı ayrıntısı'}</h3>
        <button type="button" className="adm-btn" onClick={() => load(category === 'detail' ? 'texts' : 'participants')}>Listeye dön</button>
        {data.person && <ArchiveRecord record={data.person} />}
        {data.text && <ArchiveRecord record={data.text}><p>Gerçek yazar · {data.text.username ?? data.text.userId}</p></ArchiveRecord>}
        {data.result && <ArchiveRecord record={data.result} />}
        {data.awards?.map((row, index) => <ArchiveRecord key={archiveRowKey(row, index)} record={row} />)}
        <h3>Yazar ve değerlendirici ilişkileri</h3>
      </>}
      {data?.items?.length === 0 && <p>Bu kapsamda kayıt bulunamadı.</p>}
      {data?.items?.map((row, index) => <ArchiveRecord key={archiveRowKey(row, index)} record={row}>
        {category === 'texts' && <button type="button" className="adm-btn"
          onClick={() => load('detail', 1, applied, { submission: row.id })}>Metin ayrıntısı</button>}
        {category === 'participants' && <button type="button" className="adm-btn"
          onClick={() => load('person', 1, applied, { participant: row.userId })}>Katılımcı ayrıntısı</button>}
        {category === 'reviews' && row.submissionId && <button type="button" className="adm-btn"
          onClick={() => load('detail', 1, applied, { submission: row.submissionId })}>İlgili metni aç</button>}
        {data.feedback?.filter(item => item.reviewId === row.id).map(item => <ArchiveRecord key={item.id} record={item} />)}
        {data.moderation?.filter(item => item.reviewId === row.id).flatMap(item => item.decisions ?? item.history ?? [])
          .map((item, position) => <ArchiveRecord key={archiveRowKey(item, position)} record={item} />)}
        {(row.history ?? row.decisions ?? []).map((item, position) => <ArchiveRecord key={archiveRowKey(item, position)} record={item} />)}
      </ArchiveRecord>)}
      <div className="adm-btn-row">
        {page > 1 && <button type="button" className="adm-btn" onClick={() => load(category, page - 1, applied, details)}>Önceki sayfa</button>}
        {data?.nextPage && <button type="button" className="adm-btn" onClick={() => load(category, data.nextPage, applied, details)}>Sonraki sayfa</button>}
      </div>
    </>}
  </section>;
}
