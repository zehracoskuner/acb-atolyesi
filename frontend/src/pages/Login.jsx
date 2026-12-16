// src/pages/Login.jsx
import { useState, useEffect } from "react";
import axios from "axios";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { consumeLoginReturn, rememberLoginReturn } from "../lib/loginReturn";
import { completeWebLogin } from "../lib/auth";
import { membershipStep } from "../lib/terms";
import AuthFrame from "../components/AuthFrame";

import { API_BASE as API } from "../lib/apiBase";

const Eye = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
  </svg>
);
const EyeOff = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
    <line x1="1" y1="1" x2="23" y2="23"/>
  </svg>
);
const GoogleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
  </svg>
);

export default function Login() {
  const [searchParams] = useSearchParams();

  const [email, setEmail]   = useState("");
  const [sifre, setSifre]   = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [mesaj, setMesaj]   = useState(null);
  const [loading, setLoad]  = useState(false);
  const navigate = useNavigate();
  useEffect(() => { rememberLoginReturn(new URLSearchParams(window.location.search).get("returnTo")); }, []);

  const [verifyHata, setVerifyHata]             = useState(false);
  const [verifyBilgi, setVerifyBilgi]           = useState(false);
  const [tekrarGonderildi, setTekrarGonderildi] = useState(false);
  const [tekrarBekleniyor, setTekrarBekleniyor] = useState(false);

  useEffect(() => {
    document.title = "Giriş Yap · ACB Atölyesi";
    if (searchParams.get("verified") === "true") setVerifyBilgi(true);
    const googleError = searchParams.get('error');
    if (googleError === 'google-link-required') {
      setMesaj({ type: 'error', text: 'ACB şifrenle giriş yap ve Google hesabını Ayarlar’dan bağla. Şifren yoksa “Şifremi unuttum”u kullan.' });
    } else if (googleError === 'google-conflict') {
      setMesaj({ type: 'error', text: 'Google kimliğin doğrulanamadı. Mevcut giriş yöntemini kullan veya desteğe başvur.' });
    } else if (googleError === 'google') {
      setMesaj({ type: 'error', text: 'Google girişi tamamlanamadı. Tekrar deneyebilirsin.' });
    }
  }, [searchParams]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoad(true);
    setMesaj(null);
    setVerifyHata(false);
    setTekrarGonderildi(false);

    try {
      const { data } = await axios.post(`${API}/auth/login`, { email, sifre, rememberMe, web: true }, { withCredentials: true });
      await completeWebLogin();
      setMesaj({ type: "ok", text: "Giriş başarılı, yönlendiriliyorsunuz…" });
      navigate(membershipStep(data.user) || consumeLoginReturn(), { replace: true });
    } catch (err) {
      const data   = err.response?.data;
      const status = err.response?.status;

      if (status === 403 && data?.code === "EMAIL_NOT_VERIFIED") {
        setVerifyHata(true);
      } else if (data?.provider === "google") {
        setMesaj({ type: "google", text: data.message });
      } else {
        setMesaj({ type: "err", text: data?.message || err.message || "Giriş başarısız." });
      }
    } finally {
      setLoad(false);
    }
  };

  // email state'inden okur — form submit edilmeden tıklanırsa boş gitmez
  const handleTekrarGonder = async () => {
    if (!email || tekrarBekleniyor) return;
    setTekrarBekleniyor(true);
    setMesaj(null);
    setTekrarGonderildi(false);
    try {
      await axios.post(`${API}/auth/resend-verification`, { email });

      setTekrarGonderildi(true);
      setVerifyHata(false);
    } catch (err) {
      setMesaj({ type: "err", text: err.response?.data?.message || "E-posta gönderilemedi. Tekrar deneyebilirsin." });
      setVerifyHata(true);
    } finally {
      setTekrarBekleniyor(false);
    }
  };

  return (
    <AuthFrame
      title={<>Hoş geldin,<br/><em>yazar.</em></>}
      description="Hesabına giriş yap ve yazmaya devam et"
      quote={<>“Yazmak, görünmez olanı<br/>görünür kılmaktır.”</>}
    >

      {/* E-posta doğrulandı */}
      {verifyBilgi && (
        <div style={base.msgOk}>
          ✓ E-postanız doğrulandı. Artık giriş yapabilirsiniz.
        </div>
      )}

      {/* E-posta doğrulanmamış */}
      {verifyHata && !tekrarGonderildi && (
        <div style={{ ...base.msgErr, display: "flex", flexDirection: "column", gap: ".4rem" }}>
          <span>E-posta adresiniz henüz doğrulanmadı.</span>
          <span style={{ fontSize: ".75rem", color: "#7a6e5f" }}>
            Mail gelmediyse <strong>spam/gereksiz klasörünü</strong> kontrol edin.
          </span>
          <button
            type="button"
            onClick={handleTekrarGonder}
            disabled={tekrarBekleniyor}
            style={{
              background:    "none",
              border:        "none",
              color:         "#a32d2d",
              fontWeight:    600,
              cursor:        "pointer",
              padding:       0,
              textAlign:     "left",
              fontFamily:    "'DM Sans', sans-serif",
              fontSize:      ".78rem",
              textDecoration: "underline",
            }}
          >
            {tekrarBekleniyor ? "Gönderiliyor..." : "Doğrulama e-postasını tekrar gönder →"}
          </button>
        </div>
      )}

      {/* Tekrar gönderildi */}
      {tekrarGonderildi && (
        <div style={{...base.msgOk, borderLeftColor: "#9a8e80", background: "#f5f0e8", color: "#1a1209"}}>
          Doğrulama e-postası gönderildi. Lütfen gelen kutunuzu kontrol edin.
        </div>
      )}

      {/* Standart mesajlar */}
      {mesaj && mesaj.type === "google" ? (
        <div style={{ ...base.msgErr, borderColor: "#4285F4", background: "#f0f4ff", color: "#1a1209" }}>
          {mesaj.text}
          <button
            type="button"
            style={{
              display:    "block",
              marginTop:  ".5rem",
              background: "none",
              border:     "none",
              color:      "#4285F4",
              fontWeight: 600,
              cursor:     "pointer",
              padding:    0,
              fontFamily: "'DM Sans', sans-serif",
              fontSize:   ".78rem",
            }}
            onClick={() => window.location.href = `${API}/auth/google?rememberMe=${rememberMe}`}
          >
            Google ile giriş yap →
          </button>
        </div>
      ) : mesaj ? (
        <div style={mesaj.type === "ok" ? base.msgOk : base.msgErr}>{mesaj.text}</div>
      ) : null}

      <form onSubmit={handleSubmit}>
        <div style={base.field}>
          <label htmlFor="login-email" style={base.label}>E-posta</label>
          <input
            type="email"
            id="login-email"
            className="auth-input"
            placeholder="birisi@ornek.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
        </div>
        <div style={base.field}>
          <div style={base.labelRow}>
            <label htmlFor="login-password" style={base.label}>Şifre</label>
            <Link to="/sifremi-unuttum" style={base.forgot}>Şifremi unuttum</Link>
          </div>
          <div style={base.pwWrap}>
            <input
              type={showPw ? "text" : "password"}
              id="login-password"
              className="auth-input auth-password"
              placeholder="••••••••"
              value={sifre}
              onChange={e => setSifre(e.target.value)}
              required
              autoComplete="current-password"
            />
            <button
              type="button"
              style={base.pwToggle}
              aria-label={showPw ? "Şifreyi gizle" : "Şifreyi göster"}
              onClick={() => setShowPw(v => !v)}
            >
              {showPw ? <EyeOff/> : <Eye/>}
            </button>
          </div>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: ".5rem", fontSize: ".85rem", marginBottom: ".4rem", cursor: "pointer" }}>
          <input type="checkbox" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} disabled={loading} aria-describedby="remember-help" />
          Oturumu açık tut
        </label>
        <p id="remember-help" style={{ fontSize: ".75rem", color: "#7a6e5f", marginBottom: "1rem", lineHeight: 1.5 }}>
          Bu cihazda 30 gün açık kalır. Ortak cihazlarda işaretleme. Google ile giriş için de geçerlidir.
        </p>
        <button
          type="submit"
          className="auth-submit"
          disabled={loading}
        >
          {loading ? "Giriş yapılıyor…" : "Giriş Yap"}
        </button>
      </form>

      <div style={base.orRow}>
        <span style={base.orLine}/>
        <span style={base.orText}>ya da</span>
        <span style={base.orLine}/>
      </div>

      <button
        type="button"
        className="auth-google"
        onClick={() => window.location.href = `${API}/auth/google?rememberMe=${rememberMe}`}
      >
        <GoogleIcon/> Google ile devam et
      </button>

      <p style={base.switchTxt}>
        Hesabın yok mu?{" "}
        <Link to="/register" style={base.switchLink}>Hemen kayıt ol</Link>
      </p>
    </AuthFrame>
  );
}

/* ── Base stiller ── */
const base = {
  msgOk:       { padding: ".5rem .75rem", borderRadius: 4, marginBottom: ".9rem", fontSize: ".78rem", borderLeft: "2.5px solid #0f6e56", background: "#e8f5f0", color: "#0f6e56" },
  msgErr:      { padding: ".5rem .75rem", borderRadius: 4, marginBottom: ".9rem", fontSize: ".78rem", borderLeft: "2.5px solid #a32d2d", background: "#fdf0f0", color: "#a32d2d" },
  field:       { marginBottom: "1.1rem" },
  labelRow:    { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: ".4rem" },
  label:       { display: "block", fontSize: ".75rem", fontWeight: 600, color: "var(--auth-muted)", marginBottom: ".4rem" },
  forgot:      { fontSize: ".75rem", color: "var(--auth-accent)", textDecoration: "underline", textUnderlineOffset: ".18em" },
  pwWrap:      { position: "relative" },
  pwToggle:    { position: "absolute", right: ".3rem", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", borderRadius: 4, cursor: "pointer", color: "var(--auth-muted)", padding: ".55rem", display: "flex" },
  orRow:       { display: "flex", alignItems: "center", gap: ".6rem", marginBottom: "1rem" },
  orLine:      { flex: 1, height: 1, background: "var(--auth-border)" },
  orText:      { fontSize: ".75rem", color: "var(--auth-muted)" },
  switchTxt:   { textAlign: "center", fontSize: ".82rem", color: "var(--auth-muted)" },
  switchLink:  { color: "var(--auth-accent)", fontWeight: 600, textDecoration: "underline", textUnderlineOffset: ".18em" },
};
