import { rememberLoginReturn } from "../lib/loginReturn";
// src/pages/Register.jsx
import { useState, useEffect } from "react";
import axios from "axios";
import { useNavigate, Link } from "react-router-dom";
import AuthFrame from "../components/AuthFrame";
import TermsAcceptance from "../components/TermsAcceptance";
import { TERMS_VERSION } from "../lib/terms";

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
const EnvelopeIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#8b2500" strokeWidth="1.5">
    <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
    <polyline points="22,6 12,13 2,6"/>
  </svg>
);

export default function Register() {
  useEffect(() => { rememberLoginReturn(new URLSearchParams(window.location.search).get("returnTo")); }, []);
  const [form, setForm]     = useState({ kullaniciAdi: "", email: "", sifre: "" });
  const [showPw, setShowPw] = useState(false);
  const [mesaj, setMesaj]   = useState(null);
  const [loading, setLoad]  = useState(false);
  const [verified, setVerified] = useState(false);
  const [mailGonderimHatasi, setMailGonderimHatasi] = useState(false);
  const [tekrarYukleniyor, setTekrarYukleniyor] = useState(false);
  const [tekrarMesaj, setTekrarMesaj] = useState(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const navigate = useNavigate();
  const quote = <>“Her büyük hikâye,<br/>tek bir cümleyle başlar.”</>;

  useEffect(() => { document.title = "Kayıt Ol · ACB Atölyesi"; }, []);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const pwScore = (() => {
    const v = form.sifre;
    return [v.length >= 6, /[A-Z]/.test(v), /[0-9]/.test(v), v.length >= 10].filter(Boolean).length;
  })();
  const pwLabel = ["", "Çok kısa", "Zayıf", "İyi", "Güçlü"][pwScore];
  const pwColor = pwScore <= 1 ? "#a32d2d" : pwScore <= 2 ? "#ba7517" : "#0f6e56";
  const barColor = (i) => {
    if (i >= pwScore) return "#e8e2d8";
    return pwScore <= 1 ? "#e24b4a" : pwScore <= 2 ? "#ef9f27" : "#1d9e75";
  };
  const userHint = (() => {
    const v = form.kullaniciAdi;
    if (!v) return null;
    if (v.length < 3) return { text: "En az 3 karakter", color: "var(--auth-muted)" };
    if (/[^a-zA-Z0-9_]/.test(v)) return { text: "Sadece harf, rakam ve _ kullanılabilir", color: "#a32d2d" };
    return { text: "Kullanıcı adı uygun", color: "#0f6e56" };
  })();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!termsAccepted) { setMesaj({ type: "err", text: "Kayıt için sözleşmeyi kabul etmelisiniz." }); return; }
    if (form.sifre.length < 6) { setMesaj({ type: "err", text: "Şifre en az 6 karakter olmalı." }); return; }
    setLoad(true); setMesaj(null);
    try {
      await axios.post(`${API}/auth/register`, { ...form, termsAccepted, termsVersion: TERMS_VERSION }, { withCredentials: true });
      setMailGonderimHatasi(false);
      setVerified(true);
    } catch (err) {
      if (err.response?.data?.code === "TERMS_VERSION_MISMATCH") setTermsAccepted(false);
      if (err.response?.data?.accountCreated && err.response?.data?.code === "EMAIL_SEND_FAILED") {
        setVerified(true);
        setMailGonderimHatasi(true);
      } else {
        setMesaj({ type: "err", text: err.response?.data?.message || "Kayıt başarısız." });
      }
    } finally { setLoad(false); }
  };

  const handleTekrarGonder = async () => {
    if (tekrarYukleniyor) return;
    setTekrarYukleniyor(true);
    setTekrarMesaj(null);
    try {
      await axios.post(`${API}/auth/resend-verification`, { email: form.email });
      setMailGonderimHatasi(false);
      setTekrarMesaj({ type: "ok", text: "İstek işlendi. Adres doğrulama bekliyorsa e-postanı kontrol et." });
    } catch (err) {
      setMailGonderimHatasi(true);
      setTekrarMesaj({ type: "err", text: err.response?.data?.message || "E-posta gönderilemedi. Tekrar deneyebilirsin." });
    } finally {
      setTekrarYukleniyor(false);
    }
  };

  /* ── E-posta doğrulama ekranı ── */
  if (verified) return (
    <AuthFrame title={<>E-postanı <em>doğrula</em></>} quote={quote}>
      <div style={{ textAlign: "center" }}>
        <div style={s.envCircle}><EnvelopeIcon/></div>
        <p style={{...s.formSub, marginBottom:"1.5rem"}}>
          <strong style={{color:"#1a1209"}}>{form.email}</strong> adresin için doğrulama işlemi bekleniyor.<br/>
          {mailGonderimHatasi
            ? "Hesabın oluşturuldu ancak e-posta servisinde hata oluştu. Aşağıdan tekrar deneyebilirsin."
            : "E-postandaki 24 saat geçerli bağlantıyı açarak hesabını doğrula. Doğrulamadan giriş yapamazsın."}
        </p>
        {tekrarMesaj && <div style={tekrarMesaj.type === "ok" ? s.msgOk : s.msgErr}>{tekrarMesaj.text}</div>}
        <button className="auth-submit" onClick={() => navigate("/login")}>Giriş sayfasına git</button>
        <p style={{...s.switchTxt, marginTop:".75rem"}}>
          E-posta gelmediyse{" "}
          <button type="button" style={s.textBtn} onClick={handleTekrarGonder} disabled={tekrarYukleniyor}>
            {tekrarYukleniyor ? "Gönderiliyor..." : "tekrar gönder"}
          </button>
        </p>
      </div>
    </AuthFrame>
  );

  return (
    <AuthFrame title={<>Atölyeye<br/><em>katıl.</em></>} description="Ücretsiz hesap oluştur, yazmaya başla" quote={quote}>
      {mesaj && <div style={mesaj.type === "ok" ? s.msgOk : s.msgErr}>{mesaj.text}</div>}

      <form onSubmit={handleSubmit}>
        <div style={s.field}>
          <label htmlFor="register-username" style={s.label}>Kullanıcı adı</label>
          <input id="register-username" type="text" className="auth-input" placeholder="yazaradi"
            value={form.kullaniciAdi} onChange={e => set("kullaniciAdi", e.target.value)} required autoComplete="username"/>
          {userHint && <p style={{...s.hint, color: userHint.color}}>{userHint.text}</p>}
        </div>
        <div style={s.field}>
          <label htmlFor="register-email" style={s.label}>E-posta</label>
          <input id="register-email" type="email" className="auth-input" placeholder="yazar@ornek.com"
            value={form.email} onChange={e => set("email", e.target.value)} required autoComplete="email"/>
        </div>
        <div style={s.field}>
          <label htmlFor="register-password" style={s.label}>Şifre</label>
          <div style={s.pwWrap}>
            <input id="register-password" type={showPw ? "text" : "password"} className="auth-input auth-password"
              placeholder="En az 6 karakter" value={form.sifre}
              onChange={e => set("sifre", e.target.value)} required autoComplete="new-password"/>
            <button type="button" style={s.pwToggle} aria-label={showPw ? "Şifreyi gizle" : "Şifreyi göster"} onClick={() => setShowPw(v=>!v)}>
              {showPw ? <EyeOff/> : <Eye/>}
            </button>
          </div>
          {form.sifre && (
            <>
              <div style={s.strengthRow}>{[0,1,2,3].map(i=><div key={i} style={{...s.strengthBar,background:barColor(i)}}/>)}</div>
              <p style={{...s.hint,color:pwColor}}>{pwLabel}</p>
            </>
          )}
        </div>
        <p style={s.terms}>
          Kayıt olarak{" "}<Link to="/kullanim-sartlari" style={s.termsLink}>Kullanım Şartları</Link>{" "}ve{" "}<Link to="/gizlilik" style={s.termsLink}>Gizlilik Politikası</Link>'nı kabul etmiş olursun.{" "}<Link to="/etik-kurallar" style={s.termsLink}>Etik Kuralları</Link> okumayı unutma.
        </p>
        <TermsAcceptance checked={termsAccepted} onChange={setTermsAccepted} disabled={loading} />
        <button type="submit" className="auth-submit" disabled={loading || !termsAccepted}>
          {loading ? "Hesap oluşturuluyor…" : "Hesap Oluştur"}
        </button>
      </form>

      <div style={s.orRow}><span style={s.orLine}/><span style={s.orText}>ya da</span><span style={s.orLine}/></div>
      <button className="auth-google" onClick={() => window.location.href = `${API}/auth/google`}>
        <GoogleIcon/> Google ile devam et
      </button>
      <p style={s.terms}>Google ile yeni kayıtta sözleşme kabulü profil tamamlama adımında alınır.</p>
      <p style={s.switchTxt}>
        Zaten hesabın var mı?{" "}<Link to="/login" style={s.switchLink}>Giriş yap</Link>
      </p>
    </AuthFrame>
  );
}

const s = {
  envCircle:   { width:56, height:56, borderRadius:"50%", border:"1.5px solid #e2ddd6", background:"#fff", display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 1.25rem" },
  formSub:     { fontSize:".82rem", color:"var(--auth-muted)", lineHeight:1.5 },
  msgOk:       { padding:".5rem .75rem", borderRadius:4, marginBottom:".9rem", fontSize:".78rem", borderLeft:"2.5px solid #0f6e56", background:"#e8f5f0", color:"#0f6e56" },
  msgErr:      { padding:".5rem .75rem", borderRadius:4, marginBottom:".9rem", fontSize:".78rem", borderLeft:"2.5px solid #a32d2d", background:"#fdf0f0", color:"#a32d2d" },
  field:       { marginBottom:"1.1rem" },
  label:       { display:"block", fontSize:".7rem", fontWeight:500, color:"var(--auth-muted)", letterSpacing:".07em", textTransform:"uppercase", marginBottom:".4rem" },
  pwWrap:      { position:"relative" },
  pwToggle:    { position:"absolute", right:".3rem", top:"50%", transform:"translateY(-50%)", background:"none", border:"none", cursor:"pointer", color:"var(--auth-muted)", padding:".55rem", display:"flex", borderRadius:4 },
  strengthRow: { display:"flex", gap:3, marginTop:".35rem" },
  strengthBar: { flex:1, height:2.5, borderRadius:2 },
  hint:        { fontSize:".7rem", marginTop:".3rem" },
  terms:       { fontSize:".7rem", color:"var(--auth-muted)", lineHeight:1.55, marginBottom:"1rem" },
  termsLink:   { color:"#8b2500", textDecoration:"none" },
  orRow:       { display:"flex", alignItems:"center", gap:".6rem", marginBottom:"1rem" },
  orLine:      { flex:1, height:1, background:"var(--auth-border)" },
  orText:      { fontSize:".7rem", color:"var(--auth-muted)", letterSpacing:".05em" },
  switchTxt:   { textAlign:"center", fontSize:".78rem", color:"var(--auth-muted)" },
  switchLink:  { color:"#1a1209", fontWeight:500, textDecoration:"none" },
  textBtn:     { background:"none", border:"none", cursor:"pointer", color:"#1a1209", fontWeight:500, fontSize:".78rem", padding:0, fontFamily:"'DM Sans',sans-serif" },
};
