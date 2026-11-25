import { useEffect, useId, useRef, useState } from "react";
import { ClipboardCheck, Image, Images, Search, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import CharacterApplicationPreview from "../components/CharacterApplicationPreview";
import { apiGet, apiPatch, apiPost } from "../lib/api";
import { characterImageAccept, validateCharacterImage } from "../lib/characterImageUpload";
import "../styles/CharacterApplications.css";

const path = "/character-applications";
const formatDate = new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium" });
const imageFields = [
  ["avatar", "Profil fotoğrafı", "Kare görsel önerilir.", Image],
  ["banner", "Profil banner’ı", "Yatay görsel önerilir.", Images],
];
const invalidImageCodes = new Set([
  "IMAGE_FILE_TOO_LARGE", "IMAGE_ENCODED_TOO_LARGE", "IMAGE_FORMAT_UNSUPPORTED", "IMAGE_CONTENT_INVALID",
]);

function LocalImagePreview({ file, alt }) {
  const [preview, setPreview] = useState(null);
  const [failedUrl, setFailedUrl] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (preview?.file !== file) return null;
  if (failedUrl === preview.url) return <small>Önizleme açılamadı. Görsel gönderim sırasında doğrulanır.</small>;
  return <img src={preview.url} alt={alt} onError={() => setFailedUrl(preview.url)} />;
}

function ImageInput({ kind, label, hint, icon, entry, change }) {
  const Icon = icon;
  const input = useRef(null);
  const detailsId = useId();
  const hasImage = (entry?.file && !entry.invalid) || entry?.id;
  return <div className="ca-media" role="group" aria-label={label}>
    <div>
      <h4>{label}</h4>
      <p id={detailsId}>{hint}</p>
    </div>
    <div className={`ca-image-frame ca-image-frame--${kind}`}>
      {hasImage ? entry.file
        ? <LocalImagePreview file={entry.file} alt={label} />
        : <CharacterApplicationPreview id={entry.id} alt={label} />
        : <Icon size={24} aria-hidden="true" />}
    </div>
    <div>
      {entry?.file && <p className="ca-file-name">{entry.file.name}</p>}
      {entry?.error && <p className="ca-field-error" role="alert">{entry.error}</p>}
    </div>
    <input hidden ref={input} type="file" accept={characterImageAccept} onChange={event => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      const error = validateCharacterImage(file);
      change(kind, { file, error, invalid: Boolean(error) });
    }} />
    <div className="ca-actions">
      <button className="explore-button" type="button" aria-label={`${label} ${entry ? "değiştir" : "seç"}`}
        aria-describedby={detailsId} onClick={() => input.current.click()}>
        {entry ? "Değiştir" : "Görsel seç"}
      </button>
      {entry && <button className="ca-text-button" type="button" aria-label={`${label} seçimini kaldır`}
        onClick={() => change(kind, null)}>Kaldır</button>}
    </div>
  </div>;
}

function useUsernameAvailability(input, applicationId) {
  const username = input.value;
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const valid = /^[a-z0-9_]{3,30}$/.test(username) && !username.startsWith("char_");

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    const unavailable = "Kullanıcı adı şu anda kontrol edilemedi.";
    let deadline;
    const timer = setTimeout(async () => {
      const query = new URLSearchParams({ username });
      if (applicationId) query.set("applicationId", applicationId);
      deadline = setTimeout(() => {
        controller.abort();
        setResult({ input, attempt, state: "error", message: unavailable });
      }, 8000);
      try {
        const data = await apiGet(`${path}/username-availability?${query}`, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setResult({ input, attempt, state: data.available ? "available" : "taken", message: data.message });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ input, attempt, state: "error",
            message: error.status === 429 ? error.message : unavailable });
        }
      } finally { clearTimeout(deadline); }
    }, 450);
    return () => { clearTimeout(timer); clearTimeout(deadline); controller.abort(); };
  }, [input, username, applicationId, valid, attempt]);

  if (!username) return { state: "empty" };
  if (!valid) return { state: "invalid",
    message: username.startsWith("char_") ? "char_ ile başlayan kullanıcı adları ayrılmıştır." : "3–30 küçük harf, sayı veya alt çizgi girin." };
  if (result?.input !== input || result.attempt !== attempt) {
    return { state: "checking", message: "Kullanıcı adı kontrol ediliyor…" };
  }
  return {
    ...result,
    message: result.state === "available" ? "Kullanıcı adı kullanılabilir." : result.message,
    retry: () => setAttempt(value => value + 1),
    markTaken: message => setResult({ input, attempt, state: "taken", message }),
  };
}

function ApplicationForm({ editing, onDone, cancel, busy, setBusy }) {
  const form = useRef(null);
  const [work, setWork] = useState("");
  const [workPage, setWorkPage] = useState(1);
  const [works, setWorks] = useState(null);
  const [workRetry, setWorkRetry] = useState(0);
  const [name, setName] = useState(editing?.characterName || "");
  const [username, setUsername] = useState({ value: editing?.username || "" });
  const [consent, setConsent] = useState(false);
  const [media, setMedia] = useState({
    avatar: editing?.avatarAsset ? { id: editing.avatarAsset } : null,
    banner: editing?.bannerAsset ? { id: editing.bannerAsset } : null,
  });
  const [error, setError] = useState("");
  const usernameStatus = useUsernameAvailability(username, editing?._id);
  const usernameId = useId();
  const usernameInvalid = ["invalid", "taken"].includes(usernameStatus.state);
  const workResult = works?.page === workPage ? works : null;
  const canSave = usernameStatus.state === "available" && !media.avatar?.invalid && !media.banner?.invalid
    && (editing || (work && name.trim() && consent));

  useEffect(() => {
    if (editing) {
      form.current.focus({ preventScroll: true });
      form.current.scrollIntoView({ block: "start" });
      return;
    }
    const controller = new AbortController();
    apiGet(`${path}/works?page=${workPage}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setWorks({ page: workPage, data });
    }).catch(error => {
      if (!controller.signal.aborted) setWorks({ page: workPage, error: error.message });
    });
    return () => controller.abort();
  }, [editing, workPage, workRetry]);

  function change(kind, entry) {
    setMedia(current => ({ ...current, [kind]: entry }));
  }

  function turnWorkPage(nextPage) {
    setWork("");
    setWorkPage(nextPage);
  }

  async function save(event) {
    event.preventDefault();
    if (!canSave || busy) return;
    setBusy(true);
    setError("");
    try {
      const body = { username: username.value };
      for (const [kind] of imageFields) {
        const entry = media[kind];
        let id = entry?.id;
        if (entry?.file && !id) {
          const payload = new FormData();
          payload.set("file", entry.file);
          try {
            ({ id } = await apiPost(`${path}/images/${kind}`, payload));
            change(kind, { file: entry.file, id });
          } catch (failure) {
            change(kind, { ...entry, error: failure.status ? failure.message : "Görsel yüklenemedi. Yeniden deneyin.",
              invalid: invalidImageCodes.has(failure.data?.code) });
            return;
          }
        }
        body[`${kind}Asset`] = id || null;
      }
      if (editing) await apiPatch(`${path}/${editing._id}`, body);
      else await apiPost(path, { ...body, workId: work, characterName: name.trim(), authorConsent: consent });
      onDone(editing ? "Başvuru güncellendi." : "Başvuru değerlendirmeye gönderildi.");
    } catch (failure) {
      if (failure.data?.code === "USERNAME_TAKEN") {
        usernameStatus.markTaken(failure.message);
      } else {
        setError(failure.message);
      }
    } finally { setBusy(false); }
  }

  return <form className="ca-card ca-form" onSubmit={save} ref={form} tabIndex={-1} aria-labelledby={`${usernameId}-title`}>
    <h2 id={`${usernameId}-title`}>{editing ? "Başvuruyu düzenle" : "Yeni karakter başvurusu"}</h2>
    {error && <p className="ca-notice ca-notice--error" role="alert">{error}</p>}
    <fieldset disabled={busy}>
      {editing ? <p className="ca-muted">{editing.characterName}{editing.work?.title && ` · ${editing.work.title}`}</p> : <>
        <label className="ca-field">Yayımlanmış eseriniz
          <select className="ca-control" required value={work} onChange={event => setWork(event.target.value)} disabled={!workResult?.data?.items.length}>
            <option value="">{workResult ? "Eser seçin" : "Eserler yükleniyor…"}</option>
            {workResult?.data?.items.map(item => <option key={item._id} value={item._id}>{item.title}</option>)}
          </select>
        </label>
        {workResult?.error && <div className="ca-actions">
          <p className="ca-field-error" role="alert">{workResult.error}</p>
          <button className="explore-button" type="button" onClick={() => { setWorks(null); setWorkRetry(value => value + 1); }}>Eserleri yeniden yükle</button>
        </div>}
        {workResult?.data?.items.length === 0 && <p className="ca-muted">Başvuru için yayımlanmış bir eseriniz olmalı.</p>}
        {(workPage > 1 || workResult?.data?.hasMore) && <div className="ca-actions">
          <button className="explore-button" type="button" disabled={workPage === 1} onClick={() => turnWorkPage(workPage - 1)}>Önceki eserler</button>
          <button className="explore-button" type="button" disabled={!workResult?.data?.hasMore} onClick={() => turnWorkPage(workPage + 1)}>Sonraki eserler</button>
        </div>}
        <label className="ca-field">Karakterin adı ve soyadı
          <input className="ca-control" type="text" required maxLength={100} value={name} onChange={event => setName(event.target.value)} />
        </label>
      </>}
      <div className="ca-field">
        <label htmlFor={usernameId}>Karakter kullanıcı adı</label>
        <input className="ca-control" id={usernameId} name="username" type="text" required pattern="[a-z0-9_]{3,30}" maxLength={30}
          value={username.value} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="ornek_karakter"
          aria-invalid={usernameInvalid} aria-describedby={`${usernameId}-help ${usernameId}-status`}
          onChange={event => {
            const value = event.target.value.toLowerCase();
            if (username.value !== value) setUsername({ value });
          }} />
        <small className="ca-muted" id={`${usernameId}-help`}>Küçük harf, sayı veya alt çizgi kullanın. En az 3, en fazla 30 karakter.</small>
        <p className={`ca-username-status ca-username-status--${usernameStatus.state}`} id={`${usernameId}-status`} role="status">
          {usernameStatus.message}
        </p>
        {usernameStatus.state === "error" && <button type="button" className="ca-text-button" onClick={usernameStatus.retry}>Yeniden kontrol et</button>}
      </div>
      <div className="ca-image-section">
        <h3>Profil görselleri</h3>
        <p className="ca-muted">İsteğe bağlı. Her görsel en fazla 3 MB olmalı. JPEG, PNG veya WebP kullanın.</p>
        <div className="ca-images">
          {imageFields.map(([kind, label, hint, icon]) => <ImageInput key={kind} kind={kind} label={label} hint={hint}
            icon={icon} entry={media[kind]} change={change} />)}
        </div>
      </div>
      {!editing && <label className="ca-consent">
        <input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} />
        <span>Eserimin bu özellik için yapay zekâ ile işlenmesine ve karakterim için bağımsız bir sosyal hesap oluşturulmasına izin veriyorum.</span>
      </label>}
      <div className="ca-actions">
        <button className="explore-button explore-button-primary" type="submit" disabled={!canSave}>
          {busy ? "Kaydediliyor…" : editing ? "Değişiklikleri kaydet" : "Başvuruyu gönder"}
        </button>
        {editing && <button className="explore-button" type="button" onClick={cancel}>Vazgeç</button>}
      </div>
    </fieldset>
  </form>;
}

function ApplicationOverview({ quota }) {
  return <div className="ca-overview">
    <section className="ca-card ca-quota" aria-label="Karakter hakları">
      <dl>
        <div><dt>Kullanılabilir karakter hakkı</dt><dd>{quota.available}</dd></div>
        <div><dt>Değerlendirmedeki başvuru</dt><dd>{quota.pending}</dd></div>
      </dl>
      <p className="ca-muted">{!quota.entitled
        ? "Yeni başvuru için etkin abonelik veya ücretsiz karakter hakkı gerekir."
        : "Değerlendirmedeki her başvuru bir karakter hakkı ayırır."}</p>
    </section>
    <section className="ca-card ca-process" aria-label="Başvuru süreci">
      <h2>Başvuru nasıl ilerler?</h2>
      <ol>
        <li><ClipboardCheck aria-hidden="true" size={18} /><div><strong>Değerlendirme</strong><p>Atölye ekibi başvurunuzu inceler.</p></div></li>
        <li><Search aria-hidden="true" size={18} /><div><strong>Karakter keşfi</strong><p>Onaydan sonra karakterin kişiliği, ilişkileri ve anlatım tarzı eserden çıkarılır.</p></div></li>
        <li><Sparkles aria-hidden="true" size={18} /><div><strong>Etkinleştirme</strong><p>Hazırlık tamamlandığında karakter kendi hesabıyla etkin olabilir.</p></div></li>
      </ol>
    </section>
  </div>;
}

const applicationStatus = {
  pending: ["Değerlendirmede", "Bu aşamada başvurunuzu düzenleyebilirsiniz."],
  approved: ["Onaylandı", "Karakter hazırlığı bekleniyor."],
  rejected: ["Reddedildi", ""],
  withdrawn: ["İzin geri çekildi", ""],
};

function ApplicationItem({ item, edit, withdraw, busy }) {
  let [status, description] = applicationStatus[item.status] || ["Durum bilinmiyor", ""];
  const profile = item.characterProfile;
  if (item.status === "approved") {
    if (profile?.status === "archived") description = "Karakter profili arşivlendi.";
    else if (profile?.status === "paused") description = "Karakter hesabı duraklatıldı.";
    else if (profile?.status === "active" && profile.aiState === "ready") description = "Karakter hesabı etkin.";
  }

  return <li className="ca-application">
    <div className="ca-application-head">
      <div><h3>{item.characterName}</h3>{item.username && <span className="ca-muted">@{item.username}</span>}</div>
      <span className={`ca-status ca-status--${item.status}`}>{status}</span>
    </div>
    <p className="ca-application-meta">
      <span>{item.work?.title || "Eser bilgisi yok"}</span>
      <time dateTime={item.createdAt}>{formatDate.format(new Date(item.createdAt))}</time>
    </p>
    {description && <p className="ca-muted">{description}</p>}
    {item.reviewNote && <div className="ca-review"><strong>Değerlendirme notu</strong><p>{item.reviewNote}</p></div>}
    <div className="ca-actions">
      {item.characterUser && profile?.status !== "archived" && <Link className="explore-button" to={`/profile/${item.characterUser}`}>Karakter profili</Link>}
      {item.status === "pending" && <button className="explore-button" type="button" disabled={busy} onClick={() => edit(item)}>Düzenle</button>}
      {["pending", "approved"].includes(item.status) && <button className="ca-text-button" type="button" disabled={busy}
        onClick={() => withdraw(item)}>İzni geri çek</button>}
    </div>
  </li>;
}

export default function CharacterApplications() {
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [version, refresh] = useState(0);
  const [formVersion, resetForm] = useState(0);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const currentPage = data?.page === page;
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([apiGet(`${path}/entitlements`, { signal: controller.signal }),
      apiGet(`${path}?page=${page}`, { signal: controller.signal })])
      .then(([quota, applications]) => {
        if (!controller.signal.aborted) setData({ quota, ...applications, page });
      })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [page, version]);

  function done(message) {
    setError("");
    setNotice(message);
    setEditing(null);
    resetForm(value => value + 1);
    setPage(1);
    refresh(value => value + 1);
  }

  async function withdraw(item) {
    if (!window.confirm("Bu başvuru için verdiğiniz izni geri çekmek istiyor musunuz?")) return;
    setWithdrawing(true);
    setError("");
    try { await apiPost(`${path}/${item._id}/withdraw`); done("İzin geri çekildi."); }
    catch (error) { setError(error.message); }
    finally { setWithdrawing(false); }
  }

  function turnPage(nextPage) {
    setError("");
    setPage(nextPage);
  }

  return <section className="ca-page" aria-labelledby="ca-title">
    <h2 id="ca-title">Karakter başvuruları <span className="explore-beta">Beta</span></h2>
    {error && <div className="ca-notice ca-notice--error" role="alert">
      {error} <button className="ca-text-button" type="button" onClick={() => { setError(""); refresh(value => value + 1); }}>Yeniden yükle</button>
    </div>}
    {notice && <p className="ca-notice" role="status">{notice}</p>}
    {!data && !error && <p role="status">Başvurular yükleniyor…</p>}
    {data && <>
      <ApplicationOverview quota={data.quota} />
      {(editing || data.quota.available > 0)
        ? <ApplicationForm key={editing?._id || `new-${formVersion}`} editing={editing} onDone={done}
          cancel={() => setEditing(null)} busy={saving || withdrawing} setBusy={setSaving} />
        : <section className="ca-card"><h2>Yeni karakter başvurusu</h2>
          <p className="ca-muted">Kullanılabilir karakter hakkınız olduğunda yeni başvuru yapabilirsiniz.</p>
        </section>}
      <section className="ca-card" aria-labelledby="ca-my-applications">
        <h2 id="ca-my-applications">Başvurularım</h2>
        {!currentPage && !error && <p role="status">Başvurular yükleniyor…</p>}
        {currentPage && (data.items.length ? <ul className="ca-application-list">
          {data.items.map(item => <ApplicationItem key={item._id} item={item} edit={setEditing}
            withdraw={withdraw} busy={saving || withdrawing} />)}
        </ul> : <p className="ca-muted">{page === 1 ? "Henüz karakter başvurunuz yok." : "Bu sayfada başvuru bulunamadı."}</p>)}
        {(page > 1 || data.hasMore) && <div className="ca-actions ca-pagination" aria-label="Başvuru sayfaları" role="group">
          <button className="explore-button" type="button" disabled={page === 1} onClick={() => turnPage(page - 1)}>Önceki</button>
          <span>Sayfa {page}</span>
          <button className="explore-button" type="button" disabled={!currentPage || !data.hasMore} onClick={() => turnPage(page + 1)}>Sonraki</button>
        </div>}
      </section>
    </>}
  </section>;
}
