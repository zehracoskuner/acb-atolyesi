// backend/services/emailService.js
import { Resend } from "resend";
import nodemailer from "nodemailer";
import User       from "../models/User.js";
import { humanAccounts } from "../config/accountTypes.js";
import { mobileLink } from './mobileLinks.js';

let resend;
function getResend() {
  if (!process.env.RESEND_API_KEY?.trim()) {
    throw new Error("RESEND_API_KEY ayarlanmamış.");
  }
  resend ??= new Resend(process.env.RESEND_API_KEY);
  return resend;
}

export const SITE_URL =
  process.env.SITE_URL ||
  process.env.CLIENT_URL ||
  (process.env.NODE_ENV === "production" ? "https://xn--acbatlyesi-icb.com" : "http://localhost:5173");

// Doğrulama linki backend'e gider (redirect-temelli endpoint), frontend'e değil.
function getApiBaseUrl() {
  const raw = process.env.API_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}/api` : null) ||
    (process.env.NODE_ENV === "production" ? null : "http://localhost:5000/api");

  if (!raw) throw new Error("Üretimde API_URL (veya RAILWAY_PUBLIC_DOMAIN) gerekli.");
  const url = new URL(raw);
  if (url.username || url.password || (process.env.NODE_ENV === "production" &&
      (url.protocol !== "https:" || /^(localhost|127\.|\[::1\])/.test(url.hostname)))) {
    throw new Error("Üretimde API_URL HTTPS olmalı.");
  }
  if (!/^\/api\/?$/.test(url.pathname) || url.search || url.hash) {
    throw new Error("API_URL canlı API adresini /api dahil içermeli.");
  }
  return url.toString().replace(/\/$/, "");
}

let gmailTransport;
function getGmailTransport() {
  const user = process.env.GMAIL_USER?.trim() || "acbatolyesi@gmail.com";
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!pass) throw new Error("GMAIL_APP_PASSWORD ayarlanmamış.");
  gmailTransport ??= nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  return gmailTransport;
}

const REPLY_TO = process.env.EMAIL_REPLY_TO || "acbatolyesi@gmail.com";

/* ── Resend üzerinden gönderim (ortak) ── */
async function send({ to, subject, html, text }) {
  const provider = process.env.EMAIL_PROVIDER?.trim().toLowerCase() || "resend";
  if (provider === "gmail") {
    const info = await getGmailTransport().sendMail({
      from: { name: "ACB Atölyesi", address: process.env.GMAIL_USER?.trim() || "acbatolyesi@gmail.com" },
      to, replyTo: REPLY_TO, subject, html, ...(text ? { text } : {}),
    });
    if (!info.messageId || !info.accepted?.length || info.rejected?.length) {
      throw new Error("E-posta gönderimi Gmail tarafından kabul edilmedi.");
    }
    return info.messageId;
  }
  if (provider !== "resend") throw new Error("EMAIL_PROVIDER gmail veya resend olmalı.");
  const FROM = process.env.EMAIL_FROM;
  if (!FROM?.trim()) throw new Error("EMAIL_FROM ayarlanmamış.");
  const { data, error } = await getResend().emails.send({
    from:    FROM,
    to,
    replyTo: REPLY_TO,
    subject,
    html,
    ...(text ? { text } : {}),
  });

  if (error || !data?.id) {
    console.error("Resend gönderim hatası:", error?.message || "Geçerli gönderim kimliği alınamadı.");
    throw new Error(error?.message || "E-posta gönderimi Resend tarafından kabul edilmedi.");
  }
  return data.id;
}

/* ── Generic mail ── */
export async function sendMail({ to, subject, html, text }) {
  await send({ to, subject, html, text });
}

/* ════════════════════════════════════════════
   TÜM STAFF'A (admin + moderatör) mail gönder
   chapter_pending, yeni şikayet gibi olaylarda kullanılır.
   Her moderatörün mailini DB'den çeker.
════════════════════════════════════════════ */
export async function sendStaffMail({ subject, html, urgency = "normal" }) {
  try {
    const staff = await User.find({ ...humanAccounts, role: { $in: ["admin", "moderator"] } })
      .select("email")
      .lean();

    const emails = staff.map(u => u.email).filter(Boolean);
    if (!emails.length) return;

    // Aciliyete göre başlık öneki
    const prefix = urgency === "high" ? "🔴 " : urgency === "medium" ? "⚠️ " : "📋 ";

    await send({
      to:      emails,
      subject: `${prefix}${subject}`,
      html,
    });
  } catch (err) {
    console.error("sendStaffMail hatası:", err.message);
  }
}

/* ════════════════════════════════════════════
   SADECE ADMİNLERE mail gönder
   Ban bildirimleri, kritik sistem olayları için.
════════════════════════════════════════════ */
export async function sendAdminMail({ subject, html }) {
  try {
    const admins = await User.find({ ...humanAccounts, role: "admin" })
      .select("email")
      .lean();

    const emails = admins.map(u => u.email).filter(Boolean);
    if (!emails.length) return;

    await send({
      to:      emails,
      subject: `🛡️ ${subject}`,
      html,
    });
  } catch (err) {
    console.error("sendAdminMail hatası:", err.message);
  }
}

/* ── E-posta doğrulama ── */
export async function sendVerificationEmail(email, token, client) {
  const link = client === 'native' ? mobileLink('verify', { token }) : `${getApiBaseUrl()}/auth/verify-email?token=${encodeURIComponent(token)}`;
  return await send({
    to:      email,
    subject: "E-posta adresini doğrula — ACB Atölyesi",
    html: `
      <!DOCTYPE html><html lang="tr">
      <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
      <body style="margin:0;padding:0;background:#f0ebe2;font-family:'Georgia',serif">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ebe2;padding:40px 0">
          <tr><td align="center">
            <table width="520" cellpadding="0" cellspacing="0" style="background:#faf8f4;border:1px solid #e2ddd6;border-radius:8px;overflow:hidden">
              <tr><td style="background:#1a1209;padding:28px 40px">
                <span style="font-family:'Georgia',serif;font-size:18px;font-weight:bold;color:#f5f0e8;letter-spacing:-.01em">ACB Atölyesi</span>
                <div style="width:32px;height:2px;background:#8b2500;margin-top:8px"></div>
              </td></tr>
              <tr><td style="padding:40px">
                <h1 style="font-family:'Georgia',serif;font-size:24px;font-weight:bold;color:#1a1209;margin:0 0 8px;line-height:1.3">
                  E-posta adresini<br/><em style="color:#8b2500;font-weight:normal">doğrula.</em>
                </h1>
                <p style="font-size:14px;color:#7a6e5f;line-height:1.7;margin:16px 0 28px">
                  ACB Atölyesi'ne hoş geldin! Hesabını aktifleştirmek için aşağıdaki butona tıkla. Bağlantı <strong>24 saat</strong> geçerlidir.
                </p>
                <a href="${link}" style="display:inline-block;padding:12px 28px;background:#1a1209;color:#f5f0e8;text-decoration:none;border-radius:4px;font-size:13px;font-family:sans-serif;letter-spacing:.06em;text-transform:uppercase;font-weight:500">
                  E-postamı Doğrula
                </a>
                <p style="font-size:12px;color:#b0a898;margin-top:28px;line-height:1.6">
                  Butona tıklayamıyorsan şu bağlantıyı tarayıcına yapıştır:<br/>
                  <a href="${link}" style="color:#8b2500;word-break:break-all">${link}</a>
                </p>
                <hr style="border:none;border-top:1px solid #e2ddd6;margin:28px 0 16px"/>
                <p style="font-size:12px;color:#c4bdb2;margin:0">Bu e-postayı sen istemediysen güvenle görmezden gelebilirsin.</p>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body></html>
    `,
  });
}

/* ── E-posta doğrulama (OTP) ── */
export async function sendEmailVerifyOtp(email, otp) {
  await send({
    to:      email,
    subject: "E-posta doğrulama kodun — ACB Atölyesi",
    html: `
      <!DOCTYPE html><html lang="tr">
      <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
      <body style="margin:0;padding:0;background:#f0ebe2;font-family:'Georgia',serif">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ebe2;padding:40px 0">
          <tr><td align="center">
            <table width="520" cellpadding="0" cellspacing="0" style="background:#faf7f2;border:1px solid #e2ddd6;border-radius:8px;overflow:hidden">
              <tr><td style="background:#1a1209;padding:28px 40px">
                <span style="font-family:'Georgia',serif;font-size:18px;font-weight:bold;color:#f5f0e8;letter-spacing:-.01em">ACB Atölyesi</span>
                <div style="width:32px;height:2px;background:#c8832a;margin-top:8px"></div>
              </td></tr>
              <tr><td style="padding:40px">
                <h1 style="font-family:'Georgia',serif;font-size:24px;font-weight:bold;color:#1a1209;margin:0 0 8px;line-height:1.3">
                  E-postanı<br/><em style="color:#c8832a;font-weight:normal">doğrula.</em>
                </h1>
                <p style="font-size:14px;color:#7a6e5f;line-height:1.7;margin:16px 0 24px">
                  ACB Atölyesi'ne hoş geldin! Hesabını aktifleştirmek için aşağıdaki <strong>6 haneli kodu</strong> uygulamaya gir. Kod <strong>15 dakika</strong> geçerlidir.
                </p>
                <div style="background:#1a1209;border-radius:8px;padding:28px;text-align:center;margin-bottom:24px">
                  <p style="font-family:monospace;font-size:42px;font-weight:bold;color:#f5f0e8;letter-spacing:14px;margin:0;line-height:1">
                    ${otp}
                  </p>
                </div>
                <p style="font-size:13px;color:#9a8e80;line-height:1.6;margin:0 0 16px">
                  Bu kodu <strong style="color:#1a1209">ACB Atölyesi uygulamasında</strong> e-posta doğrulama ekranına gir.
                </p>
                <hr style="border:none;border-top:1px solid #e2ddd6;margin:24px 0 16px"/>
                <p style="font-size:12px;color:#c4bdb2;margin:0">Bu isteği sen yapmadıysan güvenle görmezden gelebilirsin.</p>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body></html>
    `,
  });
}

/* ── Şifre sıfırlama (OTP) ── */
export async function sendPasswordResetEmail(email, otp, client) {
  const nativeAction = client === 'native' ? `<p><a href="${mobileLink('reset', { email, otp }).replaceAll('&', '&amp;')}">Mobil uygulamada yeni şifre belirle</a></p>` : '';
  await send({
    to:      email,
    subject: "Şifre sıfırlama kodu — ACB Atölyesi",
    html: `
      <!DOCTYPE html><html lang="tr">
      <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
      <body style="margin:0;padding:0;background:#f0ebe2;font-family:'Georgia',serif">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ebe2;padding:40px 0">
          <tr><td align="center">
            <table width="520" cellpadding="0" cellspacing="0" style="background:#faf7f2;border:1px solid #e2ddd6;border-radius:8px;overflow:hidden">
              <tr><td style="background:#1a1209;padding:28px 40px">
                <span style="font-family:'Georgia',serif;font-size:18px;font-weight:bold;color:#f5f0e8;letter-spacing:-.01em">ACB Atölyesi</span>
                <div style="width:32px;height:2px;background:#c8832a;margin-top:8px"></div>
              </td></tr>
              <tr><td style="padding:40px">
                <h1 style="font-family:'Georgia',serif;font-size:24px;font-weight:bold;color:#1a1209;margin:0 0 8px;line-height:1.3">
                  Şifreni<br/><em style="color:#c8832a;font-weight:normal">sıfırla.</em>
                </h1>
                <p style="font-size:14px;color:#7a6e5f;line-height:1.7;margin:16px 0 24px">
                  Şifre sıfırlama talebinde bulundun. Aşağıdaki <strong>6 haneli kodu</strong> uygulamaya gir. Kod <strong>15 dakika</strong> geçerlidir.
                </p>

                <!-- OTP kutusu -->
                <div style="background:#1a1209;border-radius:8px;padding:28px;text-align:center;margin-bottom:24px">
                  <p style="font-family:monospace;font-size:42px;font-weight:bold;color:#f5f0e8;letter-spacing:14px;margin:0;line-height:1">
                    ${otp}
                  </p>
                </div>

                <p style="font-size:13px;color:#9a8e80;line-height:1.6;margin:0 0 16px">
                  Bu kodu <strong style="color:#1a1209">ACB Atölyesi uygulamasında</strong> şifre sıfırlama ekranına gir.
                  ${nativeAction}
                </p>

                <hr style="border:none;border-top:1px solid #e2ddd6;margin:24px 0 16px"/>
                <p style="font-size:12px;color:#c4bdb2;margin:0">Bu isteği sen yapmadıysan güvenle görmezden gelebilirsin.</p>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body></html>
    `,
  });
}
