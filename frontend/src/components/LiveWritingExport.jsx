import { useEffect, useId, useRef, useState } from 'react';
import { Feather } from 'lucide-react';
import { availableShareFields, resultShareLabels } from '../../../shared/liveWritingPersonalResult.ts';
import { exportFormatEntries, exportThemeFrame, exportThemeOptions, identityWarning, keepsakeDescription, personalDescription } from '../../../shared/liveWritingExport.ts';
import { resultTheme } from '../../../shared/liveWritingResultThemes.js';
import { bindResultExport } from '../../../shared/useLiveWritingExport.ts';
import { browserResultDelivery } from '../../../shared/liveWritingExportBrowser.ts';
import { resultThemeAssets } from '../lib/resultThemeAssets.generated';

const useResultExport = bindResultExport({ useEffect, useRef, useState });

function pngArtwork(source, theme, dark) {
  if (source) return { source, focal: theme?.focal?.web ?? [.5, .5], scrim: theme?.scrim?.[dark ? 'dark' : 'light'] ?? .45 };
}

export default function LiveWritingExport({ result, pageThemeId, api, allowed, refresh }) {
  const descriptionId = useId();
  const titleId = useId();
  const dialog = useRef(null);
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 760px)').matches);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    const screen = matchMedia('(max-width: 760px)');
    const update = () => setCompact(screen.matches);
    screen.addEventListener('change', update);
    return () => screen.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const element = document.documentElement;
    const observer = new MutationObserver(() => setDark(element.dataset.theme === 'dark'));
    observer.observe(element, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  const artwork = pngArtwork(resultThemeAssets[pageThemeId]?.web?.still, resultTheme(pageThemeId), dark);
  const personalArtwork = artwork && { key: pageThemeId, load: () => artwork };
  const state = useResultExport({ result, api, allowed, delivery: browserResultDelivery, defaultThemeId: pageThemeId, personalArtwork,
    initialAspect: matchMedia('(pointer: coarse)').matches ? '9x16' : '4x5', dark, refresh });
  if (!result) return null;
  const themeOptions = exportThemeOptions(state.aspect, resultThemeAssets, 'web');
  const theme = themeOptions.find(option => option.id === (state.themeId ?? pageThemeId)) ?? themeOptions[0];
  const busy = !!state.busy;
  const fieldList = availableShareFields(result);
  const notice = ['username', 'award', 'criterionAwards', 'excerpt', 'rank'].some(field => state.selection[field]);
  function prepare(event) {
    event.preventDefault();
    const source = exportThemeFrame(theme.id, state.aspect, resultThemeAssets, 'web');
    void state.preview(async input => ({ ...input, artwork: pngArtwork(source, theme, dark) }));
  }
  const content = <>
    <details open={compact || undefined}>
      <summary><Feather size={17} aria-hidden="true"/> Etkinlik hatıramı oluştur</summary>
      <p className="result-meta">{keepsakeDescription}</p>
      <form onSubmit={prepare}>
        <fieldset disabled={busy}>
          <label>Görsel biçimi<select aria-label="Görsel biçimi" value={state.aspect} onChange={event => state.setAspect(event.target.value)}>
            {exportFormatEntries.map(([key, format]) => <option key={key} value={key}>{format.label} · {format.width} × {format.height}</option>)}
          </select></label>
          <label>Arka plan<select aria-label="Arka plan" value={theme.id} onChange={event => state.setTheme(event.target.value)}>
            {themeOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select></label>
          <fieldset>
            <legend>Görselde yer alacak bilgiler</legend>
            {fieldList.map(field => <label key={field} className="result-checkbox">
              <input type="checkbox" checked={!!state.selection[field]} onChange={() => state.select(field)}/>
              {resultShareLabels[field]}
            </label>)}
          </fieldset>
          {state.selection.excerpt && <label>Orijinal metninden alıntı (en fazla 180 karakter)
            <textarea value={state.excerpt} rows={3} aria-invalid={!!state.excerpt && !state.valid} onChange={event => state.setExcerpt(event.target.value)}/>
            {!!state.excerpt && !state.valid && <small>Metninden en fazla 180 karakteri olduğu gibi kopyala.</small>}
          </label>}
          {notice && <p className="result-meta">{identityWarning}</p>}
        </fieldset>
        <button disabled={busy || !state.valid} type="submit">PNG önizlemesini hazırla</button>
      </form>
      {state.file && <div className="result-export-preview">
        <img src={state.file.url} width={state.file.width} height={state.file.height} alt="Paylaşım için hazırlanan etkinlik hatırası"
          aria-describedby={state.description ? descriptionId : undefined}/>
        {state.description && <p className="result-visually-hidden" id={descriptionId}>{state.description}</p>}
        <div className="result-export-actions">
          <button disabled={busy} onClick={() => void state.save()}>PNG indir</button>
          {state.canShare && <button disabled={busy} onClick={() => void state.share()}>Paylaş</button>}
        </div>
      </div>}
    </details>
    <details>
      <summary>Kişisel sonuç kopyası</summary>
      <p className="result-meta">{personalDescription}</p>
      <button disabled={busy} onClick={() => void state.personal()}>Kişisel PNG kopyasını indir</button>
      {state.pages && <div className="result-export-actions">{state.pages.map((page, index) =>
        <button key={page.name} disabled={busy} onClick={() => void state.personalPage(page)}>PNG {index + 1} / {state.pages.length}</button>)}</div>}
    </details>
    {busy && <p role="status">{state.busy === 'share' ? 'Paylaşım hazırlanıyor…' : 'PNG hazırlanıyor…'}</p>}
    {state.status && <p role="status">{state.status}</p>}
    {state.error && <p role="alert">{state.error}</p>}
    {state.stale && <button disabled={busy} onClick={refresh}>Güncel sonucu aç</button>}
  </>;
  if (!compact) return <section className="result-sheet result-share result-export">{content}</section>;
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}><Feather size={17} aria-hidden="true"/> PNG oluştur</button>
    <dialog className="result-sheet result-share result-export result-export-dialog" ref={dialog} aria-labelledby={titleId}>
      <div className="result-section-head"><h2 id={titleId}>PNG oluştur</h2>
        <button type="button" onClick={() => dialog.current?.close()}>Kapat</button>
      </div>
      {content}
    </dialog>
  </>;
}
