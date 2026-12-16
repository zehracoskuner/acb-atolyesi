import { createElement, memo, useCallback, useEffect, useRef, useState } from "react";
import { Bold, Italic, Underline, Strikethrough, Heading2, List, ListOrdered, Quote, Undo2, Redo2, Maximize, Minimize } from "lucide-react";
import { durationLabel, exerciseCategories, exerciseDurations, exerciseLevels, exerciseSessionBrief, exerciseSessionDuration, exerciseSkills } from "../../../shared/writingExercises";
import { exerciseTime } from "../../../shared/exerciseTimer";
import { attemptHtml, attemptStorageKey, syncAttempt, transferAttemptNote } from "../lib/exerciseAttempts";
import { chapterClipboardHtml, insertChapterHtml, plainTextHtml } from "../lib/chapterClipboard";
import { cleanHtml } from "../lib/sanitize";
import { visibleWordCount } from "../lib/readingTime";
import { setWritingFocus } from "../lib/writingFocus";

const keepEditorFocus = event => event.preventDefault();
const canSync = attempt => attempt.dirty && !attempt.conflict &&
  Boolean(attempt.words || attempt.recordId || attempt.exercise?.duration !== undefined || attempt.exercise?.timer);
const formats = [
  ["bold", "Kalın", Bold], ["italic", "İtalik", Italic], ["underline", "Altı çizili", Underline],
  ["strikeThrough", "Üstü çizili", Strikethrough], ["formatBlock", "Başlık", Heading2, "h2"],
  ["insertUnorderedList", "Madde işaretli liste", List], ["insertOrderedList", "Numaralı liste", ListOrdered],
  ["formatBlock", "Alıntı", Quote, "blockquote"], ["undo", "Geri al", Undo2], ["redo", "Yinele", Redo2],
];

export const ExerciseBrief = memo(function ExerciseBrief({ exercise, brief, userId }) {
  const [example, setExample] = useState(null);
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 650px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 650px)");
    const resize = event => setCompact(event.matches);
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);
  const nextExample = () => {
    const key = `acb:exercise-examples:${userId}:${exercise.id}`;
    let next = (example === null ? 0 : example + 1) % exercise.examples.length;
    try {
      const previous = Number(localStorage.getItem(key) ?? -1);
      if (example === null && Number.isInteger(previous) && previous >= 0) next = (previous + 1) % exercise.examples.length;
      localStorage.setItem(key, String(next));
    } catch { /* The open exercise can still rotate examples in memory. */ }
    setExample(next);
  };
  return <>
    <p className="wx-meta">{exerciseCategories[exercise.category]} · {exerciseLevels[exercise.level]} · {durationLabel(exercise.duration)}</p>
    <h2>{brief.title}</h2>
    <details className="wx-brief" open={!compact}>
      <summary onMouseDown={keepEditorFocus}>Yönerge</summary>
      <p className="wx-prompt">{brief.prompt}</p>
      <h3>Yazım kuralları</h3>
      <p>{brief.constraints}</p>
      <h3>Yazarlık kazanımı</h3>
      <p>{exercise.gain}</p>
      <p className="wx-meta">{exercise.skills.map(skill => exerciseSkills[skill]).join(" · ")}</p>
    </details>
    <details className="wx-hint">
      <summary onMouseDown={keepEditorFocus}>İpucu</summary>
      <p>{exercise.hint}</p>
      {example !== null && <p className="wx-example" role="status">{exercise.examples[example]}</p>}
      <button type="button" className="wx-button" onMouseDown={keepEditorFocus} onClick={nextExample}>
        {example === null ? "Örnek fikir" : "Başka bir örnek"}
      </button>
    </details>
  </>;
});

function ExerciseClock({ duration, timer, onChange }) {
  const [now, setNow] = useState(Date.now);
  const durationMs = duration === "free" ? 0 : duration * 60000;
  const { phase, remainingMs } = exerciseTime(timer, durationMs, now);
  useEffect(() => {
    if (phase !== "running") return;
    const handle = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(handle);
  }, [phase]);
  const toggle = () => {
    const at = Date.now();
    const current = exerciseTime(timer, durationMs, at);
    setNow(at);
    onChange(duration, current.phase === "running" ? { phase: "paused", remainingMs: current.remainingMs }
      : { phase: "running", endsAt: at + (current.remainingMs || durationMs) });
  };
  const seconds = Math.ceil(remainingMs / 1000);
  return <div className="wx-clock">
    <label>Süre <select aria-label="Süre" value={duration} disabled={phase === "running"} onChange={event => {
      const value = event.target.value;
      onChange(value === "free" ? value : Number(value), undefined);
    }}>
      {[...(duration === 3 || duration === 7 ? [duration] : []), ...exerciseDurations].map(value =>
        <option key={value} value={value}>{durationLabel(value)}</option>)}
    </select></label>
    {duration !== "free" && <>
      <span role="timer">{phase === "expired" ? "Süre doldu" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</span>
      <button type="button" className="wx-button" onMouseDown={keepEditorFocus} onClick={toggle}>
        {phase === "running" ? "Duraklat" : phase === "paused" ? "Sürdür" : phase === "expired" ? "Yeniden başlat" : "Süreyi başlat"}
      </button>
    </>}
  </div>;
}

const WritingSurface = memo(function WritingSurface({ html, readOnly, editorRef, onWrite }) {
  const initialize = useCallback(node => {
    editorRef.current = node;
    if (node) node.innerHTML = html;
  }, [html, editorRef]);
  const report = () => {
    const node = editorRef.current;
    if (node) onWrite(node.innerHTML, node.innerText.trim().split(/\s+/).filter(Boolean).length);
  };
  const format = (command, value) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value ?? null);
    report();
  };
  return <>
    {!readOnly && <div className="wx-format" role="group" aria-label="Metin biçimlendirme">
      {formats.map(([command, label, Icon, value]) =>
        <button type="button" key={label} title={label} aria-label={label} onMouseDown={keepEditorFocus} onClick={() => format(command, value)}>
          {createElement(Icon, { "aria-hidden": true, size: 17 })}
        </button>)}
    </div>}
    <div ref={initialize} className="wx-paper" role="textbox" aria-label="Egzersiz metni" aria-multiline="true"
      aria-readonly={readOnly} tabIndex={readOnly ? 0 : undefined} suppressContentEditableWarning contentEditable={!readOnly}
      data-placeholder={readOnly ? "" : "İlk cümleni yaz…"}
      onInput={report} onPaste={event => {
        event.preventDefault();
        if (readOnly) return;
        insertChapterHtml(editorRef.current, chapterClipboardHtml(event.clipboardData));
        report();
      }} onDrop={event => event.preventDefault()} />
  </>;
});

export default function ExerciseDesk({ userId, exercise, initial, sourceRow, chapters, onAppend, onOpenChapter, onBack, onFresh, onAnother, visible }) {
  const [originalBrief] = useState(() => exercise && exerciseSessionBrief(exercise, initial.persisted
    ? { data: initial.data, exerciseBrief: initial.exercise?.brief } : undefined));
  const [initialHtml, setInitialHtml] = useState(() => attemptHtml(initial));
  const [draft, setDraft] = useState(initial);
  const brief = draft.exercise?.brief ?? originalBrief;
  const [words, setWords] = useState(() => initial.words ?? visibleWordCount(attemptHtml(initial)));
  const [saveError, setSaveError] = useState("");
  const [localError, setLocalError] = useState("");
  const [busy, setBusy] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [transfer, setTransfer] = useState(null);
  const [dispatching, setDispatching] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [transferError, setTransferError] = useState("");
  const [noteConflict, setNoteConflict] = useState(false);
  const [destination, setDestination] = useState("");
  const [includePrompt, setIncludePrompt] = useState(false);
  const [includeTitle, setIncludeTitle] = useState(false);
  const editorRef = useRef(null);
  const current = useRef(initial);
  const source = useRef(sourceRow);
  const flight = useRef(null);
  const operation = useRef(false);
  const noteCopyId = useRef(null);
  const live = useRef(true);
  const [storageKey] = useState(() => attemptStorageKey(userId, crypto.randomUUID()));
  const duration = exercise ? exerciseSessionDuration(exercise, {
    exerciseDuration: draft.exercise?.duration, exerciseTimer: draft.exercise?.timer,
  }) : draft.exercise?.duration ?? "free";
  const completed = draft.exercise?.completedAt !== undefined;
  const focused = visible && focusMode;

  useEffect(() => {
    if (!focused) return;
    const onKeyDown = event => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) setFocusMode(false);
    };
    setWritingFocus(true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      setWritingFocus(false);
    };
  }, [focused]);

  const persist = useCallback(next => {
    try {
      if (next.dirty) {
        localStorage.setItem(storageKey, JSON.stringify(next));
        if (source.current?.key && localStorage.getItem(source.current.key) === source.current.raw)
          localStorage.removeItem(source.current.key);
        source.current = null;
      } else {
        localStorage.removeItem(storageKey);
        if (source.current?.key && localStorage.getItem(source.current.key) === source.current.raw)
          localStorage.removeItem(source.current.key);
        source.current = null;
      }
      if (live.current) setLocalError("");
      return true;
    } catch {
      if (live.current) setLocalError("Tarayıcıya yazılamadı. Sekmeyi kapatmadan metnini kopyala veya sunucuya kaydet.");
      return false;
    }
  }, [storageKey]);

  const sync = useCallback(async () => {
    if (flight.current) await flight.current;
    const sent = current.current;
    if (!canSync(sent)) return;
    if (live.current) { setBusy(true); setSaveError(""); }
    let savedSuccessfully = false;
    const task = (async () => {
      try {
        const saved = await syncAttempt(sent);
        const newer = current.current !== sent;
        const next = { ...current.current, recordId: saved.recordId, version: saved.version, dirty: newer };
        current.current = next;
        persist(next);
        window.dispatchEvent(new Event("acb-exercise-saved"));
        if (live.current) setDraft(next);
        savedSuccessfully = true;
      } catch (error) {
        if (error.status === 409 && error.data?.current?.recordId) {
          const next = { ...current.current, conflict: error.data.current };
          current.current = next;
          persist(next);
          if (live.current) setDraft(next);
        } else if (live.current) setSaveError(error.message || "Çalışma sunucuya kaydedilemedi.");
      } finally {
        flight.current = null;
        if (live.current) setBusy(false);
      }
    })();
    flight.current = task;
    await task;
    if (savedSuccessfully && current.current.dirty && !live.current) await sync();
  }, [persist]);

  useEffect(() => {
    live.current = true;
    const reconnect = () => { void sync(); };
    const protect = event => {
      if (current.current.dirty && !persist(current.current)) event.preventDefault();
    };
    window.addEventListener("online", reconnect);
    window.addEventListener("beforeunload", protect);
    return () => {
      live.current = false;
      window.removeEventListener("online", reconnect);
      window.removeEventListener("beforeunload", protect);
      void sync();
    };
  }, [persist, sync]);

  useEffect(() => {
    if (!canSync(draft)) return;
    const timer = setTimeout(() => { void sync(); }, 1200);
    return () => clearTimeout(timer);
  }, [draft, sync]);

  const change = useCallback(patch => {
    const next = { ...current.current, ...patch, dirty: true, editedAt: Date.now() };
    current.current = next;
    persist(next);
    setDraft(next);
  }, [persist]);

  const write = useCallback((html, count) => {
    const value = current.current;
    if (value.exercise?.completedAt !== undefined || value.data.content === html) return;
    setWords(count);
    change({ data: { ...value.data, content: html }, words: count, exercise: { ...value.exercise, brief, richText: true } });
  }, [brief, change]);

  const clockChange = (nextDuration, timer) => change({ exercise: { ...current.current.exercise, brief, duration: nextDuration, timer } });
  const finish = () => {
    const at = Date.now();
    const maximum = duration === "free" ? 0 : duration * 60000;
    const elapsed = maximum && current.current.exercise?.timer
      ? Math.max(0, maximum - exerciseTime(current.current.exercise.timer, maximum, at).remainingMs) : undefined;
    change({ exercise: { ...current.current.exercise, brief, duration, completedAt: at, elapsedMs: elapsed, timer: { phase: "finished" } } });
  };

  const leave = callback => {
    if (current.current.dirty && !persist(current.current)) return;
    callback();
  };

  const chooseVersion = choice => {
    const local = current.current;
    const remote = local.conflict;
    try {
      localStorage.setItem(storageKey + ":backup:" + Date.now(), JSON.stringify(local));
    } catch {
      setLocalError("Çakışma kopyası saklanamadı. İki metni de kopyaladıktan sonra tekrar dene.");
      return;
    }
    if (choice === "copy") {
      change({ draftId: crypto.randomUUID(), recordId: undefined, version: undefined, conflict: undefined });
      return;
    }
    const next = { ...local, ...remote, persisted: true, dirty: false, conflict: undefined, words: undefined };
    current.current = next;
    persist(next);
    const html = attemptHtml(next);
    setDraft(next);
    setWords(visibleWordCount(html));
    setInitialHtml(html);
  };

  const send = async (copy = false) => {
    if (operation.current) return;
    operation.current = true;
    setDispatching(true);
    setTransferError("");
    setNoteConflict(false);
    try {
      if (transfer === "note" && !current.current.recordId) await sync();
      const snapshot = current.current;
      const html = cleanHtml(attemptHtml(snapshot));
      const titled = includeTitle ? `<h2>${plainTextHtml(brief?.title || snapshot.data.title)}</h2>` : "";
      const guided = includePrompt && brief ? `<p><em>${plainTextHtml(brief.prompt)}</em></p>` : "";
      if (transfer === "note") {
        if (copy && !noteCopyId.current) noteCopyId.current = crypto.randomUUID();
        await transferAttemptNote(userId, noteCopyId.current ?? snapshot.recordId ?? snapshot.draftId, snapshot.data.title, guided + html);
        noteCopyId.current = null;
        setReceipt({ text: "Metin Not Defteri’ne kaydedildi.", note: true });
      } else {
        const saved = await onAppend(destination, titled + guided + html);
        setReceipt({ text: saved ? "Metin bölüm taslağının sonuna eklendi." : "Metin bölümün tarayıcı taslağına eklendi. Sunucu kaydını Bölümler sekmesinden kontrol et.", chapter: destination });
      }
      setTransfer(null);
    } catch (error) {
      setNoteConflict(transfer === "note" && error.status === 409);
      setTransferError(error.status === 409 ? "Bu çalışmanın bir not kopyası var. Önceki metin korundu." : error.message);
    } finally { operation.current = false; setDispatching(false); }
  };

  return <>
    <div className="wx-desk-nav" hidden={focused}>
      <button type="button" className="wx-text-button" onClick={() => leave(onBack)}>← Atölyeye dön</button>
      <div>
        {onAnother && !completed && <button type="button" className="wx-text-button" onClick={() => leave(onAnother)}>Başka bir egzersiz</button>}
        {onFresh && <button type="button" className="wx-text-button" onClick={() => leave(onFresh)}>Yeni çalışma başlat</button>}
      </div>
    </div>
    <div className={`wx-desk${focused ? " wx-desk--focused" : ""}`}>
      <aside className="wx-guide" aria-label="Egzersiz yönergesi" hidden={focused}>
        {exercise ? <ExerciseBrief exercise={exercise} brief={brief} userId={userId} /> : <h2>{initial.data.title}</h2>}
      </aside>
      <section className="wx-writing" aria-label={completed ? "Tamamlanan çalışma" : "Yazı editörü"}>
        <div className="wx-writing-head">
          <h3 hidden={focused}>{completed ? "Tamamlanan çalışma" : "Çalışma metni"}</h3>
          {!completed && exercise && <ExerciseClock duration={duration} timer={draft.exercise?.timer} onChange={clockChange} />}
          {(!completed || focused) && <button type="button" className="wx-button wx-focus-toggle" onMouseDown={keepEditorFocus}
            onClick={() => setFocusMode(value => !value)}>
            {focused ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
            {focused ? "Odaktan çık" : "Odak modu"}
          </button>}
        </div>
        <WritingSurface html={initialHtml} readOnly={completed} editorRef={editorRef} onWrite={write} />
        <div className="wx-writing-foot">
          <span>{words} kelime</span>
          <span role="status">{busy ? "Sunucuya kaydediliyor…" : draft.conflict ? "Sürüm çakışması"
            : localError && draft.dirty ? "Yerel kayıt başarısız" : draft.dirty ? "Bu tarayıcıya kaydedildi"
            : draft.recordId ? "Hesabına kaydedildi" : "Yeni çalışma"}</span>
          {canSync(draft) && <button type="button" className="wx-text-button" disabled={busy} onClick={() => void sync()}>Şimdi kaydet</button>}
        </div>
        {(localError || saveError) && <p className="wx-error" role="alert">{localError || saveError}</p>}
        {draft.conflict && <div className="wx-conflict">
          <h3>Başka bir cihazda değişiklik var</h3>
          <p>Yukarıda bu tarayıcıdaki metni, aşağıda sunucudaki sürümü görebilirsin.</p>
          <div className="wx-remote" dangerouslySetInnerHTML={{ __html: attemptHtml(draft.conflict) }} />
          <div className="wx-actions">
            <button type="button" className="wx-button" onClick={() => chooseVersion("copy")}>Bu metni ayrı çalışma olarak kaydet</button>
            <button type="button" className="wx-button" onClick={() => chooseVersion("remote")}>Sunucudaki sürümü aç</button>
          </div>
        </div>}
        {transfer && <form className="wx-transfer" hidden={focused} onSubmit={event => { event.preventDefault(); void send(); }}>
          <h3>{transfer === "note" ? "Not Defteri’ne aktar" : "Bölüm taslağına ekle"}</h3>
          {transfer === "chapter" && <>
            <label>Bölüm <select aria-label="Bölüm" required value={destination} onChange={event => setDestination(event.target.value)}>
              <option value="">Bölüm seç</option>
              {chapters.map(chapter => <option key={chapter._id} value={chapter._id}>{chapter.title || "Başlıksız bölüm"}</option>)}
            </select></label>
            <label><input type="checkbox" checked={includeTitle} onChange={event => setIncludeTitle(event.target.checked)} /> Egzersiz başlığını ekle</label>
          </>}
          {brief && <label><input type="checkbox" checked={includePrompt} onChange={event => setIncludePrompt(event.target.checked)} /> Yönergeyi ekle</label>}
          {transferError && <p className="wx-error" role="alert">{transferError}</p>}
          <div className="wx-actions">
            <button type="submit" className="wx-button wx-primary" disabled={dispatching}>{dispatching ? "Aktarılıyor…" : "Aktar"}</button>
            {noteConflict && <button type="button" className="wx-button" disabled={dispatching} onClick={() => void send(true)}>Yeni not kopyası oluştur</button>}
            <button type="button" className="wx-button" disabled={dispatching} onClick={() => { noteCopyId.current = null; setTransfer(null); }}>Vazgeç</button>
          </div>
        </form>}
        {!transfer && <div className="wx-actions wx-work-actions" hidden={focused}>
          {!completed && <button type="button" className="wx-button wx-primary" disabled={!words || !!draft.conflict} onClick={finish}>Tamamla</button>}
          <button type="button" className="wx-button" disabled={!words} onClick={() => { setTransferError(""); setNoteConflict(false); setIncludePrompt(false); setTransfer("note"); }}>Not Defteri’ne aktar</button>
          {onAppend && <button type="button" className="wx-button" disabled={!words || !chapters.length} onClick={() => { setTransferError(""); setIncludePrompt(false); setTransfer("chapter"); }}>Bölüme aktar</button>}
        </div>}
        {receipt && <div className="wx-actions wx-receipt" hidden={focused}>
          <span role="status">{receipt.text}</span>
          {receipt.note ? <a className="wx-text-button" href="/notes">Not Defteri’ni aç</a>
            : <button type="button" className="wx-text-button" onClick={() => leave(() => onOpenChapter(receipt.chapter))}>Bölümü aç</button>}
        </div>}
      </section>
    </div>
  </>;
}
