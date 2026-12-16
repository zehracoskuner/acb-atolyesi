import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Shuffle } from "lucide-react";
import { dailyExercise, durationLabel, exerciseById, exerciseCategories, exerciseLevels, filterExercises, writingExercises } from "../../../shared/writingExercises";
import { recommendExercise, recordExerciseEncounter } from "../../../shared/exerciseRecommendations";
import { exerciseIdOf, fetchAttempts, localAttempts, readAttempt, readEncounters, saveEncounters } from "../lib/exerciseAttempts";
import ExerciseDesk from "./ExerciseDesk";
import "../styles/ExerciseWorkshop.css";

const categories = Object.entries(exerciseCategories).map(([id, name]) => ({ id, name, count: filterExercises(id).length }));
const views = [["catalog", "Katalog"], ["drafts", "Taslaklar"], ["history", "Geçmiş"]];
const metadata = exercise => `${exerciseLevels[exercise.level]} · ${durationLabel(exercise.duration)}`;
const dateLabel = date => new Date(date).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
const elapsedLabel = value => {
  const seconds = Math.floor(value / 1000);
  return seconds < 60 ? `${seconds} sn` : `${Math.floor(seconds / 60)} dk ${seconds % 60 ? `${seconds % 60} sn` : ""}`.trim();
};
const time = row => row.completedAt ?? row.editedAt;

export default function ExerciseWorkshop({ userId, visible, legacyVisible, showTools, chapters = [], onAppend, onOpenChapter, embedded = false }) {
  const [view, setView] = useState("catalog");
  const [category, setCategory] = useState("");
  const [local, setLocal] = useState([]);
  const [remote, setRemote] = useState([]);
  const [archiveStatus, setArchiveStatus] = useState("");
  const [openError, setOpenError] = useState("");
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [active, setActive] = useState(null);
  const [reload, setReload] = useState(0);
  const opening = useRef(0);
  const [daily, setDaily] = useState(() => dailyExercise(new Date()));
  const encounters = useRef(readEncounters(window.localStorage, userId));
  const root = useRef(null);
  const pool = useMemo(() => category ? filterExercises(category) : writingExercises, [category]);

  useEffect(() => {
    const update = () => setDaily(dailyExercise(new Date()));
    const timer = setInterval(update, 30000);
    window.addEventListener("focus", update);
    return () => { clearInterval(timer); window.removeEventListener("focus", update); };
  }, []);

  useEffect(() => {
    if (!visible || legacyVisible || active) return;
    let controller;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try { setLocal(localAttempts(localStorage, userId)); } catch { /* The server archive can still load. */ }
      setArchiveStatus("loading");
      void fetchAttempts(userId, signal).then(items => {
        if (signal.aborted) return;
        setRemote(items);
        setArchiveStatus("");
      }).catch(() => { if (!signal.aborted) setArchiveStatus("unavailable"); });
    };
    const onStorage = event => {
      if (!event.key || event.key.startsWith("acb:exercise:v1:")) {
        encounters.current = readEncounters(localStorage, userId);
        try { setLocal(localAttempts(localStorage, userId)); } catch { /* Keep the displayed attempts. */ }
      }
    };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("storage", onStorage);
    window.addEventListener("acb-exercise-saved", refresh);
    return () => {
      controller?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("acb-exercise-saved", refresh);
    };
  }, [userId, visible, legacyVisible, active, reload]);

  const archive = useMemo(() => {
    const pending = new Set(local.map(item => item.recordId).filter(Boolean));
    return [...local, ...remote.filter(item => !pending.has(item.recordId))].sort((a, b) => time(b) - time(a));
  }, [local, remote]);
  const drafts = archive.filter(row => row.completedAt === undefined);
  const history = archive.filter(row => row.completedAt !== undefined);

  const scrollToTop = () => {
    const chapterPanel = root.current?.closest(".cp-atelier-container");
    if (chapterPanel) chapterPanel.scrollTo(0, 0);
    else if (root.current && !root.current.closest("[hidden]")) window.scrollTo(0, 0);
  };

  const goTo = next => {
    ++opening.current;
    setLoadingRecord(false);
    setOpenError("");
    setActive(null);
    setView(next);
    scrollToTop();
  };
  const remember = history => {
    encounters.current = history;
    try { saveEncounters(localStorage, userId, history); } catch { /* Retain the in-memory history. */ }
  };
  const enter = (attempt, row, exercise, recommended) => {
    if (exercise) {
      remember(recommended || recordExerciseEncounter(encounters.current, exercise));
    }
    setActive({ key: crypto.randomUUID(), exercise, attempt, row });
    scrollToTop();
  };
  const open = async (exercise, row, recommended) => {
    const generation = ++opening.current;
    setOpenError("");
    setLoadingRecord(false);
    if (row?.local) { enter(row.local, row, exercise); return; }
    const draftId = crypto.randomUUID();
    if (!row) {
      enter({ userId, draftId, category: `atelier-${exercise.id}`, data: { title: exercise.title, content: "" },
        exercise: { richText: true }, words: 0 }, null, exercise, recommended);
      return;
    }
    setLoadingRecord(true);
    try {
      const saved = await readAttempt(userId, row);
      if (generation === opening.current) enter({ userId, draftId, ...saved, persisted: true }, null, exercise);
    } catch (error) { if (generation === opening.current) setOpenError(error.message || "Çalışma açılamadı."); }
    finally { if (generation === opening.current) setLoadingRecord(false); }
  };
  const openRow = row => void open(exerciseById(exerciseIdOf(row)), row);
  const start = exercise => {
    const existing = drafts.find(row => exerciseIdOf(row) === exercise.id);
    void open(exercise, existing);
  };
  const random = (choices, exclude) => {
    const history = encounters.current;
    const seen = [...new Set([...history.seen, ...archive.map(exerciseIdOf)])];
    const next = recommendExercise({ ...history, seen }, choices, choices === writingExercises ? undefined : category || undefined, exclude);
    if (next) void open(next.exercise, undefined, next.history);
  };
  const resume = drafts[0];
  const anotherPool = category && active?.exercise?.category !== category ? writingExercises : pool;

  return <div className="wx-workshop" ref={root} hidden={legacyVisible}>
    {active ? <ExerciseDesk key={active.key} userId={userId} exercise={active.exercise} initial={active.attempt} visible={visible && !legacyVisible}
      sourceRow={active.row} chapters={chapters} onAppend={onAppend} onOpenChapter={onOpenChapter}
      onBack={() => goTo(view)} onFresh={active.exercise ? () => void open(active.exercise) : undefined}
      onAnother={active.exercise && anotherPool.length > 1 ? () => random(anotherPool, active.exercise.id) : undefined} />
      : <>
        <header className="wx-heading">
          {embedded ? <h2>Yazı Atölyesi</h2> : <h1>Yazı Atölyesi</h1>}
          {showTools && <button type="button" className="wx-text-button" onClick={showTools}>Yazı araçları ve serbest taslak</button>}
        </header>
        <nav className="wx-nav" aria-label="Yazı Atölyesi">
          {views.map(([id, label]) => <button type="button" key={id} className="wx-nav-item" aria-current={view === id ? "page" : undefined}
            onClick={() => goTo(id)}>{label}</button>)}
        </nav>
        {archiveStatus === "unavailable" && <div className="wx-subtle wx-actions" role="status">
          Hesap arşivine ulaşılamadı. Bu tarayıcıdaki çalışmalar erişilebilir.
          <button type="button" className="wx-text-button" onClick={() => setReload(value => value + 1)}>Tekrar dene</button>
        </div>}
        {openError && <p className="wx-error" role="alert">{openError}</p>}
        {loadingRecord && <p className="wx-subtle" role="status">Çalışma açılıyor…</p>}
        {view === "catalog" ? <>
          {!category && <div className="wx-quick">
            <div className="wx-daily">
              <h2>Günlük egzersiz</h2>
              <button type="button" className="wx-daily-title" onClick={() => start(daily)}>{daily.title} <ArrowRight size={17} aria-hidden="true" /></button>
              <p className="wx-meta">{exerciseCategories[daily.category]} · {metadata(daily)}</p>
            </div>
            <div className="wx-quick-actions">
              <button type="button" className="wx-button" onClick={() => random(writingExercises)}><Shuffle aria-hidden="true" size={16} /> Rastgele egzersiz</button>
              {resume && <button type="button" className="wx-resume" onClick={() => openRow(resume)}>
                <strong>Taslağa devam et</strong><span>{resume.title} <ArrowRight aria-hidden="true" size={15} /></span>
              </button>}
            </div>
          </div>}
          <div className="wx-catalog">
            <aside className="wx-categories">
              <h2>Kategoriler</h2>
              <div className="wx-category-list">
                <button type="button" aria-pressed={!category} onClick={() => setCategory("")}>Tüm egzersizler <span>{writingExercises.length}</span></button>
                {categories.map(({ id, name, count }) => <button type="button" key={id}
                  aria-pressed={category === id} onClick={() => setCategory(id)}>{name}<span>{count}</span></button>)}
              </div>
            </aside>
            <section className="wx-catalog-main" aria-labelledby="wx-list-title">
              <header className="wx-list-head">
                <h2 id="wx-list-title">{category ? exerciseCategories[category] : "Tüm egzersizler"}</h2>
                {category && <button type="button" className="wx-text-button" onClick={() => random(pool)}>
                  <Shuffle size={16} aria-hidden="true" /> Bu kategoriden rastgele
                </button>}
              </header>
              <ul className="wx-exercises">
                {pool.map(exercise => <li key={exercise.id}>
                  <button type="button" className="wx-exercise-row" onClick={() => start(exercise)}>
                    <span><strong>{exercise.title}</strong><span className="wx-meta">{metadata(exercise)}</span></span>
                    <ArrowRight aria-hidden="true" size={16} />
                  </button>
                </li>)}
              </ul>
            </section>
          </div>
        </> : <section className="wx-archive" aria-label={view === "drafts" ? "Taslaklar" : "Geçmiş"}>
          {archiveStatus === "loading" && <p className="wx-subtle" role="status">Hesap arşivi yükleniyor…</p>}
          {view === "drafts" && showTools && <button type="button" className="wx-text-button" onClick={showTools}>Bu eserin serbest taslağını aç</button>}
          {(view === "drafts" ? drafts : history).length === 0 && archiveStatus !== "loading" &&
            <p className="wx-subtle">{view === "drafts" ? "Henüz yarım kalan egzersiz yok." : "Henüz tamamlanan egzersiz yok."}</p>}
          <ul>
            {(view === "drafts" ? drafts : history).map(row => {
              const exercise = exerciseById(exerciseIdOf(row));
              return <li key={row.key || row.recordId} className="wx-archive-row">
                <button type="button" className="wx-exercise-row" onClick={() => openRow(row)}>
                  <span><strong>{row.title}</strong><span className="wx-meta">
                    {[exercise && exerciseCategories[exercise.category], dateLabel(time(row)), `${row.words} kelime`,
                      row.elapsedMs !== undefined && elapsedLabel(row.elapsedMs), row.local && "Bu tarayıcı"].filter(Boolean).join(" · ")}
                  </span></span><ArrowRight aria-hidden="true" size={16} />
                </button>
                {view === "history" && exercise && <button type="button" className="wx-text-button" onClick={() => void open(exercise)}>Yeniden çalış</button>}
              </li>;
            })}
          </ul>
        </section>}
      </>}
  </div>;
}
