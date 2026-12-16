import { useContext, useId } from "react";
import { Moon, Sun } from "lucide-react";
import { WebAppearanceContext } from "../lib/webAppearance";
import "../styles/AuthFrame.css";

export default function AuthFrame({ title, description, quote, children }) {
  const { theme, changeTheme } = useContext(WebAppearanceContext);
  const titleId = useId();
  const isNight = theme === "night-library";
  const toggleLabel = isNight ? "Açık temaya geç" : "Gece Kütüphanesi temasına geç";

  return <main className="auth-page" data-web-theme={theme}>
    <div className="auth-layout">
      <div className="auth-brand">ACB Atölyesi</div>
      <figure className="auth-quote">
        <blockquote>{quote}</blockquote>
        <figcaption>— Atölye ruhu</figcaption>
      </figure>
      <section className="auth-card" aria-labelledby={titleId}>
        <header className="auth-heading">
          <div className="auth-title-row">
            <h1 id={titleId}>{title}</h1>
            <button type="button" className="auth-theme-toggle" aria-label={toggleLabel} title={toggleLabel}
              onClick={() => changeTheme(isNight ? "light" : "night-library")}>
              {isNight ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </button>
          </div>
          {description && <p>{description}</p>}
        </header>
        {children}
      </section>
    </div>
  </main>;
}
