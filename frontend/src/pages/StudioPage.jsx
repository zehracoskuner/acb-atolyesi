import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BookOpen, Feather, Plus } from "lucide-react";
import TopBar from "../components/TopBar";
import { apiGet, apiDelete } from "../lib/api";
import { useSession } from "../lib/session";
import CreateWorkModal from "../components/CreateWorkModal";
import EditWorkModal from "../components/EditWorkModal";
import "../styles/StudioHub.css";

const getId = (w) => w?._id || w?.id;
const ExerciseWorkshop = lazy(() => import("../components/ExerciseWorkshop"));

function getStudioTheme() {
  try {
    const saved = localStorage.getItem("acb_theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch { /* The system preference is still available. */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export default function StudioHub() {
  const { user } = useSession();
  const userId = getId(user);
  return <StudioWorkspace key={userId} userId={userId ? String(userId) : ""} />;
}

function StudioWorkspace({ userId }) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const exercisesActive = search.get("view") === "exercises";
  const [theme] = useState(getStudioTheme);
  const [hasOpenedExercises, setHasOpenedExercises] = useState(exercisesActive);
  const [works, setWorks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  /* CreateWorkModal */
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  /* EditWorkModal */
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editingWork, setEditingWork] = useState(null);

  /* ── Eserleri yükle ── */
  useEffect(() => {
    if (exercisesActive || !loading) return;
    const controller = new AbortController();
    apiGet("/works", { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setWorks(data.items || []);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("Eserler yüklenemedi:", err);
        setError("Çalışmalar yüklenirken bir hata oluştu.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [exercisesActive, loading]);

  useEffect(() => {
    if (exercisesActive) setHasOpenedExercises(true);
  }, [exercisesActive]);

  useEffect(() => {
    window.__acbOpenCreateModal = () => setIsCreateOpen(true);
    return () => { delete window.__acbOpenCreateModal; };
  }, []);

  /* ── Eser sil ── */
  const handleDeleteWork = async (workId) => {
    if (!window.confirm("Bu eseri kalıcı olarak silmek istediğine emin misin? Tüm bölümler de silinecek.")) {
      return;
    }
    try {
      await apiDelete(`/works/${workId}`);
      setWorks((prev) => prev.filter((w) => getId(w) !== workId));
    } catch (err) {
      alert("Eser silinemedi.");
      console.error(err);
    }
  };

  /* ── Eser düzenle: modal aç ── */
  const handleEditWork = (work) => {
    setEditingWork(work);
    setIsEditOpen(true);
  };

  /* ── Eser düzenle: başarı ── */
  // onSuccess prop'u zaten onClose'u da tetiklemediği için burada sadece state güncelleniyor.
  // Modal kapanması EditWorkModal'ın kendi içinde gerçekleşir; biz sadece listeyi güncelliyoruz.
  const handleEditSuccess = (updatedWork) => {
    setWorks((prev) =>
      prev.map((w) => getId(w) === getId(updatedWork) ? updatedWork : w)
    );
    // isEditOpen ve editingWork'ü burada sıfırlamıyoruz —
    // EditWorkModal zaten onClose'u kendi çağırıyor (setTimeout sonrası).
  };

  const handleEditClose = () => {
    setIsEditOpen(false);
    setEditingWork(null);
  };

  return (
    <div className="studio-root" data-studio-theme={theme}>
      <TopBar />

      <main className="studio-main" data-tour="tour-page-ready">
        <header className="studio-masthead">
          <h1>Atölyem</h1>
          <nav className="studio-tabs" aria-label="Atölyem bölümleri">
            <Link to="/studio" className="studio-tab" aria-current={!exercisesActive ? "page" : undefined}>
              <BookOpen size={17} aria-hidden="true" />
              <span>Çalışmalarım ve Kitaplarım</span>
            </Link>
            <Link to="/studio?view=exercises" className="studio-tab" aria-current={exercisesActive ? "page" : undefined}>
              <Feather size={17} aria-hidden="true" />
              <span>Egzersizler</span>
            </Link>
          </nav>
        </header>

        {(exercisesActive || hasOpenedExercises) && userId && <section className="studio-exercise-panel" hidden={!exercisesActive} aria-label="Egzersizler">
          <Suspense fallback={<p className="studio-loading" role="status">Yazı Atölyesi yükleniyor…</p>}>
            <ExerciseWorkshop userId={userId} visible={exercisesActive} embedded />
          </Suspense>
        </section>}

        <section className="studio-tab-content" aria-labelledby="studio-works-title" hidden={exercisesActive}>
          <div className="studio-header">
            <h2 id="studio-works-title">Çalışmalarım</h2>
            <button
              type="button"
              className="studio-btn-new" data-tour="studio-create"
              onClick={() => setIsCreateOpen(true)}
            >
              <Plus size={17} aria-hidden="true" /> Yeni Eser Oluştur
            </button>
          </div>

          {error && <div className="studio-error" role="alert">{error}</div>}

          {loading && <p className="studio-loading" role="status">Çalışmalar yükleniyor…</p>}
          {!loading && !works.length && !error && (
            <div className="studio-empty">
              <p>Henüz bir eserin yok.</p>
            </div>
          )}
          {!!works.length && (
            <div className="studio-grid">
              {works.map((work, index) => {
                const workId = getId(work);
                return (
                  <article
                    key={workId}
                    className="studio-work-card"
                    style={{ animationDelay: `${index * 0.05}s` }}
                  >
                    <Link to={`/work/${workId}`} className="studio-work-link" aria-label={work.title}>
                      <div className="studio-work-cover">
                        {work.coverImage ? (
                          <img src={work.coverImage} alt="" />
                        ) : (
                          <div className="studio-work-placeholder" aria-hidden="true">
                            <div className="studio-work-pattern" />
                            <span className="studio-work-initials">
                              {work.title?.slice(0, 2).toLocaleUpperCase("tr-TR")}
                            </span>
                          </div>
                        )}
                        <span className={`studio-work-status ${work.status === "published" ? "published" : "draft"}`}>
                          {work.status === "published" ? "Yayında" : "Taslak"}
                        </span>
                      </div>
                      <h3 className="studio-work-title">{work.title}</h3>
                    </Link>

                    <div className="studio-work-meta">
                      <div>
                        <span>{new Date(work.updatedAt).toLocaleDateString("tr-TR")}</span>
                        <span className="studio-meta-sep">·</span>
                        <button
                          type="button"
                          className="studio-btn-edit-inline"
                          onClick={() => handleEditWork(work)}
                          title="Eseri Düzenle"
                        >
                          Düzenle ✎
                        </button>
                      </div>
                      <button
                        type="button"
                        className="studio-btn-delete"
                        onClick={() => handleDeleteWork(workId)}
                        title="Eseri Sil"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        </svg>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

      </main>

      {/* ── Yeni Eser Modal ── */}
      <CreateWorkModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onSuccess={(newWork) => {
          navigate(`/work/${getId(newWork)}`);
        }}
      />

      {/* ── Eser Düzenleme Modal ── */}
      <EditWorkModal
        isOpen={isEditOpen}
        onClose={handleEditClose}
        work={editingWork}
        onSuccess={handleEditSuccess}
      />
    </div>
  );
}
