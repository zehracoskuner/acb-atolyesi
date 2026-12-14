import { useState } from "react";
import { Link } from "react-router-dom";
import { CHAPTER_PLAN_MAX_LENGTH } from "../../../../shared/chapterPlan.js";
import { apiPatch } from "../../lib/api";
import "./ChapterPlans.css";

function ChapterPlanCard({ chapter, number, workId }) {
  const [savedPlan, setSavedPlan] = useState(chapter.plan ?? "");
  const [plan, setPlan] = useState(savedPlan);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const title = chapter.title || "Başlıksız bölüm";
  const hasConflict = feedback?.type === "conflict";

  async function savePlan() {
    setSaving(true);
    try {
      const result = await apiPatch(`/plots/${workId}/chapters/${chapter._id}/plan`, {
        plan, expectedPlan: savedPlan,
      }, { timeoutMs: 15000 });
      setSavedPlan(result.plan);
      setFeedback({ type: "success", message: "Kaydedildi." });
    } catch (error) {
      if (error.status === 409 && typeof error.data?.plan === "string") {
        setSavedPlan(error.data.plan);
        setFeedback({ type: "conflict", message: "Plan başka bir oturumda değişti. Son kaydı kontrol et." });
      } else {
        setFeedback({ type: "error", message: error.status === 404
          ? "Bu bölüm artık bulunamıyor."
          : "Plan kaydedilemedi. Tekrar deneyebilirsin." });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="pw-chapter-card">
      <header>
        <span className="pw-chapter-number">{number}. Bölüm</span>
        <h3>{title}</h3>
      </header>
      <textarea
        aria-label={`${number}. bölüm · ${title} planı`}
        placeholder="Bu bölümde neler olacak?"
        maxLength={CHAPTER_PLAN_MAX_LENGTH}
        value={plan}
        readOnly={saving}
        onChange={event => {
          setPlan(event.target.value);
          if (!hasConflict || event.target.value === savedPlan) setFeedback(null);
        }}
      />
      {hasConflict && (
        <details className="pw-chapter-conflict">
          <summary>Son kaydı gör</summary>
          <p>{savedPlan || "Son kayıt boş."}</p>
        </details>
      )}
      <div className="pw-chapter-card-footer">
        <span role="status" className={feedback?.type === "success" ? "" : "pw-chapter-feedback-error"}>
          {saving ? "" : feedback?.message}
        </span>
        <button type="button" className="pw-btn pw-btn--primary" disabled={saving || plan === savedPlan} onClick={savePlan}>
          {saving ? "Kaydediliyor…" : hasConflict ? "Kendi planımı kaydet" : "Kaydet"}
        </button>
      </div>
    </li>
  );
}

export default function ChapterPlans({ chapters, workId, active }) {
  return (
    <section className="pw-chapter-plans" id="pw-chapter-plans" role="tabpanel" aria-labelledby="pw-chapter-plans-tab" hidden={!active}>
      <div className="pw-chapter-plans-content">
        <header className="pw-chapter-plans-header">
          <h2>Bölüm Planı</h2>
          <span>{chapters.length} bölüm</span>
        </header>
        {chapters.length ? (
          <ol className="pw-chapter-grid" role="list">
            {chapters.map((chapter, index) => (
              <ChapterPlanCard key={chapter._id} workId={workId} chapter={chapter} number={index + 1} />
            ))}
          </ol>
        ) : (
          <div className="pw-chapter-plans-empty">
            <p>Henüz bölüm yok. Eklediğin her bölüm için burada bir plan kutusu açılır.</p>
            <Link to={`/work/${workId}/chapters`} className="pw-btn pw-btn--ghost">Bölümlere git</Link>
          </div>
        )}
      </div>
    </section>
  );
}
