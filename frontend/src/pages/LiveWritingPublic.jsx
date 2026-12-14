import { Link, useParams } from 'react-router-dom';
import { Award, Trophy } from 'lucide-react';
import { placementLabel, resultDate, trophyLabel } from '../../../shared/liveWritingPersonalResult.ts';
import { officialResultsApi, officialTextApi, officialTextWebPath, officialWebPath, profileTextApi,
  workshopProseParagraphs } from '../../../shared/liveWritingPublication.ts';
import useWorkshopView from '../lib/useWorkshopView';
import { ResultLayout } from '../components/LiveWritingResult';
import '../styles/LiveWritingPersonalResult.css';
import '../styles/LiveWritingPublication.css';

export function PublishedWorkshopText({ title, text }) {
  return <article className="result-sheet workshop-manuscript">
    {title && <h2>{title}</h2>}
    {workshopProseParagraphs(text).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
  </article>;
}

export function WorkshopReadStatus({ error, reload }) {
  return error ? <section className="result-sheet" role="alert">
    <p>{error.status === 404 ? 'Bu içerik şu anda erişilebilir değil.' : 'İçerik doğrulanamadı.'}</p>
    <button onClick={reload}>Yeniden dene</button>
  </section> : <p role="status">İçerik doğrulanıyor…</p>;
}

export function WorkshopAwardIcon({ trophy }) {
  const Icon = trophy ? Trophy : Award;
  return <Icon className={trophy ? `workshop-award-icon workshop-award-${trophy}` : 'workshop-award-icon'} size={17} aria-hidden="true"/>;
}

export default function LiveWritingPublic() {
  const { id, profile, ref } = useParams();
  const reading = !!(profile || ref);
  const view = useWorkshopView(profile ? profileTextApi(profile, id) : ref ? officialTextApi(id, ref) : officialResultsApi(id));
  const result = view.data;
  return <ResultLayout>
    {reading && <nav aria-label="Yarışma metni"><Link to={profile ? `/profile/${encodeURIComponent(profile)}` : officialWebPath(id)}>
      {profile ? '← Profile dön' : '← Resmî sonuçlara dön'}</Link></nav>}
    {!result ? <WorkshopReadStatus {...view}/> : <>
      <header className="result-sheet">
        <h1>{result.event.title}</h1>
        <p className="result-meta">{resultDate(result.event.startsAt, result.event.timeZone)}</p>
        {reading && !profile && <p>{result.author?.username ?? 'Anonim yazar'}</p>}
      </header>
      {reading ? <PublishedWorkshopText text={result.text}/> : <>
        {result.sessions.length > 1 || !result.version ? <nav className="result-sheet" aria-label="Yayımlanan oturumlar">
          <h2>Yayımlanan oturumlar</h2>
          <ul className="workshop-result-list">{result.sessions.map(event => <li key={event.id}>
            <Link to={officialWebPath(event.id)} aria-current={event.id === id ? 'page' : undefined}>Oturum {event.number}</Link>
            <span className="result-meta">{resultDate(event.startsAt, event.timeZone)}</span>
          </li>)}</ul>
        </nav> : null}
        {result.version ? <h2>Resmî yarışma sonuçları</h2> : <p>Bu oturumun resmî sonuçları henüz yayımlanmadı.</p>}
        {result.withoutTrophy && <p>Bu oturum kupasız tamamlandı.</p>}
        {result.groups.map(group => <section className="result-sheet" key={group.number}>
          <h3>{result.event.tournament ? 'Birincilik' : `Grup ${group.number}`}</h3>
          <ul className="workshop-result-list">{group.items.map((entry, index) => <li key={entry.ref ?? index}>
            {entry.rank != null && <strong>{placementLabel({ place: entry.rank, group: group.number, showGroup: false, tied: entry.tied })}</strong>}
            {entry.message ? <span className="result-meta">{entry.message}</span> : <>
              <span>{entry.author?.username ?? 'Anonim yazar'}</span>
              {entry.trophy && <span className="workshop-award"><WorkshopAwardIcon trophy={entry.trophy}/>{trophyLabel[entry.trophy]}</span>}
              <Link to={officialTextWebPath(id, entry.ref)}>Metni oku<span className="result-visually-hidden"> · {result.event.tournament ? 'Birincilik' : `Grup ${group.number}`}{entry.rank != null && `, ${entry.rank}. sıra`}</span></Link>
            </>}
          </li>)}</ul>
        </section>)}
      </>}
    </>}
  </ResultLayout>;
}
