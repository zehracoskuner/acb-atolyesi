import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { apiGet, apiPatch } from "../../lib/api";
import { DEFAULT_TEMPLATE, STATUS_META, STRUCTURE_TEMPLATES, buildActOrder } from "../plotworld/constants";
import { layoutScenes } from "../plotworld/utils";
import Portrait from "./Portrait";
import "./CharacterArc.css";

const CONSENT_PATH = "/user/chapter-ai-consent";

function ChapterAiConsent() {
  const [enabled, setEnabled] = useState(null);
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    const request = new AbortController();
    apiGet(CONSENT_PATH, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setEnabled(result.enabled === true); })
      .catch(() => { if (!request.signal.aborted) setReadError(true); });
    return () => request.abort();
  }, [attempt]);

  async function updateConsent(value) {
    setSaving(true);
    setFeedback(null);
    try {
      const result = await apiPatch(CONSENT_PATH, { enabled: value });
      setEnabled(result.enabled === true);
      setFeedback({ message: result.enabled ? "İzin kaydedildi." : "İzin geri alındı." });
    } catch {
      setFeedback({ error: true, message: "İzin kaydedilemedi. Tekrar deneyebilirsin." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="cu-arc-consent" aria-labelledby="cu-arc-consent-title">
      <h3 id="cu-arc-consent-title"><ShieldCheck size={18} aria-hidden="true" /> Bölüm analizi izni</h3>
      <p id="cu-arc-consent-description">
        Bu izin, Karakter Arkı analizi istediğinde yayımlanmış bölüm metinlerinin ve kaydedilmiş taslaklarının analiz sağlayıcısına gönderilmesini kapsar.
        Analiz, sağlayıcının veri güvenliği ve saklama koşulları doğrulandığında açılacak.
      </p>
      <label className="cu-arc-consent-option">
        <input type="checkbox" checked={enabled === true} disabled={enabled === null || saving}
          aria-describedby="cu-arc-consent-description" onChange={event => updateConsent(event.target.checked)} />
        Yapay zekânın bölümlerimi okumasına izin veriyorum
      </label>
      {readError ? (
        <div className="cu-arc-retry">
          <p role="alert">Bölüm okuma izni yüklenemedi.</p>
          <button className="cu-button" type="button" onClick={() => { setReadError(false); setAttempt(count => count + 1); }}>
            Tekrar dene
          </button>
        </div>
      ) : (
        <p role="status" className={feedback?.error ? "cu-arc-error" : undefined}>
          {saving ? "İzin kaydediliyor…" : enabled === null ? "İzin yükleniyor…" : feedback?.message}
        </p>
      )}
    </section>
  );
}

function ArcTimeline({ acts, nodes, character, workId }) {
  const scenes = nodes
    .filter(node => node.data.charIds.includes(character.id))
    .sort((a, b) => a.position.x - b.position.x);
  const progress = Object.entries(STATUS_META).map(([key, status]) => ({
    ...status, count: scenes.filter(scene => (scene.data.status || "idea") === key).length,
  })).filter(status => status.count > 0);

  return (
    <>
      <div className="cu-arc-person">
        <Portrait character={character} className="cu-arc-portrait" />
        <div>
          <h3>{character.name}</h3>
          <p>{[character.role, `${scenes.length} sahne`].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      {scenes.length ? (
        <div className="cu-arc-acts">
          {acts.map(act => {
            const actScenes = scenes.filter(scene => scene.data.act === act.id);
            return (
              <section key={act.id} className="cu-arc-act" aria-label={act.label}>
                <h4><span className="cu-arc-dot" style={{ backgroundColor: act.color }} aria-hidden="true" />{act.label}</h4>
                {actScenes.length ? (
                  <ol>
                    {actScenes.map(scene => {
                      const status = STATUS_META[scene.data.status] || STATUS_META.idea;
                      return (
                        <li key={scene.id}>
                          <Link className="cu-arc-scene" to={`/work/${workId}/scene/${scene.id}`} state={{ fromCharacterArc: true }}>
                            <span>
                              <strong>{scene.data.label}</strong>
                              <small><span className="cu-arc-dot" style={{ backgroundColor: status.color }} aria-hidden="true" />{status.label}</small>
                              {scene.data.goal && <span className="cu-arc-goal">{scene.data.goal}</span>}
                            </span>
                            <ArrowUpRight size={16} aria-hidden="true" />
                          </Link>
                        </li>
                      );
                    })}
                  </ol>
                ) : <p>Bu perdede sahne yok.</p>}
              </section>
            );
          })}
        </div>
      ) : <p>Bu karakter henüz hiçbir sahneye eklenmemiş.</p>}
      {progress.length > 0 && (
        <section className="cu-arc-progress" aria-label="Yazım ilerlemesi">
          <h4>Yazım ilerlemesi</h4>
          <div className="cu-arc-progress-bar" aria-hidden="true">
            {progress.map(status => <span key={status.label} style={{ flex: status.count, backgroundColor: status.color }} />)}
          </div>
          <ul role="list">
            {progress.map(status => (
              <li key={status.label}>
                <span className="cu-arc-dot" style={{ backgroundColor: status.color }} aria-hidden="true" /> {status.label} ({status.count})
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export default function CharacterArcPanel({ workId, characters }) {
  const [characterId, setCharacterId] = useState("");
  const [timeline, setTimeline] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const character = characters.find(item => item.id === characterId) ?? characters[0];
  const hasCharacters = characters.length > 0;
  const characterMap = useMemo(() => Object.fromEntries(characters.map(item => [item.id, item])), [characters]);
  const nodes = useMemo(() => timeline ? layoutScenes(timeline.scenes, characterMap, buildActOrder(timeline.acts)) : [], [timeline, characterMap]);

  useEffect(() => {
    if (!hasCharacters) return;
    const request = new AbortController();
    const options = { signal: request.signal };
    Promise.all([apiGet(`/plots/${workId}`, options), apiGet(`/world/${workId}`, options)])
      .then(([plot, world]) => {
        if (request.signal.aborted) return;
        const acts = world.world?.structure?.acts;
        setTimeline({ acts: acts?.length ? acts : STRUCTURE_TEMPLATES[DEFAULT_TEMPLATE].acts, scenes: plot.plot?.scenes || [] });
      })
      .catch(() => { if (!request.signal.aborted) setError(true); });
    return () => request.abort();
  }, [workId, hasCharacters, attempt]);

  return (
    <section className="cu-arc" aria-labelledby="cu-arc-title">
      <div className="cu-arc-content">
        <header className="cu-arc-header">
          <h2 id="cu-arc-title">Karakter Arkı</h2>
          {character && (
            <label>
              <span>Karakter</span>
              <select value={character.id} onChange={event => setCharacterId(event.target.value)}>
                {characters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          )}
        </header>
        <ChapterAiConsent />
        {!character ? <p>Arkını görmek için ilişki haritasından bir karakter ekle.</p>
          : error ? (
            <div className="cu-arc-retry">
              <p role="alert">Sahneler yüklenemedi.</p>
              <button className="cu-button" type="button" onClick={() => { setError(false); setAttempt(count => count + 1); }}>
                Tekrar dene
              </button>
            </div>
          ) : timeline ? <ArcTimeline acts={timeline.acts} nodes={nodes} character={character} workId={workId} />
            : <p role="status">Sahneler yükleniyor…</p>}
      </div>
    </section>
  );
}
