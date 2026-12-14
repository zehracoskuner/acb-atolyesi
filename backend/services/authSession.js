import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import AuthSession from "../models/AuthSession.js";
import User from "../models/User.js";
import { humanAccounts, isHumanAccount } from "../config/accountTypes.js";
import { getJwtSecret } from "../config/jwt.js";

export const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
export const hashSession = value => crypto.createHash("sha256").update(value).digest("hex");
export const passwordFingerprint = user => hashSession(user.sifreHash || "no-password");
const erasurePurpose = 'account-erasure-status';

export const accountErasureWitness = id => jwt.sign({ id: String(id), purpose: erasurePurpose }, getJwtSecret());

export function erasureWitnessAccount(proof) {
  if (typeof proof !== 'string' || proof.length > 2048) return null;
  try {
    const claims = jwt.verify(proof, getJwtSecret(), { algorithms: ['HS256'], ignoreExpiration: true });
    if (typeof claims.id !== 'string' || !/^[a-f\d]{24}$/i.test(claims.id)) return null;
    // Existing apps may still have their original signed session after an upgrade.
    return claims.purpose === erasurePurpose || (typeof claims.sid === 'string' && /^[a-f\d]{64}$/i.test(claims.sid)) ? claims.id : null;
  } catch { return null; }
}

async function issueSession(user, seconds, client, previousToken) {
  if (!isHumanAccount(user) || !await User.exists({ _id: user._id, ...humanAccounts })) {
    throw Object.assign(new Error("Bu hesap için oturum açılamaz."), { status: 403 });
  }
  const secret = getJwtSecret();
  await revokeWebSession(previousToken);
  const sid = crypto.randomBytes(32).toString("hex");
  await AuthSession.create({ tokenHash: hashSession(sid), user: user._id,
    passwordFingerprint: passwordFingerprint(user), expiresAt: new Date(Date.now() + seconds * 1000) });
  return jwt.sign({ id: String(user._id), sid, client }, secret, { expiresIn: seconds });
}

// Native clients must use a persisted, revocable session too. No refresh/legacy bypass.
export const createNativeSession = user => issueSession(user, 12 * 3600, 'native');

export async function createWebSession(req, res, user, rememberMe) {
  const seconds = rememberMe === true ? 30 * 86400 : 12 * 3600;
  const token = await issueSession(user, seconds, 'web', req.cookies?.token);
  res.cookie("token", token, { ...cookieOptions(), ...(rememberMe === true ? { maxAge: seconds * 1000 } : {}) });
  res.set("Cache-Control", "no-store");
}

export function requestSession(req, { ignoreExpiration = false } = {}) {
  const cookie = req.cookies?.token;
  const header = req.headers?.authorization || '';
  const token = cookie || (header.startsWith('Bearer ') ? header.slice(7) : null);
  if (!token) return null;
  const secret = getJwtSecret();
  try {
    const claims = jwt.verify(token, secret, { algorithms: ['HS256'], ignoreExpiration });
    if (typeof claims.id !== 'string' || !/^[a-f\d]{24}$/i.test(claims.id)) return null;
    if (claims.client !== undefined && claims.client !== (cookie ? 'web' : 'native')) return null;
    if (!cookie && (req.headers?.['sec-fetch-site'] || (!claims.client && (req.headers?.origin || req.headers?.referer)))) return null;
    return { token, claims, web: !!cookie };
  } catch { return null; }
}

export async function revokeWebSession(token) {
  if (!token) return;
  let payload;
  try { payload = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"], ignoreExpiration: true }); }
  catch { return; }
  if (typeof payload.sid === "string") await AuthSession.deleteOne({ tokenHash: hashSession(payload.sid) });
}

export async function validWebSession(payload, user) {
  if (!isHumanAccount(user) || typeof payload.sid !== "string" || !/^[a-f0-9]{64}$/.test(payload.sid)) return false;
  return !!await AuthSession.exists({ tokenHash: hashSession(payload.sid), user: user._id,
    passwordFingerprint: passwordFingerprint(user), expiresAt: { $gt: new Date() } });
}

export function startGoogleSession(req, res, next) {
  const nonce = crypto.randomBytes(32).toString("hex");
  const state = jwt.sign({ nonce, rememberMe: req.query.rememberMe === "true", purpose: "google-login" }, getJwtSecret(), { expiresIn: "10m" });
  res.cookie("oauth_state", state, { ...cookieOptions(), maxAge: 600000 });
  req.googleState = nonce;
  next();
}

export function startGoogleLinkSession(req, res, user) {
  const nonce = crypto.randomBytes(32).toString('hex');
  const state = jwt.sign({ nonce, user: req.user.id, sessionHash: req.sessionHash,
    fingerprint: passwordFingerprint(user), purpose: 'google-link' },
    getJwtSecret(), { expiresIn: '5m' });
  res.cookie('oauth_state', state, { ...cookieOptions(), maxAge: 300_000 });
  res.json({ ok: true });
}

export const matchesGoogleLinkSession = (req, state) => req.webSession && state?.user === req.user.id && state?.sessionHash === req.sessionHash;

export function authorizeGoogleLinkSession(req, res, next) {
  try {
    const state = jwt.verify(req.cookies?.oauth_state, getJwtSecret(), { algorithms: ['HS256'] });
    if (state.purpose !== 'google-link' || !matchesGoogleLinkSession(req, state)) throw new Error('Invalid link state');
    req.googleState = state.nonce;
    req.googleLink = state;
    next();
  } catch {
    res.status(400).json({ message: 'Google bağlama isteği doğrulanamadı. Ayarlar’dan yeniden başlat.' });
  }
}

export function verifyGoogleSession(req, res, next) {
  res.clearCookie("oauth_state", cookieOptions());
  try {
    const state = jwt.verify(req.cookies?.oauth_state, getJwtSecret(), { algorithms: ["HS256"] });
    if (!['google-login', 'google-link'].includes(state.purpose) || typeof req.query.state !== 'string' || state.nonce !== req.query.state) throw new Error('Invalid state');
    req.rememberMe = state.rememberMe === true;
    if (state.purpose === 'google-link') req.googleLink = state;
    next();
  } catch { res.status(400).send("Google giriş isteğinin süresi doldu veya doğrulanamadı. Lütfen yeniden giriş yapın."); }
}
