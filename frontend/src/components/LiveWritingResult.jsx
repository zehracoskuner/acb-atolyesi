import { useRef, useState } from 'react';
import { Check, ChevronDown, Copy, NotebookPen } from 'lucide-react';
import {
  feedbackGroups, feedbackIn, limitedFeedbackNote, limitedScoreNote, radarAxes, radarLevels, radarPoint, radarShape,
  competitionNumber, placementTitle, readerScoreNote, resultCompactStats, resultDate, resultGreeting, resultName, resultNumber, resultScoreMax,
  resultStats, resultValue, strengthNote,
} from '../../../shared/liveWritingPersonalResult.ts';
import { reviewReportReasons } from '../../../shared/liveWritingEvaluationScreen.ts';
import { meetupBetaChoices, meetupBetaQuestions } from '../../../shared/liveWritingOrganization.js';


export function ResultLayout({ children, background, themed, scrim, personal }) {
  return <div className="personal-result" data-result-themed={themed || undefined} data-result-personal={personal || undefined}
    style={scrim && { '--result-scrim-light': scrim.light, '--result-scrim-dark': scrim.dark }}>
    <div className="result-backdrop" aria-hidden="true">{background}</div>
    <div className="result-scrim" aria-hidden="true"/>
    <main className="result-container">{children}</main>
  </div>;
}

export function ResultIdentity({ result }) {
  const { event } = result;
  const contest = event.organizationKind === 'contest';
  const series = resultName(event);
  return <header className={`result-identity${contest ? '' : ' result-identity--meetup'}`}>
    <p className="result-byline">{(contest || event.name !== series) && <strong className="result-series">{series}</strong>}
      <span className="result-number">{contest ? competitionNumber(event) : resultNumber(event)}</span>
      {event.beta && <span className="result-beta">Beta</span>}</p>
    <h1>{contest ? resultGreeting(result) : event.name}</h1>
    <p className="result-date">{contest && event.name !== series && `${event.name} · `}
      <time dateTime={event.startsAt}>{resultDate(event.startsAt, event.timeZone)}</time>
      {event.sessionNumber > 1 && ` · Oturum ${event.sessionNumber}`}</p>
    {result.state === 'ready' && <div className="result-mobile-overview">
      <p>{resultCompactStats(result)}</p>
      {!!result.feedback.length && <a href="#result-reader-feedback">Yorumları oku <span aria-hidden="true">↓</span></a>}
    </div>}
    {result.state === 'ready' && result.updated && <p className="result-notice" role="status">
      Kişisel sonucun güncellendi. Yönetici, değerlendirme kayıtlarını yeniden inceleyip bu sürümü yayımladı.
    </p>}
  </header>;
}

export function ResultStatistics({ result }) {
  return <section className="result-sheet result-stats"><h2>{result.competition ? 'Yarışma özeti' : 'Buluşma özeti'}</h2>
    <dl>{resultStats(result).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{resultValue(value)}</dd></div>)}</dl>
    <details><summary>Okuma ve değerlendirme <ChevronDown size={16} aria-hidden="true"/></summary>
      <p>{resultValue(result.activity.read)} metin okudun, {resultValue(result.activity.feedbackGiven)} yazılı geri bildirim verdin.</p>
      {result.activity.lateReceived > 0 && <p>{resultValue(result.activity.lateReceived)} geç yorum aldın. Geç yorumlar puan hesabının dışındadır.</p>}
    </details>
    {result.exercise && <details><summary>Yazı egzersizi <ChevronDown size={16} aria-hidden="true"/></summary>
      <h3>{result.exercise.title}</h3><p className="result-text">{result.exercise.prompt}</p>
      {result.exercise.constraints && <p className="result-text">{result.exercise.constraints}</p>}
    </details>}
  </section>;
}

export function ResultManuscript({ result, api, allowed, openNote }) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function copy() {
    try { await navigator.clipboard.writeText(result.text); setNotice('Orijinal metin kopyalandı.'); }
    catch { setNotice('Metni seçerek tarayıcının kopyalama komutunu kullanabilirsin.'); }
  }
  async function continueWriting() {
    if (lock.current || !allowed()) return;
    lock.current = true; setBusy(true); setNotice('');
    try { const { noteId } = await api.note(); if (allowed()) openNote(noteId); }
    catch { setNotice('Çalışma kopyası açılamadı. Yeniden deneyebilirsin.'); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="result-sheet result-manuscript">
    <div className="result-section-head"><h2>Teslim ettiğin metin</h2>
      <button onClick={() => void copy()}><Copy size={16} aria-hidden="true"/> Metni kopyala</button></div>
    <article className="result-text result-prose" aria-label="Orijinal teslim metni">{result.text}</article>
    <div className="result-note-action">
      <p>Bir sonraki taslağı Not Defteri’nde düzenleyebilirsin.</p>
      <button className="result-primary" disabled={busy} onClick={() => void continueWriting()}>
        <NotebookPen size={18} aria-hidden="true"/> {busy ? 'Çalışma kopyası açılıyor…' : 'Metnim üzerinde çalışmaya devam et'}
      </button>
      {notice && <p role="status">{notice}</p>}
    </div>
  </section>;
}

function FeedbackReport({ row, api, allowed, refresh }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  async function report(event) {
    event.preventDefault();
    if (!reason || busy || !allowed()) return;
    setBusy(true); setError('');
    try { await api.report(row, reason); if (allowed()) { setSent(true); refresh(); } }
    catch { if (allowed()) { setError('Bildirim kaydedilemedi. Güncel yorumları kontrol edip tekrar dene.'); refresh(); } }
    finally { setBusy(false); }
  }
  if (sent || row.reported) return <p className="result-meta" role="status"><Check size={14} aria-hidden="true"/> Yorum bildirildi</p>;
  return <details className="result-report"><summary>Yorumu bildir</summary>
    <form onSubmit={report}>
      <label>Bildirim nedeni<select required value={reason} onChange={event => setReason(event.target.value)} disabled={busy}>
        <option value="">Neden seç</option>
        {Object.entries(reviewReportReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <button disabled={!reason || busy}>Yönetime bildir</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </details>;
}

export function ResultFeedback({ result, api, allowed, refresh }) {
  return <section className="result-sheet result-feedback" id="result-reader-feedback" tabIndex={-1}><h2>Okurlarından</h2>
    {!result.feedback.length && <p className="result-meta">Bu {result.competition ? 'yarışmada' : 'buluşmada'} görüntülenebilir bir yazılı yorum bulunmuyor.</p>}
    {feedbackGroups.map(group => {
      const rows = feedbackIn(result, group.id);
      return rows.length ? <section key={group.id}><h3>{group.label}</h3>
        <ul>{rows.map(row => <li key={`${row.id}:${row.kind}`}>
          <p className="result-meta">{row.reviewer?.username ?? 'Anonim okur'}{row.kind === 'late' && ' · Geç geri bildirim'}</p>
          {row.text.length > 280 ? <details className="result-long-comment"><summary>Uzun yorumu oku <ChevronDown size={16} aria-hidden="true"/></summary>
            <p className="result-text">{row.text}</p></details> : <p className="result-text">{row.text}</p>}
          <FeedbackReport row={row} api={api} allowed={allowed} refresh={refresh}/>
        </li>)}</ul>
      </section> : null;
    })}
  </section>;
}

const labelPositions = [[142, 15], [223, 108], [142, 200], [61, 108]];
export function ResultRadar({ radar }) {
  const axes = radarAxes(radar);
  if (axes.length !== 4) return null;
  return <div className="result-radar">
    <svg viewBox="0 0 284 210" aria-hidden="true" focusable="false">
      {radarLevels.map(level => <polygon key={level} className="result-radar-grid" points={radarShape(axes.map(() => level))}/>)}
      {axes.map((axis, index) => {
        const [x, y] = radarPoint(index, 5);
        return <line key={axis.id} className="result-radar-grid" x1="142" y1="104" x2={x} y2={y}/>;
      })}
      <polygon className="result-radar-area" points={radarShape(axes.map(axis => axis.score))}/>
      {axes.map((axis, index) => {
        const [x, y] = radarPoint(index, axis.score);
        const [labelX, labelY] = labelPositions[index];
        return <g key={axis.id}><circle className="result-radar-point" cx={x} cy={y} r="3"/>
          <text x={labelX} y={labelY} textAnchor={index === 1 ? 'start' : index === 3 ? 'end' : 'middle'}>{axis.short}</text></g>;
      })}
      {radarLevels.map(level => <text key={level} className="result-radar-tick" x="149" y={radarPoint(0, level)[1] + 3}>{level}</text>)}
    </svg>
    <dl aria-label="Ölçüt puanları, 1–5 ölçeği">{axes.map(axis => <div key={axis.id}><dt>{axis.label}</dt>
      <dd>{resultValue(axis.score)} / 5</dd></div>)}</dl>
  </div>;
}

export function ResultScores({ result }) {
  if (!result.development.scored) return <><p className="result-meta">Bu buluşmada puanlama yapılmadı.</p>
    {result.development.insufficient && <p className="result-notice">{limitedFeedbackNote(result.evaluation.reviewCount)}</p>}</>;
  const { reviewCount, averageScore } = result.evaluation;
  const strength = strengthNote(result);
  const placement = result.competition && placementTitle(result.competition);
  return <section className="result-sheet result-scores">
    {result.development.insufficient && <p className="result-notice">{limitedScoreNote(reviewCount)}</p>}
    <details><summary>Ayrıntılı değerlendirmem <ChevronDown size={18} aria-hidden="true"/></summary>
      {averageScore != null && <p><strong>{resultValue(averageScore)} / {result.evaluation.scoreMax ?? resultScoreMax}</strong> · {resultValue(reviewCount)} geçerli değerlendirme</p>}
      {placement && <p>{placement}</p>}
      <ResultRadar radar={result.development.radar}/>
      {strength && <p>{strength}</p>}
      <p className="result-meta">{readerScoreNote(result.event)}</p>
    </details>
  </section>;
}

export function ResultBetaFeedback({ result, api, allowed }) {
  const [message, setMessage] = useState('');
  const [answers, setAnswers] = useState({});
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (busy || (!message.trim() && !Object.values(answers).some(Boolean)) || !allowed()) return;
    setBusy(true); setStatus('');
    try { await api.betaFeedback(message, result.event, Object.fromEntries(Object.entries(answers).filter(([, value]) => value))); setStatus('Beta yanıtların atölye ekibine iletildi.'); }
    catch { setStatus('Mesaj iletilemedi. Yeniden deneyebilirsin.'); }
    finally { setBusy(false); }
  }
  return <section className="result-sheet result-beta-feedback"><details>
    <summary>Beta deneyimini anlat <ChevronDown size={16} aria-hidden="true"/></summary>
    <form onSubmit={submit}>
      {Object.entries(meetupBetaQuestions).map(([key, label]) => <label key={key}>{label}
        <select value={answers[key] ?? ''} disabled={busy} onChange={event => setAnswers({ ...answers, [key]: event.target.value })}>
          <option value="">Yanıtlamak istemiyorum</option>
          {Object.entries(meetupBetaChoices).map(([value, copy]) => <option key={value} value={value}>{copy}</option>)}
        </select>
      </label>)}
      <label>Teknik sorun veya ek önerin var mı?
        <textarea value={message} maxLength={500} rows={3} disabled={busy} onChange={event => setMessage(event.target.value)}/>
      </label>
      <button disabled={busy || (!message.trim() && !Object.values(answers).some(Boolean))}>Atölye ekibine gönder</button>
      {!!status && <p role="status">{status}</p>}
    </form>
  </details></section>;
}
