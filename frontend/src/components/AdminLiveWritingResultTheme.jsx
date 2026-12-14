import { useId, useState } from 'react';
import { plainResultTheme, resultTheme, resultThemes } from '../../../shared/liveWritingResultThemes.js';
import { resultThemeInventoryLine } from '../../../shared/liveWritingResultAppearance.ts';
import { adminResultThemes } from '../lib/liveWriting';
import ResultThemePreview from './ResultThemePreview';

export default function AdminLiveWritingResultTheme({ item, reload }) {
  const current = item.resultThemeId ?? plainResultTheme;
  const [inventory, setInventory] = useState(null);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const label = useId();
  const id = pending ?? current;
  const choices = resultThemes.filter(theme => theme.id === plainResultTheme ||
    inventory?.some(row => row.id === theme.id && (row.web.still || row.mobile.still)));
  async function run(task) {
    setBusy(true);
    setError('');
    try { await task(); }
    catch (cause) { setError(cause.message || 'Sonuç teması açılamadı.'); }
    finally { setBusy(false); }
  }
  return <section className="adm-live-card result-theme-admin">
    <h2>Varsayılan sonuç teması</h2>
    <p>Seçili tema · {resultTheme(current)?.name ?? 'Sade'}</p>
    {!inventory && <button type="button" className="adm-btn" disabled={busy}
      onClick={() => void run(async () => setInventory((await adminResultThemes.inventory()).themes))}>
      Tema varlıklarını aç
    </button>}
    {inventory && <>
      <label className="result-theme-controls"><span id={label}>Etkinlik varsayılanı</span>
        <select aria-labelledby={label} value={id} disabled={busy} onChange={event => { setPending(event.target.value); setSaved(false); }}>
          {!choices.some(theme => theme.id === current) && <option value={current} disabled>{resultTheme(current)?.name} · sabit görsel eksik</option>}
          {choices.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
        </select>
      </label>
      <ResultThemePreview id={id}/>
      <button type="button" className="adm-btn" disabled={busy || id === current} onClick={() => void run(async () => {
        await adminResultThemes.update(item._id, item.revision, id);
        await reload();
        setSaved(true);
      })}>Varsayılan temayı kaydet</button>
      {saved && <p role="status">Varsayılan tema kaydedildi.</p>}
      <ul className="result-theme-inventory">{inventory.map(row => <li key={row.id}><strong>{resultTheme(row.id)?.name}</strong>
        {resultThemeInventoryLine(row).map(line => <p key={line}>{line}</p>)}
      </li>)}</ul>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
