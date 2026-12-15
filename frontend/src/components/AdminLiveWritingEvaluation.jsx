import { useEffect, useState } from 'react';
import { adminGet, adminPatch, adminPost } from '../lib/api';
import { liveEventDate } from '../../../shared/liveWritingAdmin';
import { contestAdminLines, evaluationActions, evaluationPath, evaluationRow, evaluationTotals, evaluationViews, moderationActions, pilotClosingLines, pilotEvaluationRates } from '../../../shared/liveWritingEvaluationAdmin';

export default function AdminLiveWritingEvaluation({ item, reload, statusLabels }) {
  const [view, setView] = useState('groups');
  const [page, setPage] = useState(1);
  const [group, setGroup] = useState(0);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [command, setCommand] = useState(null);
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  const base = `/live-writing-events/${item._id}/reviews`;
  const path = evaluationPath(base, view, page, group, version);
  useEffect(() => {
    let active = true;
    adminGet(path).then(result => { if (active) setData(result); })
      .catch(error => { if (active) setError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path, attempt]);
  const refresh = () => { setLoading(true); setError(''); setAttempt(current => current + 1); };
  const date = at => liveEventDate(at, item.timeZone);
  const labels = new Map(item.scoring?.criteria.map(({ id, label }) => [id, label]));
  const change = (next, nextGroup = 0) => {
    if (next !== view || page !== 1 || group !== nextGroup || version) setLoading(true);
    setView(next); setPage(1); setGroup(nextGroup); setVersion(0); setCommand(null); setError('');
  };
  function prepare(action, assignment) {
    setCommand({ action, assignment, candidateKey:data?.highlight?.key }); setReason(''); setMinutes('5');
  }
  async function save(event) {
    event.preventDefault();
    if (!command || busy) return;
    setBusy(true); setError('');
    try {
      const { action, assignment } = command;
      const body = { action, reason, ...(['extend','contest_extend'].includes(action) && { minutes: Number(minutes) }),
        ...(action === 'publish_highlight' && { candidateKey:command.candidateKey }) };
      if (assignment) await adminPatch(`${base}/${assignment}/moderation`, body);
      else await adminPost(base, { ...body, revision: data.revision });
      setCommand(null);
      refresh();
      if (!assignment) await reload();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  const form = command && <form className="adm-live-confirm" onSubmit={save}>
    <h3>{evaluationActions[command.action]}</h3>
    {(!item.automaticFlow || command.assignment) && <label>İşlem gerekçesi<textarea rows={2} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} /></label>}
    {command.action === 'extend' && <label>Eklenecek dakika<input type="number" min={1} max={180} required value={minutes}
      onChange={event => setMinutes(event.target.value)} disabled={busy} /></label>}
    {command.action === 'contest_extend' && <label>Eklenecek gün<input type="number" min={1} max={30} required value={minutes}
      onChange={event => setMinutes(event.target.value)} disabled={busy}/></label>}
    <div className="adm-btn-row"><button type="submit" className="adm-btn adm-btn--approve" disabled={busy || ((!item.automaticFlow || command.assignment) && !reason.trim())}>Onayla</button>
      <button type="button" className="adm-btn" disabled={busy} onClick={() => setCommand(null)}>Vazgeç</button></div>
  </form>;
  return <section className="adm-live-card" aria-label="Anonim değerlendirme">
    <header className="adm-live-heading">
      <div><h2>Anonim değerlendirme</h2>
        {data && <p className="adm-live-meta">{statusLabels[data.phase]}{data.deadline && ` · Ortak bitiş ${date(data.deadline)}`}
          {data.publishedVersion && ` · Yayındaki sürüm ${data.publishedVersion}`}</p>}
      </div>
      <button type="button" className="adm-btn" onClick={refresh} disabled={loading || busy}>Yenile</button>
    </header>
    {data && <>
      {data.tournament && <details open><summary>Yarışma aşaması ve yeterlilik</summary>
        {contestAdminLines(data.tournament).map(line => <p key={line}>{line}</p>)}
        <details><summary>Metin başına dağılım</summary><ul>{data.tournament.samples.map(row => <li key={row.code}>
          {row.code} · {row.category ?? '—'} · İlk tur {row.assigned} atama / {row.first} geçerli · Topluluk {row.community} · Toplam {row.total}
          {row.admitted && ` · ${Math.max(0,data.tournament.minimum-row.total)} eksik`}</li>)}</ul></details>
        {data.tournament.phase === 'final' && <details><summary>Nihai puan sıralaması</summary><ol>{data.tournament.standings.map(row => <li key={row.code}>
          {row.code} · {row.average?.toLocaleString('tr-TR',{ maximumFractionDigits:2 }) ?? '—'} / 5 · {row.count} değerlendirme{row.winner && ' · Birincilik önerisi'}</li>)}</ol></details>}
      </details>}
      <dl className="adm-live-grid adm-live-grid--four">{evaluationTotals(data).map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {data.reviewHoldAt && <p role="status">Teknik bildirim açık. Sonuçları açıklamadan önce inceleyin.</p>}
      {data.closing && <details><summary>Kapanış değerlendirmesi</summary>
        {pilotClosingLines(data.closing, data.pilotStats?.finished ?? 0).map(line => <p key={line}>{line}</p>)}
        <ul>{data.closing.coverage.map(row => <li key={row.code}>{row.code} · {row.count}/{row.target}</li>)}</ul>
      </details>}
      {data.highlight && <details><summary>Öne çıkan metin önerisi</summary>
        {data.highlight.reason ? <p>{data.highlight.reason}</p> : <>
          <p>{data.highlight.code} · {data.highlight.averageScore?.toLocaleString('tr-TR')} puan · {data.highlight.reviewCount} değerlendirme</p>
          <p style={{ whiteSpace:'pre-wrap' }}>{data.highlight.text}</p>
          {!data.highlight.publicationAllowed && <p>Yazarın geçerli yayım izni bulunmuyor.</p>}
        </>}
      </details>}
      {data.pilotStats && <dl className="adm-live-grid">{pilotEvaluationRates(data.pilotStats).map(([label, rate]) =>
        <div key={label}><dt>{label}</dt><dd>{rate}</dd></div>)}</dl>}
      <div className="adm-btn-row">{data.actions.map(action => <button key={action} type="button" className="adm-btn" disabled={busy || loading || (action === 'publish_highlight' && !data.highlight?.publicationAllowed)}
        onClick={() => prepare(action)}>{evaluationActions[action]}</button>)}</div>
    </>}
    {!command?.assignment && form}
    <nav className="adm-live-tabs" aria-label="Değerlendirme görünümleri">{Object.entries(evaluationViews).map(([id, label]) =>
      <button key={id} type="button" className="adm-btn" aria-pressed={view === id} disabled={busy} onClick={() => change(id)}>{label}</button>)}</nav>
    <section aria-label={evaluationViews[view]}>
      <h3>{evaluationViews[view]}</h3>
      {view !== 'groups' && view !== 'signals' && data?.groupCount > 0 && <label>Grup <select value={group} onChange={event => {
        setGroup(Number(event.target.value)); setPage(1); setLoading(true);
      }}><option value={0}>Bütün gruplar</option>
        {Array.from({ length: data.groupCount }, (_, index) => <option key={index + 1} value={index + 1}>Grup {index + 1}</option>)}</select></label>}
      {view === 'preview' && data?.versions.length > 0 && <label> Sonuç sürümü <select value={version} onChange={event => {
        setVersion(Number(event.target.value)); setPage(1); setLoading(true);
      }}><option value={0}>Son kesinleştirilen</option>
        {data.versions.map(entry => <option value={entry.version} key={entry.version}>Sürüm {entry.version}</option>)}</select></label>}
      {error && <p className="adm-live-error" role="alert">{error}</p>}
      {loading && <p aria-live="polite">Yükleniyor…</p>}
      {!loading && data?.items.length === 0 && <p>Bu görünümde kayıt yok.</p>}
      {!loading && data?.items.map((row, index) => {
        const detail = evaluationRow(view, row, labels, date);
        return <article className="adm-live-card" key={row.assignment ?? row.code ?? `${row.group ?? row.kind}-${index}`}>
          <h4>{detail.title}</h4>
          {detail.lines.map((line, lineIndex) => <p key={lineIndex} className="adm-live-description">{line}</p>)}
          {view === 'groups' && <button type="button" className="adm-btn" onClick={() => change('statistics', row.group)}>Grup istatistikleri</button>}
          {item.reviewEnabled && ['moderation', 'assignments'].includes(view) && <div className="adm-btn-row">
            {moderationActions(row).map(action => <button key={action} type="button" className="adm-btn" disabled={busy}
              onClick={() => prepare(action, row.assignment)}>{evaluationActions[action]}</button>)}
          </div>}
          {command?.assignment && command.assignment === row.assignment && form}
        </article>;
      })}
      {!loading && data && (data.page > 1 || data.nextPage) && <div className="adm-btn-row">
        <button type="button" className="adm-btn" disabled={data.page <= 1} onClick={() => { setLoading(true); setPage(page - 1); }}>Önceki</button>
        <button type="button" className="adm-btn" disabled={!data.nextPage} onClick={() => { setLoading(true); setPage(data.nextPage); }}>Sonraki</button>
      </div>}
    </section>
  </section>;
}
