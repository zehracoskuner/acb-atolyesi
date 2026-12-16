import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Check, ChevronRight, Link2, Plus, Search, Trash2 } from "lucide-react";
import { apiGet, apiPost, apiPatch, apiPut, apiDelete } from "../lib/api";
import { changedNoteFields, createNoteSaveQueue } from "../lib/noteSaveQueue";
import VoiceInputButton from "./VoiceInputButton";
import LiveWritingWorks from './LiveWritingWorks';

const idOf = n => n?._id || n?.id;
const workOf = n => idOf(n?.workId) || idOf(n?.work) || n?.workId || n?.work || "";
const normalize = n => ({ ...n, _id: idOf(n), content: n.content ?? n.body ?? "" });
const personalFields = ["title", "content", "workId"];
const noteForEditor = note => ({ ...normalize(note), workId: workOf(note) });
const dateLabel = n => n.updatedAt || n.createdAt
  ? new Date(n.updatedAt || n.createdAt).toLocaleDateString("tr-TR", { day: "numeric", month: "short" }) : "";
const labels = { idle: "", dirty: "Değişiklik var", saving: "Kaydediliyor…", saved: "Kaydedildi", error: "Kaydedilemedi. Notun açık tutuluyor." };

export default function NotesWorkspace({ workId, WorkView, requestedNote }) {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const endpoint = workId ? `/works/${workId}/notes` : "/notes";
  const [notes, setNotes] = useState([]), [works, setWorks] = useState([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [worksError, setWorksError] = useState(false);
  const [draft, setDraft] = useState(null), [status, setStatus] = useState("idle");
  const [conflict, setConflict] = useState(null);
  const [query, setQuery] = useState(""), [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(false);
  const editorRef = useRef(null), newNoteRef = useRef(null), draftRef = useRef(null);
  const editorPaneRef = useRef(null);
  const timer = useRef(null), lastTrigger = useRef(null), actionLock = useRef(false);
  const conflictRef = useRef(null);
  const openedRequest = useRef(null);
  const queue = useMemo(() => createNoteSaveQueue(async (value, previous) => {
    const payload = workId ? {
      ...(value.title !== previous.title && { title: value.title }),
      ...(value.richBody !== previous.richBody && { richBody: value.richBody }),
    } : changedNoteFields(value, previous, personalFields);
    if (!Object.keys(payload).length) return value;
    if (!workId) {
      if ("workId" in payload) payload.workId ||= null;
      payload.expectedRevision = previous.revision;
    }
    try {
      const res = await (workId ? apiPut : apiPatch)(`${endpoint}/${value._id}`, payload);
      if (!res.item) throw new Error("Eksik kayıt yanıtı");
      return workId ? normalize(res.item) : noteForEditor(res.item);
    } catch (failure) {
      const current = failure.data?.current;
      if (!workId && failure.status === 409 && idOf(current) === value._id) {
        conflictRef.current = noteForEditor(current);
        setConflict(conflictRef.current);
      }
      throw failure;
    }
  }, setStatus, (item, current) => {
    setNotes(prev => workId ? [item, ...prev.filter(n => n._id !== item._id)]
      : prev.map(n => n._id === item._id ? item : n));
    if (!workId && draftRef.current?._id === item._id) {
      draftRef.current = current;
      setDraft(current);
    }
  }, workId ? undefined : personalFields), [endpoint, workId]);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { const res = await apiGet(endpoint); setNotes((res.items || []).map(normalize)); }
    catch { setError("Notlar yüklenemedi."); }
    finally { setLoading(false); }
  }, [endpoint]);
  const loadWorks = useCallback(async () => {
    try {
      const res = await apiGet(workId ? `/works/${workId}` : "/works");
      setWorks(workId ? [res.item].filter(Boolean) : res.items || []);
      setWorksError(false);
    }
    catch { setWorksError(true); }
  }, [workId]);
  useEffect(() => { load(); loadWorks(); }, [load, loadWorks]);
  useEffect(() => {
    const refresh = () => { if (!draftRef.current && !actionLock.current) void load(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);
  useEffect(() => {
    const warn = e => { if (queue.isDirty()) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      clearTimeout(timer.current);
      if (!conflictRef.current) void queue.flush();
    };
  }, [queue]);
  useEffect(() => {
    if (!draft?._id || busy) return;
    if (!workId && window.matchMedia("(max-width: 760px)").matches) {
      const pane = editorPaneRef.current;
      if (pane?.getBoundingClientRect().top < 0) pane.scrollIntoView({ block: "start" });
      pane?.focus({ preventScroll: true });
    } else editorRef.current?.focus();
  }, [draft?._id, busy, workId]);
  async function flush() {
    clearTimeout(timer.current);
    return conflictRef.current ? false : queue.flush();
  }
  async function transition(action) {
    if (actionLock.current) return;
    actionLock.current = true; setBusy(true); setActionError("");
    try { if (await flush()) await action(); }
    finally { actionLock.current = false; setBusy(false); }
  }
  const select = useCallback(note => {
    const value = noteForEditor(note);
    draftRef.current = value;
    queue.reset(value); setDraft(value);
  }, [queue]);
  useEffect(() => {
    if (!requestedNote || loading || error || openedRequest.current === requestedNote || draftRef.current) return;
    openedRequest.current = requestedNote;
    const note = notes.find(row => row._id === requestedNote);
    if (note) select(note);
    else setActionError("İstenen not bulunamadı.");
  }, [error, loading, notes, requestedNote, select]);
  function open(note, trigger) {
    if (note._id === draft?._id) return;
    transition(() => { lastTrigger.current = trigger; select(note); });
  }
  function change(patch) {
    if (actionLock.current || !draftRef.current) return;
    const value = { ...draftRef.current, ...patch };
    draftRef.current = value;
    setDraft(value); queue.change(value); clearTimeout(timer.current);
    if (!conflictRef.current) timer.current = setTimeout(flush, workId ? 800 : 1400);
  }
  async function resolveConflict(keepChanges) {
    const latest = conflictRef.current;
    if (!latest || actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    try {
      const edits = queue.changes();
      setNotes(prev => prev.map(note => note._id === latest._id ? latest : note));
      select(latest);
      conflictRef.current = null;
      setConflict(null);
      if (keepChanges) {
        const next = { ...latest, ...edits };
        draftRef.current = next;
        setDraft(next);
        queue.change(next);
        await flush();
      }
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  function clearSelection() {
    draftRef.current = null;
    queue.reset(null);
    setDraft(null);
    requestAnimationFrame(() => {
      lastTrigger.current?.focus();
      if (document.activeElement !== lastTrigger.current) newNoteRef.current?.focus();
    });
  }
  function close() { transition(clearSelection); }
  function create(event) {
    const trigger = event.currentTarget;
    transition(async () => {
      try {
        const res = await apiPost(endpoint, workId ? {} : { title: "Yeni Not", content: "" });
        const note = normalize(res.item);
        lastTrigger.current = trigger;
        setNotes(prev => [note, ...prev]); setQuery(""); setFilter("all"); select(note);
      } catch { setActionError("Not oluşturulamadı. Yeni not düğmesiyle yeniden deneyebilirsin."); }
    });
  }
  function remove() {
    if (!workId && !window.confirm("Bu notu kalıcı olarak silmek istiyor musun?")) return;
    transition(async () => {
      try {
        await apiDelete(`${endpoint}/${draft._id}`);
        setNotes(prev => prev.filter(n => n._id !== draft._id));
        clearSelection();
      } catch { setActionError("Not silinemedi. Yeniden deneyebilirsin."); }
    });
  }
  const filtered = notes.filter(n => (filter !== "free" || !workOf(n)) && (filter !== "linked" || workOf(n))
    && `${n.title || ""} ${n.content}`.toLocaleLowerCase("tr").includes(query.trim().toLocaleLowerCase("tr")));
  const workName = id => works.find(w => String(idOf(w)) === String(id))?.title;
  if (WorkView) {
    const workPath = `/work/${workId}`;
    return <WorkView workPath={workPath} workTitle={workName(workId)}
      onBack={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        transition(() => navigate(workPath));
      }}
      notes={filtered} total={notes.length} query={query} onSearch={setQuery} loading={loading} error={error}
      actionError={actionError} busy={busy} onRetry={load} onCreate={create} onOpen={open} newNoteRef={newNoteRef}
      draft={draft} status={status} titleRef={editorRef} onChange={change} onClose={close} onSave={flush} onRemove={remove} />;
  }
  return <section className={`np-layout ${draft ? "np-has-selection" : ""}`} aria-labelledby="np-title">
    <header className="np-heading">
      <h1 id="np-title">Notlarım</h1>
      <button className="np-button np-primary" ref={newNoteRef} onClick={create} disabled={busy || loading}>
        <Plus aria-hidden="true" /> Yeni not
      </button>
    </header>
    <aside className="np-sidebar" aria-labelledby="np-list-title">
      <div className="np-list-heading">
        <h2 id="np-list-title">Not arşivi</h2>
        {!loading && !error && <span>{filtered.length} not</span>}
      </div>
      <div className="np-search">
        <Search aria-hidden="true" />
        <input type="search" aria-label="Notlarda ara" placeholder="Notlarda ara…" value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      <div className="np-filters" role="group" aria-label="Not kapsamı">{[["all", "Tümü"], ["free", "Serbest"], ["linked", "Esere bağlı"]].map(([key, label]) =>
        <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}</div>
      <div id="atolye-calismalarim"><LiveWritingWorks initiallyOpen={hash === '#atolye-calismalarim'}/></div>
      {!draft && actionError && <p className="np-alert" role="alert">{actionError}</p>}
      {error && <div className="np-alert" role="alert">{error} <button className="np-button" onClick={load}>Yeniden dene</button></div>}
      <div className="np-note-list">
        {loading ? <p role="status">Notlar yükleniyor…</p> : !error && !filtered.length ? <p>{notes.length ? "Bu arama veya filtreyle eşleşen not yok." : "Henüz not yok. Yeni not ile başlayabilirsin."}</p> : null}
        {filtered.map(n => <button key={n._id} className="np-item" aria-current={draft?._id === n._id ? "true" : undefined} disabled={busy}
          onClick={e => open(n, e.currentTarget)}>
          <span className="np-item-content">
            <strong>{n.title || n.content.split("\n")[0] || "Başlıksız not"}</strong>
            <span className="np-excerpt">{n.content || "İçerik eklenmemiş"}</span>
            <span className="np-item-meta">
              {workOf(n) && <span className="np-work-tag"><Link2 aria-hidden="true" />{workName(workOf(n)) || "Esere bağlı"}</span>}
              {n.source && <span className="np-work-tag">{n.source === "sceneSpark" ? "Kıvılcım" : n.source === "ai-coach" ? "AI Notu" : n.source}</span>}
              {dateLabel(n) && <span>{dateLabel(n)}</span>}
            </span>
          </span>
          <ChevronRight className="np-item-arrow" aria-hidden="true" />
        </button>)}
      </div>
    </aside>
    <main className="np-editor-pane" aria-label="Not editörü" ref={editorPaneRef} tabIndex={draft ? -1 : undefined}>
      {draft ? <div className="np-editor-inner" onKeyDown={e => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void flush(); }
        if (e.key === "Escape") close();
      }}>
        <div className="np-toolbar np-editor-toolbar">
          <button className="np-button np-back" onClick={close} disabled={busy}><ArrowLeft aria-hidden="true" /> Not listesi</button>
          <span role="status" className={`np-save-status np-save-${status}`}>{labels[status]}</span>
          <div className="np-toolbar-actions">
            <VoiceInputButton disabled={busy} onResult={text => change({ content: draft.content ? `${draft.content} ${text}` : text })} />
            <button className="np-button np-save-button" onClick={flush} disabled={busy || !!conflict || status === "saving"}>
              <Check aria-hidden="true" /> {status === "error" ? "Yeniden kaydet" : "Kaydet"}
            </button>
          </div>
        </div>
        {actionError && <p className="np-alert" role="alert">{actionError}</p>}
        {conflict && <section className="np-conflict" aria-labelledby="np-conflict-title">
          <h2 id="np-conflict-title">Not başka bir cihazda değişti</h2>
          <p role="alert">Düzenlemelerin bu sayfada duruyor. Sunucudaki sürümü inceleyip hangi metinle devam edeceğini seç.</p>
          <details>
            <summary>Sunucudaki sürüm</summary>
            <strong>{conflict.title || "Başlıksız not"}</strong>
            <p>{conflict.workId ? workName(conflict.workId) || "Esere bağlı" : "Serbest not"}</p>
            <pre>{conflict.content || "İçerik eklenmemiş"}</pre>
          </details>
          <div className="np-toolbar">
            <button className="np-button np-save-button" disabled={busy} onClick={() => resolveConflict(true)}>Kendi değişikliklerimi kaydet</button>
            <button className="np-button" disabled={busy} onClick={() => resolveConflict(false)}>Sunucudaki sürümle devam et</button>
          </div>
        </section>}
        <div className="np-sheet">
          <label className="np-field">Not başlığı<input ref={editorRef} value={draft.title || ""} disabled={busy}
            placeholder="Başlıksız not" onChange={e => change({ title: e.target.value })} /></label>
          <div className="np-link-wrap">
            <label className="np-field"><span><Link2 aria-hidden="true" /> Bağlı eser</span>
              <select value={draft.workId} disabled={busy || worksError} onChange={e => change({ workId: e.target.value })}>
                <option value="">Serbest not (bağlantı yok)</option>
                {draft.workId && !workName(draft.workId) && <option value={draft.workId}>Bağlı eser</option>}
                {works.map(w => <option key={idOf(w)} value={idOf(w)}>{w.title}</option>)}
              </select>
            </label>
            {draft.workId && <button className="np-button" disabled={busy} onClick={() => change({ workId: "" })}>Eser bağlantısını kaldır</button>}
            {worksError && <button className="np-button" onClick={loadWorks}>Eserler yüklenemedi · Yeniden dene</button>}
          </div>
          <label className="np-field np-body-field">Not içeriği<textarea value={draft.content} disabled={busy}
            onChange={e => change({ content: e.target.value })} placeholder="Fikrini buraya bırak…" /></label>
        </div>
        <footer className="np-footer">
          <span>Değişiklikler otomatik kaydedilir.</span>
          <button className="np-button np-danger" disabled={busy} onClick={remove}><Trash2 aria-hidden="true" /> Notu sil</button>
        </footer>
      </div> : <div className="np-empty-state">
        <h2>{!loading && !error && !notes.length ? "İlk notunu yaz" : "Düzenlemek için bir not seç"}</h2>
        {!loading && !error && !notes.length && <p>Yeni not düğmesiyle fikirlerini kaydetmeye başla.</p>}
      </div>}
    </main>
  </section>;
}
