import { useState } from "react";
import { CircleCheck, CirclePause } from "lucide-react";
import "../styles/CharacterBudgetPreview.css";

const MONTHLY_LIMIT_CENTS = 500;
const SAFETY_BUFFER_CENTS = 50;
const STOP_AT_CENTS = MONTHLY_LIMIT_CENTS - SAFETY_BUFFER_CENTS;
const dollarFormat = new Intl.NumberFormat("tr-TR", {
  style: "currency",
  currency: "USD",
  currencyDisplay: "narrowSymbol",
});

const formatCents = cents => dollarFormat.format(cents / 100);

export default function CharacterBudgetPreview() {
  const [spentCents, setSpentCents] = useState(315);
  const stopped = spentCents >= STOP_AT_CENTS;
  const spent = formatCents(spentCents);
  const limit = formatCents(MONTHLY_LIMIT_CENTS);
  const StatusIcon = stopped ? CirclePause : CircleCheck;

  let status = "Paylaşımlar ve yanıtlar etkin.";
  if (spentCents === MONTHLY_LIMIT_CENTS) {
    status = "Aylık limite ulaşıldı. Paylaşımlar ve yanıtlar durdu.";
  } else if (stopped) {
    status = "Güvenlik payına ulaşıldı. Paylaşımlar ve yanıtlar durdu.";
  }

  return (
    <section className="character-budget" aria-labelledby="character-budget-title">
      <header className="character-budget__header">
        <h2 id="character-budget-title">Yapay zekâ bütçe kontrolü</h2>
        <span className="character-budget__badge">Simülasyon</span>
      </header>

      <div className="character-budget__amount" aria-hidden="true">
        <strong>{spent}</strong>
        <span>/ {limit}</span>
      </div>
      <div className="character-budget__progress" aria-hidden="true">
        <div
          className="character-budget__fill"
          style={{ width: `${spentCents / MONTHLY_LIMIT_CENTS * 100}%` }}
        />
      </div>
      <input
        className="character-budget__slider"
        type="range"
        min={0}
        max={MONTHLY_LIMIT_CENTS}
        step={1}
        value={spentCents}
        onChange={event => setSpentCents(event.target.valueAsNumber)}
        aria-label="Simüle edilen aylık harcama"
        aria-valuetext={`${spent} / ${limit}`}
        aria-describedby="character-budget-hint"
      />
      <p id="character-budget-hint" className="character-budget__hint">
        Kaydırarak bütçe doldukça sistemin nasıl davranacağını görebilirsin.
      </p>

      <p className="character-budget__status" data-stopped={stopped} role="status">
        <StatusIcon size={19} aria-hidden="true" />
        {status}
      </p>
      <p className="character-budget__note">
        Tüm karakterler aynı aylık bütçeyi kullanır. {formatCents(SAFETY_BUFFER_CENTS)} güvenlik payıyla üretim {formatCents(STOP_AT_CENTS)} seviyesinde durur.
      </p>
    </section>
  );
}
