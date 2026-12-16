import MentionInput from "./MentionInput";
import MentionText from "./MentionText";
import { useRef, useState } from "react";
import { Ellipsis, Flag, Pencil, Trash2 } from "lucide-react";
import { apiPatch, apiDelete } from "../lib/api";
import { useMembership } from "../lib/membershipContext";
import { useReport } from "../hooks/useReport";
import ReportModal from "./ReportModal";
import "../styles/LogContent.css";

export default function LogContent({ content, mentions = [], endpoint, maxLength = 500, canEdit, canDelete, comment, heading, visibility, onUpdated, onDeleted, className, children }) {
  const [saved, setSaved] = useState(null);
  const [savedMentions, setSavedMentions] = useState(null);
  const Editor = MentionInput;
  const [draft, setDraft] = useState("");
  const [audience, setAudience] = useState(visibility);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const options = useRef(null);
  const membership = useMembership();
  const { reportProps, openReport } = useReport();
  const viewerId = membership?.user?._id || membership?.user?.id;
  const author = comment?.author;
  const canReport = viewerId && author?._id && author.accountType !== "character" && String(author._id) !== String(viewerId);
  const label = maxLength === 800 ? "Günlük girdisi" : "Yorum";

  function closeOptions(restoreFocus = false) {
    if (!options.current) return;
    options.current.open = false;
    if (restoreFocus) options.current.querySelector("summary")?.focus();
  }
  function startEdit() {
    closeOptions();
    setDraft(saved ?? content);
    setAudience(visibility);
    setEditing(true);
    setConfirmDelete(false);
    setError("");
  }
  function startDelete() {
    closeOptions(true);
    setConfirmDelete(true);
    setError("");
  }
  async function save(event) {
    event.preventDefault();
    if (!canEdit || pending.current || !draft.trim() || draft.trim().length > maxLength) return;
    pending.current = true; setBusy(true); setError("");
    try {
      const res = await apiPatch(endpoint, { content: draft.trim(), ...(audience && audience !== visibility ? { visibility: audience } : {}) });
      setSaved(res.item.content); setSavedMentions(res.item.mentions || []); onUpdated?.(res.item); setEditing(false);
    } catch (err) { setError(err.message || "Kaydedilemedi. Yeniden deneyebilirsin."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function remove() {
    if (!canDelete || pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try { await apiDelete(endpoint); onDeleted?.(); }
    catch (err) { setError(err.message || "Silinemedi. Yeniden deneyebilirsin."); }
    finally { pending.current = false; setBusy(false); }
  }
  return <div className="log-content-manager">
    {comment && <div className="log-content-heading">
      {heading}
      {(canEdit || canDelete || canReport) && !editing && <details className="log-comment-options" ref={options}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) closeOptions(); }}
        onKeyDown={event => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.stopPropagation();
            closeOptions(true);
          }
        }}>
        <summary className="log-comment-icon" aria-label="Yorum seçenekleri" title="Yorum seçenekleri">
          <Ellipsis size={18} aria-hidden="true" />
        </summary>
        <div className="log-comment-menu">
          {canEdit && <button type="button" disabled={busy} onClick={startEdit}><Pencil size={14} aria-hidden="true" />Düzenle</button>}
          {canDelete && <button type="button" disabled={busy || confirmDelete} onClick={startDelete}><Trash2 size={14} aria-hidden="true" />Sil</button>}
          {canReport && <button type="button" onClick={() => {
            closeOptions(true);
            if (membership.requireMember()) openReport("comment", comment._id);
          }}><Flag size={14} aria-hidden="true" />Şikâyet et</button>}
        </div>
      </details>}
    </div>}
    {editing ? <form className="log-content-editor" onSubmit={save}>
      <Editor autoFocus aria-label={`${label} düzenle`} value={draft} onChange={event => setDraft(event.target.value)} maxLength={maxLength} disabled={busy} rows={3} />
      <div className="log-content-actions">
        {visibility && <select className="log-select" aria-label="Görünürlük" value={audience} disabled={busy} onChange={event => setAudience(event.target.value)}>
          <option value="public">Herkese açık</option><option value="followers">Takipçilere açık</option><option value="private">Yalnızca ben</option>
        </select>}
        <button type="submit" disabled={busy || !draft.trim() || draft.trim().length > maxLength}>{busy ? "Kaydediliyor…" : "Kaydet"}</button>
        <button type="button" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Vazgeç</button>
      </div>
    </form> : <>
      <p className={className}>{children}<MentionText content={saved ?? content} mentions={savedMentions ?? mentions} /></p>
      {!comment && <div className="log-content-actions">
        {canEdit && <button type="button" disabled={busy} onClick={startEdit}>Düzenle</button>}
        {canDelete && !confirmDelete && <button type="button" disabled={busy} onClick={startDelete}>Sil</button>}
      </div>}
    </>}
    {confirmDelete && <div className="log-content-confirm" role="group" aria-label={`${label} silme onayı`}>
      <span>{label} silinsin mi? Bu işlem geri alınamaz.</span>
      <div className="log-content-actions">
        <button type="button" disabled={busy} onClick={remove}>{busy ? "Siliniyor…" : "Evet, sil"}</button>
        <button type="button" disabled={busy} onClick={() => { setConfirmDelete(false); setError(""); }}>Vazgeç</button>
      </div>
    </div>}
    {error && <p className="log-content-error" role="alert">{error}</p>}
    {reportProps.isOpen && <ReportModal {...reportProps} />}
  </div>;
}
