import { useEffect, useId, useRef, useState } from 'react';
import { defaultResultAppearance, plainResultTheme, resolveResultTheme, resultAppearance, resultMotionAllowed,
  resultTheme, resultThemes } from '../../../shared/liveWritingResultThemes.js';
import { resultThemeAssets } from '../lib/resultThemeAssets.generated';
import { watchResultMotion } from '../../../shared/liveWritingResultMotion.js';
import { liveResultAppearance } from '../lib/liveWriting';
import { getSession } from '../lib/session';
import { ResultLayout } from './LiveWritingResult';
import ResultThemePreview from './ResultThemePreview';

const selectable = resultThemes.filter(({ id }) => id === plainResultTheme || resultThemeAssets[id]?.web?.still);

export default function LiveWritingResultAppearance({ account, event, navigation, children }) {
  const [appearance, setAppearance] = useState(defaultResultAppearance);
  const [verified, setVerified] = useState(false);
  const [failed, setFailed] = useState([]);
  const [loaded, setLoaded] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const enabled = !!event && selectable.length > 1;
  const options = selectable.filter(theme => !failed.includes(theme.id));
  const isCurrent = ticket => request.current === ticket && getSession().user?._id === account;

  useEffect(() => {
    if (!enabled) return;
    const ticket = ++request.current;
    let active = true;
    void liveResultAppearance.read().then(value => {
      if (active && request.current === ticket && getSession().user?._id === account) {
        setAppearance(resultAppearance(value));
        setVerified(true);
      }
    }, () => {});
    return () => { active = false; };
  }, [account, enabled]);

  async function update(changes) {
    const ticket = ++request.current;
    setBusy(true);
    setError('');
    try {
      const value = await liveResultAppearance.update(changes);
      if (isCurrent(ticket)) { setAppearance(resultAppearance(value)); setVerified(true); }
    } catch {
      if (isCurrent(ticket)) setError('Görünüm tercihi kaydedilemedi. Tekrar deneyebilirsin.');
    } finally {
      if (getSession().user?._id === account) setBusy(false);
    }
  }

  const id = enabled ? resolveResultTheme(appearance, event.resultThemeId, key => options.some(theme => theme.id === key)) : plainResultTheme;
  const theme = resultTheme(id);
  const assets = resultThemeAssets[id]?.web;
  const stillReady = !!assets?.still && loaded === assets.still;
  return <ResultLayout personal themed={stillReady} scrim={theme.scrim} background={assets?.still && <Backdrop key={id}
    theme={theme} assets={assets} ready={stillReady} motion={verified && appearance.motion}
    onLoad={() => setLoaded(assets.still)}
    onError={() => { setLoaded(null); setFailed(current => [...current, id]); }}/>}>
    <div className="result-toolbar">
      {navigation}
      {enabled && options.length > 1 && <Picker appearance={appearance} options={options} eventTheme={event.resultThemeId}
        activeTheme={id} update={update} busy={busy} error={error}/>}
    </div>
    {children(id)}
  </ResultLayout>;
}

function Picker({ appearance, options, eventTheme, activeTheme, update, busy, error }) {
  const label = useId();
  const [draft, setDraft] = useState(null);
  const [open, setOpen] = useState(false);
  const saved = appearance.themeId ?? '';
  const visibleSaved = options.some(theme => theme.id === saved) ? saved : '';
  const selected = options.some(theme => theme.id === draft) || draft === '' ? draft : visibleSaved;
  const preview = selected || (options.some(theme => theme.id === eventTheme) ? eventTheme : plainResultTheme);
  const motionAvailable = !!resultThemeAssets[activeTheme]?.web?.motion;
  return <details className="result-theme-picker" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Sonuç teması</summary>
    {open && <div className="result-theme-controls">
      <label><span id={label}>Arka plan</span>
        <select aria-labelledby={label} value={selected} disabled={busy} onChange={event => setDraft(event.target.value)}>
          <option value="">Etkinlik varsayılanı</option>
          {options.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
        </select>
      </label>
      <ResultThemePreview id={preview}/>
      <button type="button" disabled={busy || selected === saved} onClick={() => void update({ themeId: selected || null })}>
        Temayı uygula
      </button>
      {motionAvailable && <label className="result-motion-choice"><input type="checkbox" checked={appearance.motion} disabled={busy}
        onChange={event => void update({ motion: event.target.checked })}/> Arka plan animasyonu</label>}
      {error && <p role="alert">{error}</p>}
    </div>}
  </details>;
}

function Backdrop({ theme, assets, ready, motion, onLoad, onError }) {
  const container = useRef(null);
  const position = theme.focal.web.map(value => `${value * 100}%`).join(' ');
  useEffect(() => {
    if (!motion || !assets.motion || !ready) return;
    const format = new URL(assets.motion, location.href).pathname.endsWith('.webm') ? 'webm' : 'mp4';
    return watchResultMotion(container.current, assets.motion, format, position, (active, reduced) =>
      resultMotionAllowed({ stillReady: ready, hasMotion: true, motion, reduced, active }));
  }, [assets.motion, motion, position, ready]);
  return <div ref={container} className="result-theme-art"
    style={{ '--result-art-position': position }}>
    <img className={ready ? 'is-ready' : ''} src={assets.still} alt="" decoding="async" onLoad={onLoad} onError={onError}/>
  </div>;
}
