import { useEffect, useState } from "react";
import { apiGetApplicationImage } from "../lib/api";
import "../styles/CharacterApplications.css";

export default function CharacterApplicationPreview({ id, alt }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let url;
    apiGetApplicationImage(id, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setResult({ id, url });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ id, error: true });
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [id]);
  if (!id) return null;
  if (result?.id !== id) return <small role="status">Görsel yükleniyor…</small>;
  if (result.error) return <small role="alert">Görsel önizlemesi yüklenemedi.</small>;
  return <img className="character-application-preview" src={result.url} alt={alt} />;
}
