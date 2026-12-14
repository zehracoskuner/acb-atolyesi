import { useState } from 'react';
import { plainResultTheme, resultTheme } from '../../../shared/liveWritingResultThemes.js';
import { resultThemeAssets } from '../lib/resultThemeAssets.generated';
import '../styles/LiveWritingResultThemes.css';

export default function ResultThemePreview({ id }) {
  return <Preview key={id} id={id}/>;
}

function Preview({ id }) {
  const theme = resultTheme(id);
  const assets = resultThemeAssets[id]?.web;
  const [failed, setFailed] = useState([]);
  const source = [assets?.preview, assets?.still].find(path => path && !failed.includes(path));
  const position = theme?.focal?.web.map(value => `${value * 100}%`).join(' ');
  return <div className="result-theme-preview">
    <div className="result-theme-sample">
      {source && <img src={source} alt="" style={{ objectPosition: position }}
        onError={() => setFailed(current => [...current, source])}/>}
    </div>
    {theme && <p>{theme.description}</p>}
    {!source && id !== plainResultTheme && <p>Bu web sürümünde sabit önizleme kullanılamıyor. Sade zemin gösteriliyor.</p>}
  </div>;
}
