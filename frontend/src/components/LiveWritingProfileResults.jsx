import { useState } from 'react';
import { Link } from 'react-router-dom';
import { personalResultWebPath, resultDate, resultValue, trophyLabel } from '../../../shared/liveWritingPersonalResult.ts';
import { profileTextWebPath, workshopProfileApi } from '../../../shared/liveWritingPublication.ts';
import useWorkshopView from '../lib/useWorkshopView';
import { WorkshopAwardIcon } from '../pages/LiveWritingPublic';
import '../styles/LiveWritingPublication.css';

export default function LiveWritingProfileResults({ id, owner }) {
  const [expanded, setExpanded] = useState(false);
  const [awardPage, setAwardPage] = useState(1);
  const [textPage, setTextPage] = useState(1);
  const awards = useWorkshopView(workshopProfileApi(id, 'awards', awardPage));
  const texts = useWorkshopView(workshopProfileApi(id, 'texts', textPage));
  const rows = awards.data?.items ?? [];
  const manuscripts = texts.data?.items ?? [];
  return <>
    {owner && <Link className="workshop-profile-archive" to="/notes#atolye-calismalarim">Atölye Çalışmalarım</Link>}
    {(rows.length > 0 || manuscripts.length > 0 || awardPage > 1 || textPage > 1) && <section className="live-feed-event workshop-profile">
      <h2>Kalem Ustaları</h2>
      {(rows.length > 0 || awardPage > 1) && <>
        <h3>Başarılar</h3>
        <ul className="workshop-result-list">{(expanded ? rows : rows.slice(0, 3)).map(row => <li key={`${row.event.id}:${row.title}`}>
          <details>
            <summary className="workshop-award"><WorkshopAwardIcon trophy={row.trophy}/>{row.title}</summary>
            <p className="result-meta">{row.trophy && `${trophyLabel[row.trophy]} · `}Oturum {row.event.sessionNumber ?? 1} · {resultDate(row.event.startsAt, row.event.timeZone)}</p>
            {owner && <Link to={personalResultWebPath(row.event.id)}>Kişisel sonucu ve tercihleri aç</Link>}
          </details>
        </li>)}</ul>
        <div className="workshop-list-actions">
          {!expanded && (rows.length > 3 || awards.data?.nextPage) && <button onClick={() => setExpanded(true)}>Tüm başarıları gör</button>}
          {awardPage > 1 && <button onClick={() => setAwardPage(awardPage - 1)}>Önceki başarılar</button>}
          {expanded && awards.data?.nextPage && <button onClick={() => setAwardPage(awards.data.nextPage)}>Daha eski başarılar</button>}
        </div>
      </>}
      {(manuscripts.length > 0 || textPage > 1) && <>
        <h3>Yarışma metinleri</h3>
        <ul className="workshop-result-list">{manuscripts.map(row => <li key={row.event.id}>
          <strong>{row.event.title}</strong>
          <span className="result-meta">{resultDate(row.event.startsAt, row.event.timeZone)}{row.words != null && ` · ${resultValue(row.words)} kelime`}</span>
          <p className="live-feed-prompt">{row.excerpt}{row.hasMore ? '…' : ''}</p>
          <Link to={profileTextWebPath(id, row.event.id)}>Metni oku</Link>
        </li>)}</ul>
        <div className="workshop-list-actions">
          {textPage > 1 && <button onClick={() => setTextPage(textPage - 1)}>Önceki metinler</button>}
          {texts.data?.nextPage && <button onClick={() => setTextPage(texts.data.nextPage)}>Daha eski metinler</button>}
        </div>
      </>}
    </section>}
  </>;
}
