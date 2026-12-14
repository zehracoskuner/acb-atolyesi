// src/pages/SifremiUnuttum.jsx
import { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";

import { API_BASE as API } from "../lib/apiBase";

export default function SifremiUnuttum() {
  const { state } = useLocation();
  const [email,   setEmail]   = useState(state?.email || "");
  const [sent,    setSent]    = useState(false);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState("");

  useEffect(() => { document.title = "Şifremi Unuttum · ACB Atölyesi"; }, []);

  async function handle(e) {
    e.preventDefault();
    if (!email.includes("@")) { setError("Geçerli bir e-posta adresi girin."); return; }
    setLoading(true); setError("");
    try {
      const response = await fetch(`${API}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.message || 'Şu anda kod istenemedi. Biraz sonra tekrar dene.');
      }
      setSent(true);
    } catch (error) {
      setError(error.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={pg.wrap}>
      <div style={pg.card}>
        {/* Logo */}
        <div style={pg.logoRow}>
          <span style={pg.dot} />
          <span style={pg.logoText}>ACB Atölyesi</span>
        </div>

        {!sent ? (
          <>
            <h1 style={pg.title}>Şifreni mi <em style={pg.em}>unuttun?</em></h1>
            <p style={pg.sub}>Şifre sıfırlama kodu istemek için e-posta adresini gir.</p>

            {error && <div style={pg.errBox}>{error}</div>}

            <form onSubmit={handle}>
              <div style={pg.group}>
                <label htmlFor="recovery-email" style={pg.label}>E-posta</label>
                <input
                  id="recovery-email"
                  type="email"
                  style={pg.input}
                  placeholder="yazar@ornek.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              <button type="submit" style={{ ...pg.btn, opacity: loading ? .6 : 1 }} disabled={loading}>
                {loading ? "Gönderiliyor…" : "Sıfırlama kodu iste"}
              </button>
            </form>
          </>
        ) : (
          <div style={{ textAlign: "center" }}>
            <div style={pg.successIcon}>✉</div>
            <h2 style={{ ...pg.title, fontSize: "1.4rem" }}>Sıfırlama <em style={pg.em}>kodu</em></h2>
            <p style={{ ...pg.sub, marginBottom: "1.5rem" }}>
              Adres şifre sıfırlamaya uygunsa e-postana bir kod gelecek. Gelen kutunu ve spam klasörünü kontrol et.
            </p>
            <Link to="/sifre-sifirla" state={{ email: email.trim() }} style={{ ...pg.btn, display: "block", textDecoration: "none", marginBottom: 12 }}>Kodu gir</Link>
            <button
              style={{ ...pg.btn, background: "transparent", color: "#8b2500", border: "1px solid rgba(139,37,0,.25)" }}
              onClick={() => setSent(false)}
            >
              Tekrar gönder
            </button>
          </div>
        )}

        <p style={pg.footer}>
          <Link to="/login" style={pg.link}>← Giriş sayfasına dön</Link>
        </p>
      </div>

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,700;1,400&family=DM+Sans:wght@400;500&display=swap');
        * { box-sizing: border-box; }
        input:focus { border-color: #8b2500 !important; box-shadow: 0 0 0 3px rgba(139,37,0,.09) !important; background: #fff !important; outline: none; }
      `}</style>
    </div>
  );
}

const pg = {
  wrap: { minHeight: "100vh", background: "#f0ebe2", display: "flex", alignItems: "center", justifyContent: "center", padding: "clamp(16px, 4vw, 32px)", fontFamily: "'DM Sans', sans-serif" },
  card: { background: "#faf8f4", border: "1px solid #e2ddd6", borderRadius: 10, padding: "clamp(20px, 5vw, 40px) clamp(18px, 4vw, 36px)", width: "100%", maxWidth: 400 },
  logoRow: { display: "flex", alignItems: "center", gap: 6, marginBottom: "2rem" },
  dot: { display: "inline-block", width: 7, height: 7, borderRadius: "50%", background: "#8b2500" },
  logoText: { fontFamily: "'Playfair Display', serif", fontSize: "1rem", fontWeight: 700, color: "#1a1209" },
  title: { fontFamily: "'Playfair Display', serif", fontSize: "1.65rem", fontWeight: 700, color: "#1a1209", lineHeight: 1.2, margin: "0 0 .4rem" },
  em: { fontStyle: "italic", color: "#8b2500", fontWeight: 400 },
  sub: { fontSize: ".83rem", color: "#9a8e80", lineHeight: 1.6, margin: "0 0 1.5rem" },
  errBox: { padding: ".5rem .75rem", background: "#fdf0f0", borderLeft: "2.5px solid #a32d2d", borderRadius: 4, fontSize: ".78rem", color: "#a32d2d", marginBottom: ".9rem" },
  group: { marginBottom: "1.1rem" },
  label: { display: "block", fontSize: ".7rem", fontWeight: 500, color: "#9a8e80", letterSpacing: ".07em", textTransform: "uppercase", marginBottom: ".4rem" },
  input: { width: "100%", padding: ".62rem .85rem", border: "1.5px solid #e2ddd6", borderRadius: 6, fontFamily: "'DM Sans', sans-serif", fontSize: "1rem", color: "#1a1209", background: "#fff", transition: "border .18s" },
  btn: { width: "100%", padding: ".72rem", background: "#1a1209", color: "#f5f0e8", border: "none", borderRadius: 6, fontFamily: "'DM Sans', sans-serif", fontSize: ".82rem", fontWeight: 500, letterSpacing: ".05em", cursor: "pointer", marginBottom: "1rem", transition: "background .18s" },
  successIcon: { width: 52, height: 52, borderRadius: "50%", border: "1.5px solid #e2ddd6", background: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.3rem", margin: "0 auto 1.25rem" },
  footer: { textAlign: "center", margin: "1rem 0 0", fontSize: ".78rem" },
  link: { color: "#8b2500", textDecoration: "none", fontWeight: 500 },
};
