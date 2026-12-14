import { notifyNewRegistration } from '../services/activityNotifications.js';
// backend/routes/auth.js
import { validBirthYear } from "../services/matureAccess.js";
import { Router }      from "express";
import bcrypt          from "bcryptjs";
import crypto          from "crypto";
import dns             from "dns/promises";
import passport        from "passport";
import { OAuth2Client } from "google-auth-library";
import rateLimit from "express-rate-limit";
import User            from "../models/User.js";
import { humanAccounts, isHumanAccount } from "../config/accountTypes.js";
import { ensureIdentity } from "../middlewares/ensureAuth.js";
import { TERMS_VERSION, termsStatus, validateTermsAcceptance, newTermsAcceptance } from "../config/terms.js";
import { confirmGoogleLinkPassword, googleError, googleUpsert, hasGoogleIdentity, linkGoogleIdentity } from "../utils/googleUpsert.js";
import { sendVerificationEmail, sendEmailVerifyOtp } from "../services/emailService.js";
import { requestPasswordReset, resetPassword } from "../services/passwordRecovery.js";
import "dotenv/config";
import { authLimiter, registerLimiter, verificationLimiter } from "../middlewares/rateLimiter.js";

import { accountErasureWitness, erasureWitnessAccount, authorizeGoogleLinkSession, cookieOptions, createWebSession, createNativeSession, matchesGoogleLinkSession, requestSession,
  passwordFingerprint, revokeWebSession, startGoogleLinkSession, startGoogleSession, verifyGoogleSession } from "../services/authSession.js";

const router   = Router();
router.use((req, res, next) => {
  for (const field of ['email', 'sifre', 'otp', 'token', 'newPassword', 'kullaniciAdi']) {
    if (req.body?.[field] !== undefined && typeof req.body[field] !== 'string') {
      return res.status(400).json({ message: 'Geçersiz kimlik doğrulama isteği.' });
    }
  }
  next();
});
router.use(['/verify-email-otp', '/reset-password'], authLimiter);
router.use(['/send-verify-otp', '/forgot-password'], registerLimiter);
router.use('/resend-verification', verificationLimiter);
router.post("/logout", async (req, res) => {
  await revokeWebSession(requestSession(req, { ignoreExpiration: true })?.token);
  res.clearCookie('token', cookieOptions());
  res.set("Cache-Control", "no-store");
  res.json({ ok: true });
});

const gClient  = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const SITE_URL =
  process.env.SITE_URL ||
  process.env.CLIENT_URL ||
  (process.env.NODE_ENV === "production" ? "https://xn--acbatlyesi-icb.com" : "http://localhost:5173");

const googleReauthLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, keyGenerator: req => req.user.id,
  standardHeaders: true, legacyHeaders: false, message: { message: 'Çok fazla doğrulama isteği. Biraz sonra tekrar dene.' } });

passport.serializeUser((user, done) => done(null, isHumanAccount(user) ? user._id : false));
passport.deserializeUser(async (id, done) => {
  try { done(null, await User.findOne({ _id: id, ...humanAccounts })); }
  catch (err) { done(err); }
});

// ─── Yardımcı: MX kaydı kontrolü ──────────────────────────────────────────
async function hasMxRecord(email) {
  try {
    const domain  = email.split("@")[1];
    const records = await dns.resolveMx(domain);
    return records && records.length > 0;
  } catch {
    return false;
  }
}

/* ═══════════════════════════════════════════
   GET /api/auth/check-username?q=...
   Kullanıcı adı müsait mi?
═══════════════════════════════════════════ */
router.get("/check-username", async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || q.length < 3)
      return res.json({ available: false, message: "En az 3 karakter olmalı." });

    if (!/^[a-zA-Z0-9_]{3,30}$/.test(q))
      return res.json({ available: false, message: "Sadece harf, rakam ve _ kullanılabilir." });

    const exists = await User.findOne({ kullaniciAdi: q });
    return res.json({
      available: !exists,
      message:   exists ? "Bu kullanıcı adı alınmış." : "Kullanıcı adı müsait!",
    });
  } catch {
    return res.status(500).json({ available: false, message: "Sunucu hatası." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/register
═══════════════════════════════════════════ */
router.post("/register", validateTermsAcceptance, async (req, res) => {
  try {
    const { kullaniciAdi, email, sifre } = req.body;

    if (!kullaniciAdi || !email || !sifre)
      return res.status(400).json({ message: "Tüm alanları doldurun." });

    if (sifre.length < 6)
      return res.status(400).json({ message: "Şifre en az 6 karakter olmalı." });

    if (!/^[a-zA-Z0-9_]{3,30}$/.test(kullaniciAdi))
      return res.status(400).json({ message: "Kullanıcı adında geçersiz karakter var (3-30 karakter, harf/rakam/_)." });

    // E-posta format kontrolü
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email))
      return res.status(400).json({ message: "Geçersiz e-posta formatı." });

    // MX kaydı kontrolü — domain gerçekten mail sunucusu var mı?
    const mxValid = await hasMxRecord(email);
    if (!mxValid)
      return res.status(400).json({ message: "Bu e-posta adresi geçersiz veya mevcut değil." });

    const exists = await User.findOne({ $or: [{ email }, { kullaniciAdi }] });
    if (exists) {
      const field = exists.email === email ? "E-posta" : "Kullanıcı adı";
      return res.status(409).json({ message: `${field} zaten kullanılıyor.` });
    }

    const sifreHash     = await bcrypt.hash(sifre, 12);
    const verifyToken   = crypto.randomBytes(32).toString("hex");
    const verifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const registeredUser = await User.create({
      ...newTermsAcceptance(),
      kullaniciAdi,
      email,
      sifreHash,
      authProvider:       "local",
      profileComplete:    false,
      emailVerified:      false,
      emailVerifyToken:   verifyToken,
      emailVerifyExpires: verifyExpires,
    });

    await notifyNewRegistration(registeredUser).catch(console.error);
    try {
      const messageId = await sendVerificationEmail(email, verifyToken, req.body.client);
      console.info("Doğrulama e-postası posta sağlayıcısı tarafından kabul edildi:", messageId);
    } catch (err) {
      console.error("Doğrulama e-postası gönderilemedi:", err.message);
      return res.status(503).json({
        code: "EMAIL_SEND_FAILED",
        accountCreated: true,
        emailAccepted: false,
        message: "Hesabın oluşturuldu ancak doğrulama e-postası gönderilemedi. Tekrar gönder seçeneğini kullanabilirsin.",
      });
    }

    return res.status(201).json({
      accountCreated: true,
      emailAccepted: true,
      message: "Hesap oluşturuldu. Doğrulama e-postası gönderimi kabul edildi.",
    });
  } catch (err) {
    console.error("Register hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/login
═══════════════════════════════════════════ */
router.post("/login", async (req, res) => {
  try {
    const { email, sifre } = req.body;
    if (typeof email !== 'string' || typeof sifre !== 'string' || !email || !sifre)
      return res.status(400).json({ message: "E-posta ve şifre gerekli." });

    const user = await User.findOne({ email, ...humanAccounts });

    if (!user)
      return res.status(401).json({ message: "E-posta veya şifre hatalı." });

    // Google-only kullanıcısı şifreyle giriş yapmaya çalışıyor
    if (!user.sifreHash)
      return res.status(400).json({
        message:  "Bu e-posta adresiyle şifre belirlenmemiş. Google ile giriş yapabilirsin.",
        provider: "google",
      });

    const ok = await bcrypt.compare(sifre, user.sifreHash);
    if (!ok)
      return res.status(401).json({ message: "E-posta veya şifre hatalı." });

    // E-posta doğrulama kontrolü
    if (!user.emailVerified)
      return res.status(403).json({
        code:    "EMAIL_NOT_VERIFIED",
        message: "E-posta adresiniz henüz doğrulanmadı. Lütfen gelen kutunuzu kontrol edin.",
      });

    const web = req.body.client !== "native";
    const token = web ? undefined : await createNativeSession(user);
    if (web) await createWebSession(req, res, user, req.body.rememberMe);
    res.set("Cache-Control", "no-store");

    return res.json({
      token,
      user: {
        _id:             user._id,
        kullaniciAdi:    user.kullaniciAdi,
        email:           user.email,
        avatarUrl:       user.avatarUrl,
        emailVerified:   user.emailVerified,
        hasPassword:     !!user.sifreHash,
        googleLinked:    hasGoogleIdentity(user),
        authProvider:    user.authProvider,
        birthYear: user.birthYear,
        profileComplete: user.profileComplete && Number.isInteger(user.birthYear),
        canChooseUsername: user.profileComplete === false || !user.kullaniciAdi,
        ...termsStatus(user),
        tourCompleted:   user.tourCompleted,
        role:            user.role,
      },
    });
  } catch (err) {
    console.error("Login hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/complete-profile
   Google ile kayıt sonrası kullanıcı adı seçme
═══════════════════════════════════════════ */
router.post("/complete-profile", ensureIdentity, validateTermsAcceptance, async (req, res) => {
  try {
    const { birthYear } = req.body;
    if (!validBirthYear(birthYear)) return res.status(400).json({ message: "Geçerli bir doğum yılı girin." });
    const user = await User.findById(req.user.id);

    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    const completedResponse = account => res.json({ user: account.toSafeJSON() });
    // Retried submissions must succeed without rewriting the stored year.
    if (user.profileComplete && Number.isInteger(user.birthYear)) {
      if (user.birthYear === birthYear) return completedResponse(user);
      return res.status(409).json({ code: "BIRTH_YEAR_ALREADY_SET", message: "Doğum yılınız zaten kaydedilmiş. Sayfayı yenileyin." });
    }
    // Legacy completed accounts keep their username; only the missing year is added.
    const kullaniciAdi = user.profileComplete && user.kullaniciAdi
      ? user.kullaniciAdi : req.body.kullaniciAdi || user.kullaniciAdi;

    if (!kullaniciAdi || !/^[a-zA-Z0-9_]{3,30}$/.test(kullaniciAdi))
      return res.status(400).json({ message: "Geçerli bir kullanıcı adı gir (3-30 karakter, harf/rakam/_)." });

    const taken = await User.findOne({ kullaniciAdi, _id: { $ne: user._id } });
    if (taken) return res.status(409).json({ message: "Bu kullanıcı adı alınmış." });

    const acceptance = newTermsAcceptance();
    const result = await User.updateOne(
      { _id: user._id, $or: [{ profileComplete: false }, { birthYear: null }] },
      { $set: { kullaniciAdi, birthYear, profileComplete: true, ...acceptance } }
    );
    if (!result.modifiedCount) {
      const current = await User.findById(req.user.id);
      if (current?.profileComplete && current.birthYear === birthYear) return completedResponse(current);
      return res.status(409).json({ code: "BIRTH_YEAR_ALREADY_SET", message: "Profil başka bir istekte güncellendi. Sayfayı yenileyin." });
    }

    user.kullaniciAdi  = kullaniciAdi;
    user.birthYear = birthYear;
    user.profileComplete = true;
    Object.assign(user, acceptance);

    return res.json({
      user: {
        _id:             user._id,
        kullaniciAdi:    user.kullaniciAdi,
        email:           user.email,
        avatarUrl:       user.avatarUrl,
        emailVerified:   user.emailVerified,
        hasPassword:     !!user.sifreHash,
        authProvider:    user.authProvider,
        birthYear: user.birthYear,
        profileComplete: user.profileComplete && Number.isInteger(user.birthYear),
        canChooseUsername: user.profileComplete === false || !user.kullaniciAdi,
        ...termsStatus(user),
        tourCompleted:   user.tourCompleted,
        role:            user.role,
      },
    });
  } catch (err) {
    console.error("complete-profile hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ═══════════════════════════════════════════
   GET /api/auth/verify-email?token=...
═══════════════════════════════════════════ */
router.get("/verify-email", async (req, res) => {
  try {
    const { token } = req.query;
    if (!token) return res.status(400).json({ message: "Token eksik." });

    const user = await User.findOne({
      ...humanAccounts,
      emailVerifyToken:   token,
      emailVerifyExpires: { $gt: new Date() },
    });

    if (!user)
      return res.redirect(`${SITE_URL}/verify-email?status=invalid`);

    await User.updateOne(
      { _id: user._id },
      {
        $set:   { emailVerified: true },
        $unset: { emailVerifyToken: "", emailVerifyExpires: "" },
      }
    );

    return res.redirect(`${SITE_URL}/verify-email?status=success`);
  } catch (err) {
    console.error("Verify email hatası:", err);
    return res.redirect(`${SITE_URL}/verify-email?status=error`);
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/resend-verification
═══════════════════════════════════════════ */
router.post("/resend-verification", async (req, res) => {
  try {
    const { email } = req.body;
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: "Geçerli bir e-posta adresi gerekli." });
    }
    const user = await User.findOne({ email, ...humanAccounts });

    // Hesap var/yok veya zaten doğrulanmış bilgisini açık etmeyelim.
    if (!user || user.emailVerified) {
      return res.json({ message: "Bu adres için doğrulama gerekiyorsa gönderim isteği işlendi." });
    }

    const verifyToken   = crypto.randomBytes(32).toString("hex");
    const verifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    // Eski bağlantıyı yalnızca yeni gönderimi denemek için değiştir.
    // Yarışan isteklerde tek bir güncelleme yapılabilmesi için koşullu güncelleme.
    const updated = await User.updateOne(
      { _id: user._id, emailVerified: false, emailVerifyToken: user.emailVerifyToken ?? null },
      { $set: { emailVerifyToken: verifyToken, emailVerifyExpires: verifyExpires } }
    );
    if (updated.modifiedCount !== 1) {
      return res.status(409).json({
        code: "VERIFICATION_REQUEST_IN_PROGRESS",
        message: "Başka bir doğrulama isteği işleniyor. Lütfen biraz sonra tekrar dene.",
      });
    }

    try {
      await sendVerificationEmail(email, verifyToken, req.body.client);
    } catch (err) {
      console.error("Yeniden doğrulama maili gönderilemedi:", err.message);
      // Başarısız gönderim, daha önceki geçerli bağlantıyı bozmamalı.
      await User.updateOne(
        { _id: user._id, emailVerified: false, emailVerifyToken: verifyToken },
        { $set: { emailVerifyToken: user.emailVerifyToken ?? null, emailVerifyExpires: user.emailVerifyExpires ?? null } }
      );
      return res.status(503).json({
        code: "EMAIL_SEND_FAILED",
        emailAccepted: false,
        message: "Doğrulama e-postası gönderilemedi. Lütfen daha sonra tekrar dene.",
      });
    }

    return res.json({ message: "Doğrulama gönderim isteği kabul edildi.", emailAccepted: true });
  } catch (err) {
    console.error("resend-verification hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/send-verify-otp
   Doğrulanmamış kullanıcıya 6 haneli OTP gönderir.
═══════════════════════════════════════════ */
router.post("/send-verify-otp", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ message: "E-posta gerekli." });

    const user = await User.findOne({ email, ...humanAccounts });
    if (!user || user.emailVerified) {
      // Güvenlik: hesap bulunamasa veya zaten doğrulanmış olsa bile aynı yanıt
      return res.json({ message: "Kod gönderildi." });
    }

    const otp        = String(crypto.randomInt(100000, 1000000));
    const otpExpires = new Date(Date.now() + 15 * 60 * 1000); // 15 dakika

    await User.findByIdAndUpdate(
      user._id,
      { $set: { emailVerifyOtp: otp, emailVerifyOtpExpires: otpExpires } },
      { runValidators: false }
    );

    sendEmailVerifyOtp(email, otp).catch(err =>
      console.error("E-posta OTP gönderilemedi:", err.message)
    );

    return res.json({ message: "Doğrulama kodu gönderildi." });
  } catch (err) {
    console.error("send-verify-otp hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/verify-email-otp
   {email, otp} → e-postayı doğrular, token döner.
═══════════════════════════════════════════ */
router.post("/verify-email-otp", async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (typeof email !== 'string' || typeof otp !== 'string' || !/^\d{6}$/.test(otp))
      return res.status(400).json({ message: "E-posta ve kod gerekli." });

    const user = await User.findOne({ email, ...humanAccounts });
    if (!user)
      return res.status(400).json({ message: "Geçersiz veya süresi dolmuş kod." });

    if (user.emailVerified) {
      return res.status(400).json({ message: "Geçersiz veya süresi dolmuş kod." });
    }

    if (
      !user.emailVerifyOtp ||
      user.emailVerifyOtp !== otp ||
      !user.emailVerifyOtpExpires ||
      user.emailVerifyOtpExpires < new Date()
    ) {
      return res.status(400).json({ message: "Geçersiz veya süresi dolmuş kod." });
    }

    // Consume the code atomically: two concurrent requests must not both log in.
    const verified = await User.findOneAndUpdate(
      { _id: user._id, emailVerified: false, emailVerifyOtp: otp, emailVerifyOtpExpires: { $gt: new Date() } },
      {
        $set:   { emailVerified: true },
        $unset: { emailVerifyOtp: "", emailVerifyOtpExpires: "", emailVerifyToken: "", emailVerifyExpires: "" },
      },
      { runValidators: false, new: true }
    );
    if (!verified) return res.status(400).json({ message: "Geçersiz veya süresi dolmuş kod." });
    const web = req.body.client !== "native";
    if (web) await createWebSession(req, res, verified, req.body.rememberMe);
    return res.json({ token: web ? undefined : await createNativeSession(verified), user: verified.toSafeJSON() });
  } catch (err) {
    console.error("verify-email-otp hatası:", err);
    return res.status(500).json({ message: "Sunucu hatası." });
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/forgot-password
═══════════════════════════════════════════ */
router.post("/forgot-password", async (req, res) => {
  res.set('Cache-Control', 'no-store');
  await requestPasswordReset(req.body?.email, req.body?.client);
  res.json({ message: 'Adres şifre sıfırlamaya uygunsa e-postana bir kod gelecek.' });
});

/* ═══════════════════════════════════════════
   POST /api/auth/reset-password
═══════════════════════════════════════════ */
router.post("/reset-password", async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const { email, otp, newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 6 || Buffer.byteLength(newPassword) > 72) {
      return res.status(400).json({ message: 'Şifre en az 6 karakter ve en fazla 72 bayt olmalı.' });
    }
    if (typeof email !== 'string' || typeof otp !== 'string' || !/^\d{6}$/.test(otp) ||
        !await resetPassword(email, otp, newPassword)) {
      return res.status(400).json({ code: 'RESET_CODE_INVALID', message: 'Kod geçersiz, süresi dolmuş veya deneme sınırına ulaşılmış. Gerekirse daha sonra yeni kod iste.' });
    }
    return res.json({ message: 'Şifren güncellendi. Yeniden giriş yapabilirsin.' });
  } catch (err) {
    console.error('Şifre sıfırlama işlemi tamamlanamadı:', err.name);
    return res.status(500).json({ message: 'Şifre sıfırlanamadı. Daha sonra yeniden dene.' });
  }
});

/* ═══════════════════════════════════════════
   Google OAuth
═══════════════════════════════════════════ */
const beginGoogleAuthorization = (req, res, next) => passport.authenticate('google', {
  scope: ['profile', 'email'], session: false, state: req.googleState,
  ...(req.googleLink && { prompt: 'select_account' }),
})(req, res, next);

const googleReply = (res, error) => {
  const known = Number.isInteger(error.status) && typeof error.code === 'string' && error.code.startsWith('GOOGLE_');
  if (!known) console.error('Google kimlik işlemi tamamlanamadı:', error.name);
  return res.status(known ? error.status : 500).json({
    ...(known && { code: error.code }), message: known ? error.message : 'Google işlemi tamamlanamadı. Yeniden dene.',
  });
};

router.get('/google', startGoogleSession, beginGoogleAuthorization);
router.post('/google/link/start', authLimiter, ensureIdentity, googleReauthLimiter, async (req, res) => {
  if (!req.webSession) return res.status(403).json({ message: 'Google bağlamak için web oturumunla giriş yap.' });
  try {
    const user = await confirmGoogleLinkPassword(req.user.id, req.body?.currentPassword);
    return startGoogleLinkSession(req, res, user);
  } catch (error) { return googleReply(res, error); }
});
router.get('/google/link/authorize', ensureIdentity, authorizeGoogleLinkSession, beginGoogleAuthorization);

router.get('/google/callback', verifyGoogleSession,
  (req, res, next) => req.googleLink ? ensureIdentity(req, res, next) : next(),
  (req, res, next) => passport.authenticate('google', { session: false }, async (error, identity) => {
    const link = req.googleLink;
    try {
      if (error || !identity) throw error || new Error('Google authorization cancelled');
      if (link) {
        if (!matchesGoogleLinkSession(req, link)) throw new Error('Google link session changed');
        const user = await User.findOne({ _id: req.user.id, ...humanAccounts });
        if (!user?.sifreHash || passwordFingerprint(user) !== link.fingerprint) throw new Error('ACB credential changed');
        await linkGoogleIdentity(user, identity.googleId);
        return res.redirect(SITE_URL + '/ayarlar?google=linked');
      }
      const user = await googleUpsert(identity);
      await createWebSession(req, res, user, req.rememberMe);
      return res.redirect(SITE_URL + '/auth/callback');
    } catch (err) {
      if (link) return res.redirect(SITE_URL + '/ayarlar?google=' + (err.code === 'GOOGLE_IDENTITY_CONFLICT' ? 'conflict' : 'retry'));
      const reason = err.code === 'GOOGLE_LINK_REQUIRED' ? 'google-link-required'
        : err.code === 'GOOGLE_IDENTITY_CONFLICT' ? 'google-conflict' : 'google';
      return res.redirect(SITE_URL + '/login?error=' + reason);
    }
  })(req, res, next)
);

/* ═══════════════════════════════════════════
   GET /api/auth/me
═══════════════════════════════════════════ */
router.get("/me", ensureIdentity, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).lean();
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });

    return res.json({
      erasureWitness: accountErasureWitness(user._id),
      user: {
        _id:             user._id,
        kullaniciAdi:    user.kullaniciAdi,
        email:           user.email,
        avatarUrl:       user.avatarUrl,
        emailVerified:   user.emailVerified,
        hasPassword:     !!user.sifreHash,
        googleLinked:    hasGoogleIdentity(user),
        authProvider:    user.authProvider,
        birthYear: user.birthYear,
        profileComplete: user.profileComplete && Number.isInteger(user.birthYear),
        canChooseUsername: user.profileComplete === false || !user.kullaniciAdi,
        ...termsStatus(user),
        tourCompleted:   user.tourCompleted,
        role:            user.role,
      },
    });
  } catch (err) {
    return res.status(500).json({ message: "Oturum bilgisi alınamadı." });
  }
});

const erasureStatusLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 100, standardHeaders: true, legacyHeaders: false });
router.post('/account-erasure-status', erasureStatusLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = erasureWitnessAccount(req.body?.proof);
  if (!id) return res.status(400).json({ message: 'Cihazdaki silme doğrulama kaydı geçersiz.' });
  try {
    return res.json({ deleted: !(await User.exists({ _id: id, ...humanAccounts }).read('primary').readConcern('majority')) });
  } catch {
    return res.status(503).json({ message: 'Hesap durumu doğrulanamadı.' });
  }
});

/* ═══════════════════════════════════════════
   POST /api/auth/google/mobile
   Flutter Google Sign-In → idToken doğrulama
═══════════════════════════════════════════ */
async function verifiedMobileGoogleIdentity(idToken) {
  if (typeof idToken !== 'string' || !idToken || idToken.length > 8192) {
    throw googleError(400, 'GOOGLE_TOKEN_REQUIRED', 'Google kimliği gerekli.');
  }
  const audience = process.env.GOOGLE_CLIENT_ID;
  if (!audience) throw new Error('GOOGLE_CLIENT_ID is required');
  try {
    const ticket = await gClient.verifyIdToken({ idToken, audience });
    const payload = ticket.getPayload();
    if (!hasGoogleIdentity({ googleId: payload?.sub })) throw new Error('Missing Google subject');
    return { googleId: payload.sub, email: payload.email, emailVerified: payload.email_verified,
      hostedDomain: payload.hd, avatarUrl: payload.picture || '' };
  } catch {
    throw googleError(401, 'GOOGLE_TOKEN_INVALID', 'Google kimliği doğrulanamadı. Tekrar Google ile devam et.');
  }
}

router.post('/google/link/mobile', authLimiter, ensureIdentity, googleReauthLimiter, async (req, res) => {
  try {
    const user = await confirmGoogleLinkPassword(req.user.id, req.body?.currentPassword);
    const identity = await verifiedMobileGoogleIdentity(req.body?.idToken);
    await linkGoogleIdentity(user, identity.googleId);
    res.json({ message: 'Google hesabın bağlandı.' });
  } catch (error) {
    // A rejected Google proof must not look like an expired ACB session to native clients.
    return googleReply(res, error.code === 'GOOGLE_TOKEN_INVALID'
      ? googleError(400, error.code, error.message) : error);
  }
});

router.post("/google/mobile", async (req, res) => {
  try {
    const user = await googleUpsert(await verifiedMobileGoogleIdentity(req.body?.idToken));
    const token = await createNativeSession(user);
    res.set("Cache-Control", "no-store");

    return res.json({
      token,
      user: {
        _id:             user._id,
        kullaniciAdi:    user.kullaniciAdi,
        email:           user.email,
        avatarUrl:       user.avatarUrl,
        emailVerified:   user.emailVerified,
        hasPassword:     !!user.sifreHash,
        googleLinked:    hasGoogleIdentity(user),
        authProvider:    user.authProvider,
        birthYear: user.birthYear,
        profileComplete: user.profileComplete && Number.isInteger(user.birthYear),
        canChooseUsername: user.profileComplete === false || !user.kullaniciAdi,
        ...termsStatus(user),
        tourCompleted:   user.tourCompleted,
        role:            user.role,
      },
    });
  } catch (err) { return googleReply(res, err); }
});

// Authenticated legacy/returning users explicitly accept; repeat requests keep the first time.
router.post("/accept-terms", ensureIdentity, validateTermsAcceptance, async (req, res) => {
  try {
    let user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "Kullanıcı bulunamadı." });
    if (user.profileComplete === false) {
      return res.status(403).json({ code: "PROFILE_INCOMPLETE", message: "Önce profilinizi tamamlayın." });
    }
    await User.updateOne(
      { _id: user._id, $or: [{ termsVersion: { $ne: TERMS_VERSION } }, { termsAcceptedAt: null }] },
      { $set: newTermsAcceptance() }
    );
    user = await User.findById(req.user.id);
    return res.json({ user: user.toSafeJSON() });
  } catch (err) {
    console.error("accept-terms hatası:", err);
    return res.status(500).json({ message: "Sözleşme kabulü kaydedilemedi. Tekrar deneyin." });
  }
});

export default router;
