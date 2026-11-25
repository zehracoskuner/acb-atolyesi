import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, FileText, Link2, PencilLine, Trash2, X } from "lucide-react";
import { PLOTWORLD_SCENE_AI_ENABLED } from "../../../../shared/features.js";
import { STATUS_META, VOLUME_META } from "./constants";
import ConfirmDialog from "./ConfirmDialog";

export default function DetailPanel({
  node,
  counts,
  actMeta = {},
  closeRef,
  onClose,
  onConnect,
  onEdit,
  onDelete,
  onButterfly,
  workId,
}) {
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);

  const status  = STATUS_META[node.data.status] || STATUS_META.idea;
  const actInfo = actMeta[node.data.act] || { label: node.data.act || "—", color: "#888" };
  const volume = VOLUME_META[node.data.volume];
  const accent = node.data.isAlternative ? "#a66b21" : actInfo.color;

  /* Karakter listesi */
  const chars = node.data.chars || [];

  return (
    <div className="pw-detail" role="complementary" aria-label="Sahne detayı">

      {/* Perde renk şeridi */}
      <div
        className="pw-detail-stripe"
        style={{ background: accent }}
        aria-hidden="true"
      />

      <div className="pw-detail-inner">

        {/* ── Üst ── */}
        <div className="pw-detail-top">
          <span
            className="pw-detail-act-badge"
            style={{ "--detail-accent": accent }}
          >
            {node.data.isAlternative ? `${actInfo.label} · Alternatif dal` : actInfo.label}
          </span>
          <button
            ref={closeRef}
            className="pw-icon-btn pw-detail-close"
            onClick={onClose}
            aria-label="Sahne detayını kapat"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Başlık */}
        <h2 className="pw-detail-title">{node.data.label}</h2>

        <div className="pw-divider" aria-hidden="true" />

        {/* Açıklama */}
        {node.data.desc && (
          <div className="pw-detail-section">
            <div className="pw-detail-label">Açıklama</div>
            <div className="pw-detail-value">{node.data.desc}</div>
          </div>
        )}

        {/* Amaç */}
        {node.data.goal && (
          <div className="pw-detail-section">
            <div className="pw-detail-label">Sahne Amacı</div>
            <div className="pw-detail-value pw-detail-goal">
              {node.data.goal}
            </div>
          </div>
        )}

        {/* Karakterler */}
        {chars.length > 0 && (
          <div className="pw-detail-section">
            <div className="pw-detail-label">Karakterler</div>
            <div className="pw-detail-chips" role="list">
              {chars.map(c => (
                <span key={c} className="pw-detail-chip" role="listitem">{c}</span>
              ))}
            </div>
          </div>
        )}

        {/* Durum + Bağlantılar */}
        <div className="pw-detail-row">
          <div className="pw-detail-section">
            <div className="pw-detail-label">Durum</div>
            <div className="pw-detail-value pw-detail-status">
              <span
                className="pw-status-dot"
                style={{ background: status.color }}
                aria-hidden="true"
              />
              {status.label}
            </div>
          </div>
          <div className="pw-detail-section">
            <div className="pw-detail-label">Bağlantılar</div>
            <div className="pw-detail-value">
              <span aria-label={`${counts.out} çıkan bağlantı`}>→ {counts.out}</span>
              {" · "}
              <span aria-label={`${counts.in} giren bağlantı`}>← {counts.in}</span>
            </div>
          </div>
          {volume && <div className="pw-detail-section">
            <div className="pw-detail-label">Tahmini hacim</div>
            <div className="pw-detail-value">{volume.label} · {volume.pages}</div>
          </div>}
        </div>

        {/* AI davet kartı */}
        {PLOTWORLD_SCENE_AI_ENABLED && <div className="pw-ai-card" aria-label="AI önerileri">
          <div className="pw-ai-header">
            <span className="pw-ai-icon" aria-hidden="true">✦</span>
            <span className="pw-ai-label">Kelebek Etkisi</span>
          </div>
          <div className="pw-ai-text">
            Bu sahne farklı bitseydi hikâye nereye giderdi?
            Karakter kararları ve duygusal ton nasıl değişirdi?
          </div>
        </div>

        }
        {/* Aksiyonlar */}
        <div className="pw-detail-actions">
          <button
            className="pw-btn pw-btn--detail"
            onClick={() => navigate(`/work/${workId}/scene/${node.id}`, {
              state: { plotPath: `/work/${workId}/plot` },
            })}
            aria-label="Sahne detay sayfasına git"
          >
            <FileText size={17} aria-hidden="true" /> Sahneyi aç <ArrowUpRight className="pw-action-end" size={16} aria-hidden="true" />
          </button>
          <button
            className="pw-btn pw-btn--ghost"
            onClick={onConnect}
          >
            <Link2 size={16} aria-hidden="true" /> Bağlantı ekle
          </button>
          <button
            className="pw-btn pw-btn--ghost"
            onClick={onEdit}
          >
            <PencilLine size={16} aria-hidden="true" /> Düzenle
          </button>
          {PLOTWORLD_SCENE_AI_ENABLED && (<button
            className="pw-btn pw-btn--ai"
            onClick={onButterfly}
          >
            🦋 Kelebek Etkisi
          </button>)}
          <button
            className="pw-btn pw-btn--danger-ghost"
            onClick={() => setConfirm(true)}
          >
            <Trash2 size={16} aria-hidden="true" /> Sahneyi sil
          </button>
        </div>

      </div>

      {/* Silme onayı */}
      {confirm && (
        <ConfirmDialog
          message="Bu sahneyi ve tüm bağlantılarını silmek istediğinden emin misin?"
          onConfirm={() => { setConfirm(false); onDelete(); }}
          onCancel={() => setConfirm(false)}
        />
      )}
    </div>
  );
}
