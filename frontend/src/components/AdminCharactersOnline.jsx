import { useEffect, useId, useState } from "react";
import { adminDelete, adminGet, adminPatch, adminPost, adminPut } from "../lib/api";
import { characterImageAccept, validateCharacterImage } from "../lib/characterImageUpload";
import CharacterApplicationPreview from "./CharacterApplicationPreview";
import "../styles/AdminCharactersOnline.css";

const base = "/characters-online";
const sections = { profiles: "Karakterler", applications: "Başvurular", plans: "Paketler", grants: "Ücretsiz haklar", ai: "Yapay zekâ" };
const applicationStates = { pending: "Bekleyen", approved: "Onaylanan", rejected: "Reddedilen", withdrawn: "Geri çekilen" };
const dates = new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short" });
const displayDate = value => value ? dates.format(new Date(value)) : "—";
const authorName = author => author?.kullaniciAdi || author?.email || "Kullanıcı bulunamadı";
const localDateTime = value => {
  const date = new Date(value);
  return new Date(+date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, -1);
};

function useAdminRead(path, revision = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!path) return;
    let current = true;
    adminGet(base + path)
      .then(data => { if (current) setResult({ path, revision, data }); })
      .catch(error => { if (current) setResult({ path, revision, error: error.message }); });
    return () => { current = false; };
  }, [path, revision]);
  return result?.path === path && result.revision === revision ? result : { loading: !!path };
}

function useMutation() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  async function run(operation, success) {
    setBusy(true);
    setMessage(null);
    try {
      await operation();
      setMessage({ text: success });
      return true;
    } catch (error) {
      setMessage({ text: error.message, error: true });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, message, run };
}

function Feedback({ result }) {
  const message = result.error || result.message?.text || (result.loading ? "Yükleniyor…" : "");
  return message && <p className="adm-co-message" role={result.error || result.message?.error ? "alert" : "status"}>{message}</p>;
}

function Pagination({ page, totalPages, onPage }) {
  if (page <= 1 && totalPages <= 1) return null;
  return <div className="adm-btn-row adm-co-pagination">
    <button type="button" className="adm-btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>Önceki</button>
    <span>{page} / {Math.max(page, totalPages)}</span>
    <button type="button" className="adm-btn" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Sonraki</button>
  </div>;
}

function Records({ path, revision, headings, render }) {
  const [page, setPage] = useState(1);
  const result = useAdminRead(`${path}${path.includes("?") ? "&" : "?"}page=${page}`, revision);
  return <>
    <Feedback result={result} />
    {result.data?.items.length > 0 && <div className="adm-table-wrap adm-co-table">
      <table className="adm-table">
        <thead><tr>{headings.map(heading => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
        <tbody>{result.data.items.map(render)}</tbody>
      </table>
    </div>}
    {result.data?.items.length === 0 && <div className="adm-empty">Kayıt bulunamadı.</div>}
    {result.data && <Pagination page={page} totalPages={result.data.pagination.totalPages} onPage={setPage} />}
  </>;
}

function RecordPicker({ label, path, value, onSelect, describe, minimum = 0 }) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = search.trim();
  const result = useAdminRead(query.length < minimum ? null : `${path}${path.includes("?") ? "&" : "?"}q=${encodeURIComponent(query)}&page=${page}`);
  return <div className="adm-co-picker">
    <label htmlFor={id}>{label}</label>
    <input className="adm-search" aria-label={`${label} ara`} type="search" maxLength={100} value={search}
      onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder={minimum ? `En az ${minimum} karakter` : "Ara"} />
    <select id={id} className="adm-filter-select" value={value?._id || ""} onChange={event => {
      const picked = result.data?.items.find(item => item._id === event.target.value);
      onSelect(picked || null);
    }}>
      <option value="">Seçin</option>
      {value && !result.data?.items.some(item => item._id === value._id) && <option value={value._id}>{describe(value)}</option>}
      {result.data?.items.map(item => <option key={item._id} value={item._id}>{describe(item)}</option>)}
    </select>
    <Feedback result={result} />
    {result.data?.items.length === 0 && <small>Sonuç bulunamadı.</small>}
    {result.data && <Pagination page={page} totalPages={result.data.pagination.totalPages} onPage={setPage} />}
  </div>;
}

function CharacterProfileEditor({ row, close, onSaved }) {
  const id = row.user._id;
  const path = `${base}/profiles/${id}`;
  const [media, setMedia] = useState({ avatar: row.user.avatarUrl, banner: row.user.bannerImage });
  const mutation = useMutation();
  async function save(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const body = { username: values.get("username").trim().toLowerCase(), displayName: values.get("displayName"), bio: values.get("bio") };
    if (await mutation.run(() => adminPatch(path, body), "Profil kaydedildi.")) onSaved();
  }
  async function changeImage(kind, file) {
    const endpoint = `${path}/media/${kind}`;
    let response;
    const done = await mutation.run(async () => {
      if (file) {
        const validationError = validateCharacterImage(file);
        if (validationError) throw new Error(validationError);
        const body = new FormData();
        body.set("file", file);
        response = await adminPost(endpoint, body);
      } else {
        response = await adminDelete(endpoint);
      }
    }, file ? "Görsel güncellendi." : "Görsel kaldırıldı.");
    if (done) {
      setMedia(current => ({ ...current, [kind]: response.url }));
      onSaved();
    }
  }
  return <section className="adm-co-form" aria-label="Karakter profilini düzenle">
    <div className="adm-section-head"><h3 className="adm-section-title">{row.displayName || row.characterName} · Profil</h3>
      <button type="button" className="adm-btn" onClick={close} disabled={mutation.busy}>Kapat</button></div>
    <Feedback result={mutation} />
    <form className="adm-co-editor" onSubmit={save}>
      <fieldset className="adm-co-fields" disabled={mutation.busy}>
        <label>Görünen ad<input name="displayName" className="adm-search" required maxLength={100} defaultValue={row.displayName || row.characterName} /></label>
        <label>Kullanıcı adı<input name="username" className="adm-search" required minLength={3} maxLength={30} defaultValue={row.user.kullaniciAdi} /></label>
      </fieldset>
      <label>Biyografi<textarea className="adm-modal-textarea" name="bio" maxLength={500} defaultValue={row.user.bio || ""} /></label>
      <button className="adm-btn adm-btn--approve" disabled={mutation.busy}>Profili kaydet</button>
    </form>
    <div className="adm-co-fields">
      {[["avatar", "Profil fotoğrafı"], ["banner", "Profil banner’ı"]].map(([kind, label]) => <div className="adm-co-editor" key={kind}>
        <label>{label}<input className="adm-search" type="file" accept={characterImageAccept} disabled={mutation.busy}
          onChange={event => {
            const file = event.target.files[0];
            event.target.value = "";
            if (file) void changeImage(kind, file);
          }} /></label>
        {media[kind] && <>
          <img className="character-application-preview" src={media[kind]} alt={label} />
          <button type="button" className="adm-btn" disabled={mutation.busy} onClick={() => changeImage(kind)}>Görseli kaldır</button>
        </>}
      </div>)}
    </div>
  </section>;
}

const journalVisibility = { public: "Herkese açık", followers: "Takipçilere özel", private: "Gizli" };

function CharacterJournalEditor({ row, close }) {
  const path = `/profiles/${row.user._id}/logs`;
  const [editing, edit] = useState(null);
  const [revision, refresh] = useState(0);
  const mutation = useMutation();
  async function save(content, visibility) {
    if (await mutation.run(() => adminPatch(`${base}${path}/${editing._id}`, { content, visibility }), "Günlük kaydedildi.")) {
      edit(null);
      refresh(value => value + 1);
    }
  }
  async function hide(item) {
    if (await mutation.run(() => adminPatch(`${base}${path}/${item._id}`, { visibility: "private" }),
      "Günlük yayından kaldırıldı.")) {
      if (editing?._id === item._id) edit(null);
      refresh(value => value + 1);
    }
  }
  return <section className="adm-co-form" aria-label="Karakter günlüğünü yönet">
    <div className="adm-section-head"><h3 className="adm-section-title">{row.displayName || row.characterName} · Günlük</h3>
      <button type="button" className="adm-btn" disabled={mutation.busy} onClick={close}>Kapat</button></div>
    <Feedback result={mutation} />
    {editing && <form className="adm-co-editor" key={editing._id} onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      void save(values.get("content"), values.get("visibility"));
    }}>
      <label>Günlük metni<textarea name="content" className="adm-modal-textarea" required maxLength={800} defaultValue={editing.content} /></label>
      <label>Görünürlük<select name="visibility" className="adm-filter-select" defaultValue={editing.visibility}>
        {Object.entries(journalVisibility).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <div className="adm-btn-row">
        <button type="button" className="adm-btn" onClick={() => edit(null)} disabled={mutation.busy}>Vazgeç</button>
        <button className="adm-btn adm-btn--approve" disabled={mutation.busy}>Günlüğü kaydet</button>
      </div>
    </form>}
    <Records path={path} revision={revision} headings={["Tarih", "İçerik", "Görünürlük", "İşlem"]} render={item => <tr key={item._id}>
      <td>{displayDate(item.createdAt)}</td><td>{item.content.slice(0, 120)}{item.content.length > 120 && "…"}</td><td>{journalVisibility[item.visibility]}</td>
      <td><div className="adm-btn-row">
        <button type="button" className="adm-btn" disabled={mutation.busy} onClick={() => edit(item)}>Düzenle</button>
        {item.visibility !== "private" && <button type="button" className="adm-btn adm-btn--reject" disabled={mutation.busy}
          onClick={() => hide(item)}>Yayından kaldır</button>}
      </div></td>
    </tr>} />
  </section>;
}

function CharacterProfiles() {
  const [revision, refresh] = useState(0);
  const [showPilot, setShowPilot] = useState(false);
  const [work, setWork] = useState(null);
  const [name, setName] = useState("");
  const [pilotUsername, setPilotUsername] = useState("");
  const [editing, setEditing] = useState(null);
  const [journal, setJournal] = useState(null);
  const mutation = useMutation();
  async function create(event) {
    event.preventDefault();
    if (await mutation.run(() => adminPost(base + "/pilots", {
      workId: work._id, characterName: name.trim(), username: pilotUsername.trim(),
    }), "Pilot karakter hazır.")) {
      setName("");
      setPilotUsername("");
      setShowPilot(false);
      refresh(value => value + 1);
    }
  }
  async function changeActivity(row) {
    const status = row.status === "active" ? "paused" : "active";
    const message = row.status === "archived" ? "Profil yayına geri alındı. Karakter duraklatılmış durumda."
      : status === "paused" ? "Karakter duraklatıldı." : "Karakter etkinleştirildi.";
    if (await mutation.run(() => adminPatch(`${base}/profiles/${row.user._id}/activity`, { status: row.status === "archived" ? "paused" : status }),
      message)) refresh(value => value + 1);
  }
  async function archive(row) {
    if (!window.confirm(`${row.characterName} profilini yayından kaldırmak istiyor musunuz? Profil sonradan geri alınabilir.`)) return;
    if (await mutation.run(() => adminDelete(`${base}/profiles/${row.user._id}`), "Profil yayından kaldırıldı.")) refresh(value => value + 1);
  }
  return <>
    <div className="adm-section-head">
      <h3 className="adm-section-title">Karakter hesapları</h3>
      <button type="button" className="adm-btn" aria-expanded={showPilot} onClick={() => { setEditing(null); setJournal(null); setShowPilot(!showPilot); }}>Profil ekle</button>
    </div>
    {showPilot && <form className="adm-co-form" onSubmit={create}>
      <small>Pilot, hesabınıza tanımlanmış geçerli karakter kotasını kullanır.</small>
      <RecordPicker label="Kendi yayımlanmış eseriniz" path="/pilot-works" value={work} onSelect={setWork} describe={item => item.title} />
      <label>Karakter adı<input className="adm-search" required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Kullanıcı adı<input className="adm-search" required pattern="[a-z0-9_]{3,30}" maxLength={30} placeholder="kevin_wylde"
        value={pilotUsername} onChange={event => setPilotUsername(event.target.value.toLowerCase())} /></label>
      <button className="adm-btn adm-btn--approve" disabled={mutation.busy || !work || !name.trim()}>Pilot karakteri oluştur</button>
    </form>}
    {editing && <CharacterProfileEditor key={editing._id} row={editing} close={() => setEditing(null)} onSaved={() => refresh(value => value + 1)} />}
    {journal && <CharacterJournalEditor key={journal._id} row={journal} close={() => setJournal(null)} />}
    <Feedback result={mutation} />
    <Records path="/profiles" revision={revision} headings={["Karakter", "Eser", "Yazar", "Faaliyet", "İşlem"]}
      render={row => <tr key={row._id}>
        <td>{row.displayName || row.characterName}{row.user && <small>@{row.user.kullaniciAdi}</small>}{row.activationSource === "admin_pilot" && <small>Pilot</small>}</td>
        <td>{row.work?.title || "Eser bulunamadı"}</td><td>{authorName(row.author)}</td>
        <td><span className={`adm-badge adm-badge--${row.status === "active" ? "green" : "ghost"}`}>{row.status === "archived" ? "Yayından kaldırıldı" : row.status === "active" ? "Etkin" : "Duraklatıldı"}</span>
          {row.aiState !== "ready" && <small>Yapay zekâ hazırlığı bekleniyor</small>}
          {row.status === "active" && row.work?.status !== "published" && <small>Eser yayında değil</small>}
          {row.status === "active" && (!row.subscription || grantStatus(row.subscription) !== "Geçerli") && <small>Geçerli abonelik hakkı yok</small>}
          {row.subscription?.endsAt && <small>Hak bitişi {displayDate(row.subscription.endsAt)}</small>}
        </td>
        <td><div className="adm-btn-row">
          <button type="button" className="adm-btn" disabled={mutation.busy || !row.user}
            onClick={() => changeActivity(row)}>{row.status === "archived" ? "Geri al" : row.status === "active" ? "Duraklat" : "Yeniden etkinleştir"}</button>
          <button type="button" className="adm-btn" disabled={mutation.busy || !row.user}
            onClick={() => {
              setShowPilot(false);
              setJournal(null);
              setEditing(row);
            }}>Profili düzenle</button>
          <button type="button" className="adm-btn" disabled={mutation.busy || !row.user} onClick={() => {
            setShowPilot(false);
            setEditing(null);
            setJournal(row);
          }}>Günlüğü yönet</button>
          {row.status !== "archived" && <button type="button" className="adm-btn adm-btn--reject"
            disabled={mutation.busy || !row.user} onClick={() => archive(row)}>Profili yayından kaldır</button>}
        </div></td>
      </tr>} />
  </>;
}

function ApplicationDetail({ id, close, onReview }) {
  const [note, setNote] = useState("");
  const result = useAdminRead(`/applications/${id}`);
  const mutation = useMutation();
  const item = result.data?.item;
  async function review(decision) {
    if (await mutation.run(() => adminPost(`${base}/applications/${id}/review`, { decision, note: note.trim(), expectedUpdatedAt: item.updatedAt }),
      decision === "approved" ? "Başvuru onaylandı." : "Başvuru reddedildi.")) onReview(decision);
  }
  return <section className="adm-co-form" aria-label="Başvuru ayrıntıları">
    <div className="adm-section-head">
      <h3 className="adm-section-title">{item?.characterName || "Başvuru ayrıntıları"}</h3>
      <button type="button" className="adm-btn" onClick={close}>Kapat</button>
    </div>
    <Feedback result={result} />
    <Feedback result={mutation} />
    {item && <>
      <dl className="adm-co-details">
        <dt>Eser</dt><dd>{item.work?.title || "Eser bulunamadı"}</dd>
        <dt>Yazar</dt><dd>{authorName(item.author)}</dd>
        <dt>Durum</dt><dd>{applicationStates[item.status]}</dd>
        <dt>Yazar izni</dt><dd>{displayDate(item.authorConsentAt)}</dd>
        {item.username && <><dt>İstenen kullanıcı adı</dt><dd>@{item.username}</dd></>}
        <dt>Profil fotoğrafı</dt><dd>{item.characterUser?.avatarUrl
          ? <img className="character-application-preview" src={item.characterUser.avatarUrl} alt="Karakter profil fotoğrafı" />
          : item.status === "pending" && item.avatarAsset
            ? <CharacterApplicationPreview id={item.avatarAsset} alt="Başvuru profil fotoğrafı" /> : "—"}</dd>
        <dt>Profil banner’ı</dt><dd>{item.characterUser?.bannerImage
          ? <img className="character-application-preview" src={item.characterUser.bannerImage} alt="Karakter profil banner’ı" />
          : item.status === "pending" && item.bannerAsset
            ? <CharacterApplicationPreview id={item.bannerAsset} alt="Başvuru profil banner’ı" /> : "—"}</dd>
        {item.consentWithdrawnAt && <><dt>İznin geri çekildiği tarih</dt><dd>{displayDate(item.consentWithdrawnAt)}</dd></>}
        {item.reviewedAt && <><dt>Değerlendiren</dt><dd>{authorName(item.reviewedBy)} · {displayDate(item.reviewedAt)}</dd></>}
        {item.reviewNote && <><dt>Değerlendirme notu</dt><dd>{item.reviewNote}</dd></>}
        {item.characterUser && <><dt>Karakter hesabı</dt><dd>@{item.characterUser.kullaniciAdi}</dd></>}
      </dl>
      {item.status === "pending" && <>
        <label>Değerlendirme notu (ret için zorunlu)
          <textarea className="adm-modal-textarea" value={note} maxLength={500} onChange={event => setNote(event.target.value)} />
        </label>
        <div className="adm-btn-row">
          <button type="button" className="adm-btn adm-btn--approve" disabled={mutation.busy} onClick={() => review("approved")}>Onayla</button>
          <button type="button" className="adm-btn adm-btn--reject" disabled={mutation.busy || !note.trim()} onClick={() => review("rejected")}>Reddet</button>
        </div>
      </>}
    </>}
  </section>;
}

function Applications() {
  const [status, setStatus] = useState("pending");
  const [selected, setSelected] = useState(null);
  const [revision, refresh] = useState(0);
  const [outcome, setOutcome] = useState("");
  return <>
    <div className="adm-search-row">
      <label htmlFor="adm-co-application-status">Başvuru durumu</label>
      <select id="adm-co-application-status" className="adm-filter-select" value={status} onChange={event => {
        setStatus(event.target.value); setSelected(null); setOutcome("");
      }}>{Object.entries(applicationStates).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
    </div>
    <Feedback result={{ message: outcome ? { text: outcome } : null }} />
    {selected && <ApplicationDetail key={selected} id={selected} close={() => setSelected(null)} onReview={decision => {
      setSelected(current => current === selected ? null : current);
      setOutcome(decision === "approved" ? "Başvuru onaylandı." : "Başvuru reddedildi.");
      refresh(value => value + 1);
    }} />}
    <Records key={status} path={`/applications?status=${status}`} revision={revision} headings={["Karakter", "Eser", "Yazar", "Başvuru tarihi", "İşlem"]}
      render={row => <tr key={row._id}>
        <td>{row.characterName}</td><td>{row.work?.title || "Eser bulunamadı"}</td><td>{authorName(row.author)}</td>
        <td>{displayDate(row.createdAt)}</td>
        <td><button type="button" className="adm-btn" onClick={() => { setOutcome(""); setSelected(row._id); }}>Ayrıntıları incele</button></td>
      </tr>} />
  </>;
}

function PlanForm({ plan, save, close, busy }) {
  return <form className="adm-co-form" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    save({
      name: fields.get("name"), visibility: fields.get("visibility"), enabled: fields.get("enabled") === "on",
      activeCharacterLimit: Number(fields.get("activeCharacterLimit")), aiUsageLimit: Number(fields.get("aiUsageLimit")),
      ...(plan._id ? {} : { code: fields.get("code"), kind: fields.get("kind") }),
    });
  }}>
    <h3 className="adm-section-title">{plan._id ? "Paketi düzenle" : "Yeni paket"}</h3>
    <fieldset className="adm-co-fields" disabled={busy}>
      <label>Paket adı<input className="adm-search" name="name" required maxLength={100} defaultValue={plan.name} /></label>
      {!plan._id && <>
        <label>Paket kodu<input className="adm-search" name="code" required placeholder="ornek-paket"
          title="2–50 küçük harf, sayı, tire veya alt çizgi" pattern="[a-z0-9_\x2D]{2,50}" /></label>
        <label>Paket türü<select className="adm-filter-select" name="kind"><option value="free">Ücretsiz</option><option value="paid">Ücretli</option></select></label>
      </>}
      <label>Aktif karakter kotası<input className="adm-search" name="activeCharacterLimit" type="number" min="0" max={Number.MAX_SAFE_INTEGER}
        step="1" required defaultValue={plan.activeCharacterLimit ?? 1} /></label>
      <label>AI kullanım kotası<input className="adm-search" name="aiUsageLimit" type="number" min="0" max={Number.MAX_SAFE_INTEGER}
        step="1" required defaultValue={plan.aiUsageLimit ?? 0} /></label>
      <label>Görünürlük<select className="adm-filter-select" name="visibility" defaultValue={plan.visibility || "private"}>
        <option value="private">Özel</option><option value="public">Herkese açık</option>
      </select></label>
      <label className="adm-co-checkbox"><input name="enabled" type="checkbox" defaultChecked={plan.enabled ?? true} /> Etkin paket</label>
    </fieldset>
    <div className="adm-btn-row">
      <button type="button" className="adm-btn" onClick={close}>Vazgeç</button>
      <button className="adm-btn adm-btn--approve" disabled={busy}>Paketi kaydet</button>
    </div>
  </form>;
}

function Plans() {
  const [editing, setEditing] = useState(null);
  const [revision, refresh] = useState(0);
  const mutation = useMutation();
  async function save(body) {
    if (await mutation.run(() => editing._id ? adminPatch(`${base}/plans/${editing._id}`, body) : adminPost(base + "/plans", body), "Paket kaydedildi.")) {
      setEditing(null);
      refresh(value => value + 1);
    }
  }
  return <>
    <div className="adm-section-head"><h3 className="adm-section-title">Abonelik paketleri</h3>
      <button type="button" className="adm-btn" disabled={mutation.busy} onClick={() => setEditing({})}>Yeni paket</button></div>
    <Feedback result={mutation} />
    {editing && <PlanForm key={editing._id || "new"} plan={editing} save={save} close={() => setEditing(null)} busy={mutation.busy} />}
    <Records path="/plans" revision={revision} headings={["Paket", "Tür", "Aktif karakter kotası", "AI kullanım kotası", "Görünürlük", "Durum", "İşlem"]}
      render={item => <tr key={item._id}><td>{item.name}<small>{item.code}</small></td><td>{item.kind === "free" ? "Ücretsiz" : "Ücretli"}</td>
        <td>{item.activeCharacterLimit}</td><td>{item.aiUsageLimit}</td><td>{item.visibility === "public" ? "Herkese açık" : "Özel"}</td>
        <td>{item.enabled ? "Etkin" : "Kapalı"}</td>
        <td><button type="button" className="adm-btn" disabled={mutation.busy} onClick={() => setEditing(item)}>Düzenle</button></td></tr>} />
  </>;
}

function GrantForm({ grant, save, close, busy }) {
  const [author, setAuthor] = useState(grant.author || null);
  const [plan, setPlan] = useState(null);
  return <form className="adm-co-form" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const start = fields.get("startsAt");
    const end = fields.get("endsAt");
    save(author._id, { endsAt: new Date(end).toISOString(),
      ...(start ? { startsAt: new Date(start).toISOString() } : {}), ...(plan ? { planId: plan._id } : {}) });
  }}>
    <h3 className="adm-section-title">{grant._id ? `${authorName(author)} · Ücretsiz hakkı düzenle` : "Ücretsiz hak tanımla"}</h3>
    {!grant._id && <RecordPicker label="Kullanıcı" path="/authors" minimum={2} value={author} onSelect={setAuthor}
      describe={item => [item.kullaniciAdi, item.email].filter(Boolean).join(" · ")} />}
    <RecordPicker label={grant._id ? `Yeni paket (isteğe bağlı, mevcut paket ${grant.plan?.name || "—"})` : "Ücretsiz paket"}
      path="/plans?forGrant=1" value={plan} onSelect={setPlan} describe={item => `${item.name} (${item.activeCharacterLimit} karakter)`} />
    <fieldset className="adm-co-fields" disabled={busy}>
      <label>Başlangıç (yerel saat)<input className="adm-search" name="startsAt" type="datetime-local" step="0.001"
        defaultValue={grant.startsAt ? localDateTime(grant.startsAt) : ""} /></label>
      <label>Bitiş (yerel saat)<input className="adm-search" name="endsAt" type="datetime-local" step="0.001"
        required defaultValue={grant.endsAt ? localDateTime(grant.endsAt) : ""} /></label>
    </fieldset>
    <div className="adm-btn-row">
      <button type="button" className="adm-btn" onClick={close}>Vazgeç</button>
      <button className="adm-btn adm-btn--approve" disabled={busy || !author || (!grant._id && !plan)}>Hakkı kaydet</button>
    </div>
  </form>;
}

function grantStatus(grant) {
  if (grant.status === "canceled") return "İptal edildi";
  if (grant.status === "expired" || +new Date(grant.endsAt) <= Date.now()) return "Süresi doldu";
  if (grant.status === "pending" || +new Date(grant.startsAt) > Date.now()) return "Başlangıç bekleniyor";
  return "Geçerli";
}

function Grants() {
  const [editing, setEditing] = useState(null);
  const [revision, refresh] = useState(0);
  const mutation = useMutation();
  async function save(authorId, body) {
    if (await mutation.run(() => adminPut(`${base}/grants/${authorId}`, body), "Ücretsiz hak kaydedildi.")) {
      setEditing(null);
      refresh(value => value + 1);
    }
  }
  return <>
    <div className="adm-section-head"><h3 className="adm-section-title">Tanımlanan ücretsiz haklar</h3>
      <button type="button" className="adm-btn" disabled={mutation.busy} onClick={() => setEditing({})}>Ücretsiz hak tanımla</button></div>
    <Feedback result={mutation} />
    {editing && <GrantForm key={editing._id || "new"} grant={editing} save={save} close={() => setEditing(null)} busy={mutation.busy} />}
    <Records path="/grants" revision={revision} headings={["Yazar", "Paket", "Geçerlilik", "Durum", "Kotalar", "İşlem"]}
      render={item => <tr key={item._id}><td>{authorName(item.author)}{item.author?.kullaniciAdi && <small>{item.author.email}</small>}</td>
        <td>{item.plan?.name || "Paket bulunamadı"}</td>
        <td>{displayDate(item.startsAt)}<small>{displayDate(item.endsAt)}</small></td><td>{grantStatus(item)}</td>
        <td>{item.activeCharacterLimit} karakter<small>AI {item.aiUsageUsed} / {item.aiUsageLimit}</small></td>
        <td><button type="button" className="adm-btn" disabled={mutation.busy || !item.author} onClick={() => setEditing(item)}>Düzenle</button></td></tr>} />
  </>;
}

const aiTasks = { initial: "İlk analiz", chapter: "Bölüm analizi", post: "Gönderi", interaction: "Yorum veya cevap" };
const aiStates = {
  queued: "Kuyrukta", running: "Çalışıyor", completed: "Tamamlandı", failed: "Başarısız", skipped: "Atlandı",
  reserved: "Ayrıldı", success: "Tamamlandı", no_action: "İçerik üretilmedi", unknown: "Maliyet bilinmiyor",
};
const usd = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const formatMicros = amount => usd.format(amount / 1_000_000);
const nameOfPilot = profile => profile?.displayName || profile?.characterName || "Karakter bulunamadı";

function CharacterAiBudget() {
  const [revision, refresh] = useState(0);
  const result = useAdminRead("/ai/budget", revision);
  const mutation = useMutation();
  const update = async (operation, message) => {
    if (await mutation.run(operation, message)) refresh(value => value + 1);
  };
  const budget = result.data;
  function save(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    return update(() => adminPatch(`${base}/ai/budget`, {
      limitCents: Math.round(Number(fields.get("limit")) * 100), bufferCents: Math.round(Number(fields.get("buffer")) * 100),
    }), "Aylık bütçe kaydedildi.");
  }
  return <>
    <h3 className="adm-section-title">Aylık yapay zekâ bütçesi</h3>
    <Feedback result={result} />
    <Feedback result={mutation} />
    {budget && <>
      <form className="adm-co-form" onSubmit={save}>
        <label>Aylık limit (USD)<input className="adm-search" name="limit" type="number" min="0" step="0.01" required defaultValue={budget.limitCents / 100} /></label>
        <label>Güvenlik payı (USD)<input className="adm-search" name="buffer" type="number" min="0" step="0.01" required defaultValue={budget.bufferCents / 100} /></label>
        <div className="adm-btn-row"><button type="submit" className="adm-btn adm-btn--primary" disabled={mutation.busy}>Bütçeyi kaydet</button></div>
      </form>
      <p className="adm-co-message">{budget.month} · Hesaplanan harcama {formatMicros(budget.spentMicros)} · Ayrılan {formatMicros(budget.reservedMicros)}
        {budget.unknownMicros > 0 && ` · Maliyeti bilinmeyen çağrılar için ayrılan ${formatMicros(budget.unknownMicros)}`}
        {budget.stopped && " · Bütçe üretime kapalı"}</p>
      <h3 className="adm-section-title">Pilot karakterler</h3>
      {!budget.enabled && <p className="adm-co-message">Yapay zekâ pilotu kapalı.</p>}
      {budget.enabled && budget.pilots.length === 0 && <p className="adm-co-message">Pilot listesinde karakter hesabı yok.</p>}
      {budget.pilots.map(profile => <div className="adm-btn-row" key={profile.user}>
        <span>{nameOfPilot(profile)}</span>
        {profile.analyzed ? <small>Analiz arşivlendi</small> : budget.enabled && profile.status === "active" &&
          <button type="button" className="adm-btn" disabled={mutation.busy} onClick={() => update(
            () => adminPost(`${base}/ai/profiles/${profile.user}/analysis`, {}), "İlk analiz için görev durumu güncellendi.",
          )}>İlk analizi kuyruğa al</button>}
      </div>)}
    </>}
    <h3 className="adm-section-title">Görevler</h3>
    <Records path="/ai/jobs" revision={revision} headings={["Karakter", "Görev", "Durum", "Tarih", "İşlem"]}
      render={item => <tr key={item._id}>
        <td>{nameOfPilot(item.profile)}</td><td>{aiTasks[item.task]}</td>
        <td>{aiStates[item.state]}{item.outcome && <small>{item.outcome}</small>}</td><td>{displayDate(item.createdAt)}</td>
        <td>{budget?.enabled && item.state === "failed" && ["initial", "chapter"].includes(item.task) &&
          <button type="button" className="adm-btn" disabled={mutation.busy} onClick={() => update(
            () => adminPost(`${base}/ai/jobs/${encodeURIComponent(item._id)}/retry`, {}), "Görev tekrar kuyruğa alındı.",
          )}>Yeniden dene</button>}</td>
      </tr>} />
    <h3 className="adm-section-title">API kullanımı</h3>
    <Records path="/ai/usage" revision={revision} headings={["Karakter", "Görev ve model", "Durum", "Giriş", "Çıkış", "Düşünme", "Önbellek", "Hesaplanan maliyet"]}
      render={item => <tr key={item._id}>
        <td>{nameOfPilot(item.profile)}<small>{displayDate(item.createdAt)}</small></td><td>{aiTasks[item.task]}<small>{item.model}</small></td>
        <td>{aiStates[item.status]}{item.errorCode && <small>{item.errorCode}</small>}</td>
        <td>{item.inputTokens ?? "—"}</td><td>{item.outputTokens ?? "—"}</td><td>{item.thinkingTokens ?? "—"}</td><td>{item.cachedTokens ?? "—"}</td>
        <td>{item.costMicros == null ? "—" : formatMicros(item.costMicros)}</td>
      </tr>} />
  </>;
}

const views = { profiles: CharacterProfiles, applications: Applications, plans: Plans, grants: Grants, ai: CharacterAiBudget };

export default function AdminCharactersOnline() {
  const [section, setSection] = useState("profiles");
  const View = views[section];
  return <section className="adm-co" aria-labelledby="adm-co-title">
    <h2 className="adm-section-title" id="adm-co-title">Karakterler Çevrimiçi</h2>
    <nav className="adm-search-row adm-co-nav" aria-label="Karakterler Çevrimiçi bölümleri">
      {Object.entries(sections).map(([key, label]) => <button type="button" className="adm-btn" key={key}
        aria-pressed={section === key} onClick={() => setSection(key)}>{label}</button>)}
    </nav>
    <View />
  </section>;
}
