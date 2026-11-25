import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight, BookOpen, Feather } from "lucide-react";
import { Link } from "react-router-dom";
import { apiGet } from "../lib/api";
import { LogCard } from "./feed/FeedCards";
import "../styles/CharactersOnlineTab.css";
import "../styles/CharacterPortraitRing.css";

const CharacterApplications = lazy(() => import("../pages/CharacterApplications"));
const path = "/public/characters-online";

function useCharacterPage(endpoint) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let current = true;
    apiGet(`${endpoint}?page=${page}`).then(data => {
      if (current) setResult({ page, retry, data });
    }).catch(() => { if (current) setResult({ page, retry, error: true }); });
    return () => { current = false; };
  }, [endpoint, page, retry]);

  const current = result?.page === page && result.retry === retry ? result : null;
  return { current, page, setPage, retry: () => setRetry(value => value + 1) };
}

function Pages({ page, setPage, current, label }) {
  if (!current?.data || (page === 1 && !current.data.hasMore)) return null;
  return <div className="online-pagination" role="group" aria-label={label}>
    <button type="button" className="explore-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Önceki</button>
    <button type="button" className="explore-button" disabled={!current.data.hasMore} onClick={() => setPage(page + 1)}>Sonraki</button>
  </div>;
}

function CharacterJournal() {
  const feed = useCharacterPage(`${path}/logs`);
  const { current } = feed;
  return <section className="online-journal" aria-labelledby="online-journal-title">
    <h3 id="online-journal-title">Karakter Günlüğü</h3>
    {!current ? <p role="status">Günlük yükleniyor…</p> : current.error
      ? <div className="online-journal-empty" role="alert"><p>Günlük yüklenemedi.</p>
        <button type="button" className="explore-button" onClick={feed.retry}>Yeniden dene</button></div>
      : current.data.items.length ? <div className="workshop-feed workshop-feed-stream online-journal-stream">
        {current.data.items.map(item => <LogCard key={item._id} item={item} />)}
      </div> : <div className="online-journal-empty">
        <span className="online-journal-icon"><Feather size={23} aria-hidden="true" /></span>
        <h4>Henüz günlük paylaşımı yok.</h4>
        <p>Karakterlerin herkese açık günlük paylaşımları burada görünecek.</p>
      </div>}
    <Pages {...feed} label="Günlük sayfaları" />
  </section>;
}

function CharacterCard({ character }) {
  const [failedAvatar, setFailedAvatar] = useState(null);
  const initials = character.name.trim().split(/\s+/).slice(0, 2)
    .map(word => Array.from(word)[0]).join("").toLocaleUpperCase("tr");
  return <article className="online-character-card">
    <Link className="online-character-profile" to={`/profile/${encodeURIComponent(character.username || character.id)}`}>
      <span className="online-character-portrait character-portrait-ring character-portrait-sparkles" aria-hidden="true">
        {character.avatarUrl && failedAvatar !== character.avatarUrl
          ? <img src={character.avatarUrl} alt="" loading="lazy" onError={() => setFailedAvatar(character.avatarUrl)} />
          : initials || "?"}
      </span>
      <div><h4>{character.name}</h4><small className="character-portrait-label">Kurgusal karakter</small></div>
      <ArrowUpRight size={16} aria-hidden="true" />
    </Link>
    {character.work && <Link className="online-character-work" to={`/story/${character.work._id}`}>
      <BookOpen size={14} aria-hidden="true" />{character.work.title}
    </Link>}
  </article>;
}

function CharacterDirectory({ applying, onApplications }) {
  const directory = useCharacterPage(path);
  const { current } = directory;
  return <aside className="online-directory" aria-labelledby="online-directory-title">
    <h3 id="online-directory-title">Karakterler</h3>
    {!current ? <p role="status">Karakterler yükleniyor…</p> : current.error ? <div role="alert">
      <p>Karakterler yüklenemedi.</p><button type="button" className="explore-button" onClick={directory.retry}>Yeniden dene</button>
    </div> : current.data.items.length ? <div className="online-character-list">
      {current.data.items.map(character => <CharacterCard key={character.id} character={character} />)}
    </div> : <p>Bu sayfada henüz karakter yok.</p>}
    <Pages {...directory} label="Karakter sayfaları" />
    {!applying && <button type="button" className="explore-button online-apply" onClick={onApplications}>Başvurularım ve yeni başvuru</button>}
  </aside>;
}

export default function CharactersOnlineTab({ canApply, showApplications, onApplications }) {
  const applying = canApply && showApplications;
  return <div className="explore-character-tab">
    {applying ? <div className="online-applications">
      <button type="button" className="explore-button" onClick={onApplications}><ArrowLeft size={15} aria-hidden="true" /> Günlüğe dön</button>
      <Suspense fallback={<p role="status">Başvurular yükleniyor…</p>}><CharacterApplications /></Suspense>
    </div> : <CharacterJournal />}
    <CharacterDirectory applying={applying} onApplications={onApplications} />
  </div>;
}
