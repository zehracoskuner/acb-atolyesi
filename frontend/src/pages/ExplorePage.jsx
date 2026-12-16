import { useMembership } from "../lib/membershipContext";
// src/pages/ExplorePage.jsx
import { useState, useEffect, useRef, useId } from "react";
import { Link, useSearchParams } from "react-router-dom";
import TopBar from "../components/TopBar";
import Footer from "../components/Footer";
import { Search, ArrowLeft, ArrowRight, BookOpen, PenLine, X } from "lucide-react";
import "../styles/ExplorePage.css";
import "../styles/SpotlightHero.css";
import "../styles/ExploreNightLibrary.css";
import { apiGet } from "../lib/api";
import WorkshopFeed from "../components/feed/WorkshopFeed";
import { Avatar } from "../components/feed/FeedCards";
import { timeAgo } from "../components/feed/feedPresentation";
import useSpotlight from "../hooks/useSpotlight";
import CharactersOnlineTab from "../components/CharactersOnlineTab";
import { EXPLORE_PATH } from "../lib/routes";

const exploreTabs = [["explore", "Keşfet"], ["feed", "Akış"], ["characters", "Karakterler Çevrimiçi"]];

function WorkCover({ work }) {
  const [failedSource, setFailedSource] = useState(null);
  return <div className="explore-cover">
    {work.coverImage && failedSource !== work.coverImage
      ? <img src={work.coverImage} alt={`${work.title} eserinin kapağı`} loading="lazy" onError={() => setFailedSource(work.coverImage)} />
      : <div className="explore-cover-fallback"><BookOpen size={26} aria-hidden="true" /><span>{work.title || "İsimsiz eser"}</span><small>ACB ATÖLYESİ</small></div>}
  </div>;
}

function WorkAuthor({ work }) {
  const author = work.isAnonymous ? "Anonim Yazar" : work.author?.kullaniciAdi || work.author?.username || "Yazar";
  return !work.isAnonymous && work.author?._id
    ? <Link className="explore-author" to={`/profile/${work.author._id}`}>{author}</Link>
    : <span className="explore-author">{author}</span>;
}

export function SpotlightHero({ work, isLoggedIn, onDiscover, onJoin, showJoin }) {
  const genres = work?.universe?.genres || [];
  return <section className={`reading-invitation${work ? " has-spotlight" : ""}`} aria-labelledby="explore-title">
    <header className="reading-invitation-header">
      <div><p className="explore-eyebrow">ACB ATÖLYESİ · KEŞFET</p><h1 id="explore-title" data-tour="kesfet-baslik">Bambaşka evrenlerle tanış.<span> Sana hitap eden kitapları keşfet.</span></h1></div>
      <div className="reading-invitation-actions"><button onClick={onDiscover}>Hikâyeleri keşfet <ArrowRight size={15} aria-hidden="true" /></button>{isLoggedIn ? <Link to="/studio">Atölyeme git</Link> : showJoin && <button onClick={onJoin}>Aramıza katıl</button>}</div>
    </header>
    {work ? <article className="reading-spotlight" aria-labelledby="spotlight-work-title">
      <div className="spotlight-stage">
        <span className="spotlight-stage-label">ATÖLYENİN IŞIĞINDA</span>
        <span className="spotlight-beam" aria-hidden="true" />
        <span className="spotlight-halo" aria-hidden="true" />
        <Link className="spotlight-book" to={`/story/${work._id}`} aria-label={`${work.title}: eseri incele`}><WorkCover work={work} /></Link>
        <span className="spotlight-stage-caption">Bir kapak. Başka bir dünya.</span>
      </div>
      <div className="spotlight-story">
        <p className="spotlight-kicker"><span aria-hidden="true" />ŞİMDİ IŞIKLAR ONDA</p>
        <h2 id="spotlight-work-title"><Link to={`/story/${work._id}`}>{work.title || "İsimsiz eser"}</Link></h2>
        <WorkAuthor work={work} />
        <div className="spotlight-book-details">{genres.slice(0, 2).map(genre => <span key={genre}>{genre}</span>)}{work.chapterCount > 0 && <span>{work.chapterCount} bölüm</span>}</div>
        <p className="spotlight-description">{work.description || work.preface || "Bazı dünyalara bir cümleyle girilir. Bu hikâyenin ilk sayfasında seni ne bekliyor?"}</p>
        <div className="spotlight-story-actions"><Link className="spotlight-read" to={isLoggedIn ? `/read/${work._id}` : `/story/${work._id}`}><BookOpen size={17} aria-hidden="true" />{isLoggedIn ? "Okumaya başla" : "Hikâyeyi keşfet"}<ArrowRight size={18} aria-hidden="true" /></Link>{isLoggedIn && <Link className="spotlight-details" to={`/story/${work._id}`}>Eseri incele</Link>}</div>
        <p className="spotlight-postscript">Dışarıdaki dünya biraz bekleyebilir.</p>
      </div>
    </article> : <div className="reading-invitation-empty"><BookOpen size={30} aria-hidden="true" /><p>Her hikâye, başka bir dünyaya açılan kapı.</p><span>Yeni kalemleri keşfet, sevdiğin hikâyelere eşlik et.</span></div>}
  </section>;
}

export function ExploreWorkCard({ work, featured = false }) {
  const genres = work.universe?.genres || [];
  const age = Date.now() - new Date(work.updatedAt).getTime();
  const recentlyUpdated = age >= 0 && age < 7 * 86400000;
  return <article className={`explore-work-card${featured ? " explore-work-featured" : ""}`}>
    <Link to={`/story/${work._id}`} className="explore-cover-link" aria-label={`${work.title}: eseri incele`}><WorkCover work={work} /></Link>
    <div className="explore-work-content">
      {featured && <p className="explore-eyebrow">YAKINDAN BAK</p>}
      <h3><Link to={`/story/${work._id}`}>{work.title || "İsimsiz eser"}</Link></h3>
      <WorkAuthor work={work} />
      {genres.length > 0 && <div className="explore-tags">{genres.slice(0, 2).map(g => <span key={g}>{g}</span>)}</div>}
      {(work.description || work.preface) && <p className="explore-description">{work.description || work.preface}</p>}
      {recentlyUpdated && <p className="explore-activity"><span aria-hidden="true" />Bu hafta güncellendi</p>}
      <div className="explore-card-bottom">
        {work.chapterCount != null && <small>{work.chapterCount} bölüm</small>}
        <Link to={`/story/${work._id}`} aria-label={`${work.title}: eseri incele`}>Eseri incele <ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
    </div>
  </article>;
}

export function DiscoveryShelf({ works, voices = [] }) {
  const shelfId = useId();
  const shelfRef = useRef(null);
  const [showAll, setShowAll] = useState(false);
  const [edges, setEdges] = useState({ start: true, end: true });

  useEffect(() => {
    const shelf = shelfRef.current;
    if (!shelf) return;
    const measure = () => setEdges({ start: shelf.scrollLeft <= 1, end: shelf.scrollLeft + shelf.clientWidth >= shelf.scrollWidth - 1 });
    measure();
    shelf.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(shelf);
    return () => { shelf.removeEventListener("scroll", measure); observer.disconnect(); };
  }, [works, showAll]);

  function move(direction) {
    const shelf = shelfRef.current;
    if (!shelf) return;
    const card = shelf.firstElementChild;
    const step = card ? card.getBoundingClientRect().width + parseFloat(getComputedStyle(shelf).columnGap || 0) : shelf.clientWidth;
    shelf.scrollBy({ left: direction * step, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  return <>
    <div className="explore-shelf-toolbar">
      <div><h3>Atölyenin kitaplığı</h3><p>{works.length} kitap · {showAll ? "Bütün kitaplar bir arada." : "Yeni bir hikâye için rafı kaydır."}</p></div>
      <div className="explore-shelf-actions">
        <button type="button" className="explore-button" aria-controls={shelfId} aria-pressed={showAll} onClick={() => setShowAll(value => !value)}>{showAll ? "Raf görünümü" : "Hepsini göster"}</button>
        {!showAll && <>
          <button type="button" className="explore-shelf-arrow" aria-label="Önceki kitaplar" aria-controls={shelfId} disabled={edges.start} onClick={() => move(-1)}><ArrowLeft size={18} aria-hidden="true" /></button>
          <button type="button" className="explore-shelf-arrow" aria-label="Sonraki kitaplar" aria-controls={shelfId} disabled={edges.end} onClick={() => move(1)}><ArrowRight size={18} aria-hidden="true" /></button>
        </>}
      </div>
    </div>
    <div id={shelfId} ref={shelfRef} className={`explore-book-shelf${showAll ? " explore-book-shelf-expanded" : ""}`} role="region" aria-label="Atölyenin kitaplığı" tabIndex={showAll ? undefined : 0}>
      {works.map(work => <ExploreWorkCard key={work._id} work={work} />)}
    </div>
    {voices.length > 0 && <section className="explore-voices" aria-labelledby="explore-voices-title">
      <div className="explore-voices-heading"><p className="explore-eyebrow">SATIR ARASINDA BULUŞALIM</p><h2 id="explore-voices-title">Atölyeden sesler</h2><p>Günlüklerden, yazanların kendi sesiyle.</p></div>
      <div className="explore-voice-grid">{voices.slice(0, 3).map(log => <figure key={log._id}>
        <blockquote>{log.content}</blockquote>
        <figcaption><Avatar user={log.author} size={28} /><div>{log.author?._id ? <Link to={`/profile/${log.author._id}`}>{log.author.kullaniciAdi || "Yazar"}</Link> : <span>Bir atölye üyesi</span>}<small>Günlüğünden · {timeAgo(log.createdAt)}</small></div></figcaption>
      </figure>)}</div>
    </section>}
  </>;
}

function ResultState({ title, children, action, label }) {
  return <div className="explore-state" role="status"><BookOpen size={28} aria-hidden="true" /><h3>{title}</h3>{children && <p>{children}</p>}{action && <button className="explore-button" onClick={action}>{label}</button>}</div>;
}

function AccountResults({ items }) {
  return <div className="explore-writers">{items.map(user => {
    const character = user.fictionalCharacter;
    return <Link to={`/profile/${user._id}`} className="explore-writer" key={user._id}>
      <Avatar user={character ? { ...user, displayName: character.name } : user} size={42} fictional={!!character} />
      <div className="explore-writer-details">
        <h3>{character?.name || user.kullaniciAdi || user.username}</h3>
        {character ? <>
          <p>@{user.kullaniciAdi}</p>
          <small className="character-portrait-label">Kurgusal karakter</small>
          {character.work && <p>{character.work.title}</p>}
        </> : user.bio && <p>{user.bio}</p>}
      </div>
      <ArrowRight size={18} aria-hidden="true" />
    </Link>;
  })}</div>;
}

const searchTabs = [["all", "Tümü"], ["works", "Eserler"], ["users", "Kişiler"], ["characters", "Karakterler"]];
const emptyResults = { works: [], users: [], characters: [], loading: true, errors: {} };

export default function ExplorePage() {
  const { status, requireMember } = useMembership();
  const isLoggedIn = status === "authenticated";
  const [query, setQuery] = useState("");
  const [genre, setGenre] = useState("all");
  const [genres, setGenres] = useState([]);
  const [genreError, setGenreError] = useState(false);
  const [genreRetry, setGenreRetry] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [params, setParams] = useSearchParams();
  const view = params.get("view");
  const mode = view === "characters" || (view === "feed" && isLoggedIn) ? view : "explore";
  function setMode(value) {
    if (value === "feed" && !isLoggedIn) return requireMember(`${EXPLORE_PATH}?view=feed`);
    if (value !== "explore") setQuery("");
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (value === "explore") next.delete("view");
      else next.set("view", value);
      next.delete("application");
      return next;
    });
  }
  const showApplications = params.get("application") === "1";
  function toggleApplications() {
    if (!isLoggedIn) return requireMember(`${EXPLORE_PATH}?view=characters&application=1`);
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (showApplications) next.delete("application");
      else next.set("application", "1");
      return next;
    });
  }
  const [searchTab, setSearchTab] = useState("all");
  const [retry, setRetry] = useState(0);
  const [results, setResults] = useState(emptyResults);
  const searchRevision = useRef(0);
  const dailyWork = useSpotlight(mode === "explore");
  const [voices, setVoices] = useState([]);
  const searchRef = useRef(null);
  const focusDiscoverySearch = useRef(false);
  const listRef = useRef(null);
  const term = query.trim();
  const searching = term.length >= 2;
  const showSearchHelp = mode === "explore" && term.length === 1;

  useEffect(() => {
    document.title = `${mode === "feed" ? "Akış" : mode === "characters" ? "Karakterler Çevrimiçi" : "Keşfet"} · ACB Atölyesi`;
    if (mode === "explore" && focusDiscoverySearch.current) {
      focusDiscoverySearch.current = false;
      searchRef.current?.focus();
    }
  }, [mode]);
  useEffect(() => {
    if (mode !== "explore") return;
    let current = true;
    apiGet("/feed/top-logs").then(res => {
      if (current) setVoices((res.items || []).filter(log => log.visibility === "public" && log.content?.trim()));
    }).catch(() => {});
    return () => { current = false; };
  }, [mode]);
  useEffect(() => {
    if (mode !== "explore") return;
    let current = true;
    setGenreError(false);
    apiGet("/works/genres").then(res => {
      if (!current) return;
      const used = (res.genres || []).filter(g => g.count > 0);
      setGenres(used.length ? used : res.genres || []);
    }).catch(() => { if (current) setGenreError(true); });
    return () => { current = false; };
  }, [genreRetry, mode]);

  // Ignore late responses when the query/filter changes or the page unmounts.
  useEffect(() => {
    const requests = searchRevision;
    const revision = ++requests.current;
    let current = true;
    if (mode !== "explore") return;
    setResults(emptyResults);
    const timer = setTimeout(async () => {
      if (!searching) {
        try {
          const params = new URLSearchParams({ limit: "20" });
          if (genre !== "all") params.set("genres", genre);
          const res = await apiGet(`/feed/discover?${params}`);
          if (current) {
            setResults({ ...emptyResults, works: res.works || [], loading: false });
          }
        } catch {
          if (current) setResults({ ...emptyResults, loading: false, errors: { works: true } });
        }
      } else {
        const params = new URLSearchParams({ q: term });
        if (genre !== "all") params.set("genre", genre);
        const [works, accounts] = await Promise.allSettled([
          apiGet(`/search/works?${params}`),
          apiGet(`/search/users?q=${encodeURIComponent(term)}&scope=all`),
        ]);
        if (current) setResults({
          works: works.value?.items || [], users: accounts.value?.items || [], characters: accounts.value?.characters || [], loading: false,
          characterPagination: accounts.value?.characterPagination,
          errors: { works: works.status === "rejected", users: accounts.status === "rejected", characters: accounts.status === "rejected" },
        });
      }
    }, searching ? 350 : 0);
    return () => {
      current = false;
      if (requests.current === revision) requests.current++;
      clearTimeout(timer);
    };
  }, [term, genre, searching, retry, mode]);

  async function loadMoreCharacters() {
    const revision = searchRevision.current;
    const page = results.characterPagination.page + 1;
    setResults(current => ({ ...current, loadingCharacters: true, characterPageError: false }));
    try {
      const response = await apiGet(`/search/users?scope=characters&q=${encodeURIComponent(term)}&page=${page}`);
      if (searchRevision.current !== revision) return;
      setResults(current => {
        const characters = new Map([...current.characters, ...response.items].map(item => [item._id, item]));
        return { ...current, characters: [...characters.values()], characterPagination: response.pagination, loadingCharacters: false };
      });
    } catch {
      if (searchRevision.current === revision) setResults(current => ({ ...current, loadingCharacters: false, characterPageError: true }));
    }
  }

  function clearFilters() { setQuery(""); setGenre("all"); searchRef.current?.focus(); }
  function discover() { listRef.current?.scrollIntoView({ block: "start" }); listRef.current?.focus(); }
  function discoverFromFeed() {
    focusDiscoverySearch.current = true;
    setMode("explore");
  }
  const visibleGenres = expanded ? genres : genres.slice(0, 5);
  const selectedHidden = !expanded && genre !== "all" && !visibleGenres.some(g => g.genre === genre);
  const worksVisible = mode === "explore";
  const editorial = !searching && genre === "all";
  const selectedResults = searchTabs.slice(1).filter(([value]) => searchTab === "all" || searchTab === value);
  const hasSearchResults = selectedResults.some(([value]) => results[value].length || results.errors[value]);
  const moreCharacters = results.characterPagination && results.characterPagination.page < results.characterPagination.totalPages;
  const workGrid = <div className="explore-work-grid explore-results-grid">{results.works.map(work => <ExploreWorkCard key={work._id} work={work} />)}</div>;
  const retryResults = () => setRetry(value => value + 1);
  const footer = <Footer style={{ color: "var(--explore-footer, #64748b)" }} />;

  return <div className={`explore-page${status === "guest" ? " explore-page-guest" : ""}`}>
    <TopBar />
    <main className="explore-shell" data-tour={worksVisible && !results.loading ? "tour-page-ready" : undefined}>
      <div className="explore-tabs explore-primary-tabs" role="group" aria-label="İçerik görünümü">
        {exploreTabs.map(([value, label]) => <button type="button" key={value}
          aria-pressed={mode === value} onClick={() => setMode(value)}>
          {label}{value === "characters" && <> <span className="explore-beta">Beta</span></>}
        </button>)}
      </div>
      {worksVisible && <SpotlightHero work={dailyWork} isLoggedIn={isLoggedIn} onDiscover={discover} onJoin={() => requireMember()} showJoin={status === "guest"} />}

      <section className={worksVisible ? "explore-catalog" : "explore-catalog explore-catalog-compact"} id="explore-works" ref={listRef} tabIndex={-1}
        aria-label={worksVisible ? "Eser kataloğu" : mode === "feed" ? "Akış" : undefined}
        aria-labelledby={mode === "characters" ? "explore-list-title" : undefined}>
        {mode === "characters" && <div className="explore-catalog-head">
          <h2 id="explore-list-title">Karakterler Çevrimiçi <span className="explore-beta">Beta</span></h2>
        </div>}
        {worksVisible && <div className="explore-catalog-head">
          <div className="explore-search"><Search size={20} aria-hidden="true" /><input ref={searchRef} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Eser, kişi veya karakter ara…" aria-label="Eser, kişi veya karakter ara" aria-describedby={showSearchHelp ? "explore-search-help" : undefined} />{query && <button onClick={() => { setQuery(""); searchRef.current?.focus(); }} aria-label="Aramayı temizle"><X size={18} aria-hidden="true" /></button>}</div>
        </div>}
        {showSearchHelp && <p className="explore-search-help" id="explore-search-help">Aramak için en az 2 karakter yaz.</p>}
        {worksVisible && (!searching || searchTab === "all" || searchTab === "works") && <div className="explore-filters" role="group" aria-label="Tür filtresi" data-tour="kesfet-filtre">
          <button aria-pressed={genre === "all"} onClick={() => setGenre("all")}>Tümü</button>
          {visibleGenres.map(g => <button key={g.genre} aria-pressed={genre === g.genre} onClick={() => setGenre(genre === g.genre ? "all" : g.genre)}>{g.genre}</button>)}
          {selectedHidden && <button aria-pressed="true" onClick={() => setGenre("all")}>{genre} <X size={13} aria-hidden="true" /></button>}
          {genres.length > 5 && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Daha az tür" : `Diğer türler (${genres.length - 5})`}</button>}
          {genreError && <button onClick={() => setGenreRetry(v => v + 1)}>Türler yüklenemedi · Tekrar dene</button>}
        </div>}
        {worksVisible && (query || genre !== "all") && <div className="explore-filter-summary"><span>{genre !== "all" ? `Tür: ${genre}` : "Tüm türler"}{searching ? ` · “${term}”` : ""}</span><button onClick={clearFilters}>Arama ve filtreleri temizle <X size={14} aria-hidden="true" /></button></div>}

        {searching && worksVisible && <div className="explore-tabs" role="group" aria-label="Arama sonuç türü">
          {searchTabs.map(([value, label]) => <button type="button" key={value} aria-pressed={searchTab === value} onClick={() => setSearchTab(value)}>{label}</button>)}
        </div>}
        {mode === "characters" ? <CharactersOnlineTab canApply={isLoggedIn} showApplications={showApplications} onApplications={toggleApplications} /> : worksVisible ? <div aria-busy={results.loading}>
          {results.loading ? <ResultState title={searching ? "Arama sonuçları yükleniyor…" : "Hikâyeler yükleniyor…"} />
            : searching ? hasSearchResults ? selectedResults.map(([value, label]) => {
              if (!results[value].length && !results.errors[value]) return null;
              return <div className="explore-result-group" key={value}>
                {searchTab === "all" && <h3>{label}</h3>}
                {results.errors[value] ? <ResultState title="Şu an sonuçları getiremiyoruz." action={retryResults} label="Yeniden dene" />
                  : value === "works" ? workGrid : <AccountResults items={results[value]} />}
                {value === "characters" && moreCharacters && <div className="explore-result-more">
                  {results.characterPageError && <p role="alert">Diğer karakterler yüklenemedi.</p>}
                  <button type="button" className="explore-button" disabled={results.loadingCharacters} onClick={loadMoreCharacters}>
                    {results.loadingCharacters ? "Yükleniyor…" : results.characterPageError ? "Yeniden dene" : "Daha fazla karakter"}
                  </button>
                </div>}
              </div>;
            }) : <ResultState title="Aramana uygun sonuç bulunamadı." action={clearFilters} label="Arama ve filtreleri temizle">Başka bir arama sözcüğü deneyebilirsin.</ResultState>
            : results.errors.works ? <ResultState title="Şu an sonuçları getiremiyoruz." action={retryResults} label="Yeniden dene">Bir bağlantı sorunu oluştu. Lütfen yeniden dene.</ResultState>
            : results.works.length ? editorial ? <DiscoveryShelf works={results.works} voices={voices} /> : workGrid
            : <ResultState title={editorial ? "Henüz yayınlanmış eser yok." : "Bu seçimle eşleşen eser yok."} action={editorial ? undefined : clearFilters} label="Arama ve filtreleri temizle">{editorial ? "Yeni hikâyeler yayınlandığında burada yerlerini alacak." : "Başka bir tür veya arama sözcüğü deneyebilirsin."}</ResultState>}
        </div> : <WorkshopFeed onDiscover={discoverFromFeed} />}
      </section>

      {mode !== "characters" && <section className="explore-workshop" aria-labelledby="explore-workshop-title"><PenLine size={28} aria-hidden="true" /><div><p className="explore-eyebrow">{status === "guest" ? "OKURLARA VE YAZARLARA AÇIK" : ""}</p><h2 id="explore-workshop-title">Kendi sesinle yaz. Gelişimini gör.</h2><p>{status === "guest" ? "Yeni hikâyeler keşfet, sevdiğin kalemlerin yolculuğuna eşlik et. Yazmak istersen bölümlerini, evren ve karakter notlarını bir arada tut; AI geri bildirimiyle metnine kendi sesini koruyarak yeniden bak." : "Bölümlerini yaz, evren ve karakter notlarını bir arada tut. AI geri bildirimiyle metnine yeniden bak; hangi önerilerin sesine uyacağına sen karar ver."}</p></div>{isLoggedIn ? <Link className="explore-button" to="/studio">Atölyeme git <ArrowRight size={16} aria-hidden="true" /></Link> : status === "guest" && <button className="explore-button" onClick={() => requireMember("/studio")}>Atölyeye katıl</button>}</section>}
    </main>
    {status === "guest" ? <footer className="explore-guest-footer">{footer}</footer> : footer}
  </div>;
}
