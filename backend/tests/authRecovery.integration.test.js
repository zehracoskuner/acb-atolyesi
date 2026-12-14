import { afterAll, beforeAll, beforeEach, expect, it, describe, vi } from 'vitest';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import AuthSession from '../models/AuthSession.js';
import cookieOrigin from '../middlewares/cookieOrigin.js';
import { apiSecurityHeaders } from '../config/httpSecurity.js';
import mobileLinkRoutes from '../routes/mobileLinks.js';
import { sendPasswordResetEmail } from '../services/emailService.js';
import { newTermsAcceptance } from '../config/terms.js';

const { verifyIdToken } = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));
vi.mock('dotenv/config', () => ({}));
vi.mock('google-auth-library', () => ({ OAuth2Client: class { verifyIdToken(...args) { return verifyIdToken(...args); } } }));
vi.mock('../services/activityNotifications.js', () => ({ notifyNewRegistration: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../services/emailService.js', () => ({ sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined), sendVerificationEmail: vi.fn(), sendEmailVerifyOtp: vi.fn() }));

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const browserBinary = process.env.ACB_AUTH_BROWSER;
const tlsCert = process.env.ACB_QA_TLS_CERT;
const dist = process.env.ACB_AUTH_WEB_DIST ?? fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
const password = 'existing-test-password';
const newPassword = 'newly-reset-password';
const identity = (sub, email = 'verified@example.test') => ({ sub, email, email_verified: true });
const cookie = (response, name) => response.cookies.find(value => value.startsWith(`${name}=`))?.split(';')[0];
const bearer = token => ({ Authorization: `Bearer ${token}` });
const wrongCode = code => (code === '021013' ? '021014' : '021013');

describe.skipIf(!uri)('shared web and native Google login and recovery with fake accounts', () => {
  let server, origin, base, transport, clientNumber = 0, ip, passwordHash, browser, preview;
  const providerProfiles = new Map();

  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri)) throw Error('Use the isolated test:all replica set');
    const app = express();
    server = tlsCert ? createServer({ cert: readFileSync(tlsCert), key: readFileSync(process.env.ACB_QA_TLS_KEY) }, app).listen(0, '127.0.0.1')
      : app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    transport = `${tlsCert ? 'https' : 'http'}://127.0.0.1:${port}`;
    origin = tlsCert ? `https://acb-qa.test:${port}` : transport;
    if (tlsCert) vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', randomUUID() + randomUUID());
    vi.stubEnv('SITE_URL', origin);
    vi.stubEnv('CLIENT_URL', origin);
    vi.stubEnv('GOOGLE_CLIENT_ID', 'fake-google-web-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'fake-google-config-secret');
    vi.stubEnv('GOOGLE_CALLBACK_URL', `${origin}/api/auth/google/callback`);
    if (process.env.ACB_QA_ANDROID_CERT_SHA256) vi.stubEnv('MOBILE_ANDROID_CERT_SHA256', process.env.ACB_QA_ANDROID_CERT_SHA256);
    const { default: passport } = await import('../config/passport-google.js');
    const google = passport._strategy('google');
    vi.spyOn(google._oauth2, 'getOAuthAccessToken').mockImplementation((code, _params, callback) => {
      if (!providerProfiles.has(code)) return callback(new Error('Unknown fixture authorization'));
      callback(null, code, null, {});
    });
    vi.spyOn(google._oauth2, 'get').mockImplementation((_url, accessToken, callback) => {
      callback(null, JSON.stringify(providerProfiles.get(accessToken)));
    });
    verifyIdToken.mockImplementation(async ({ idToken, audience }) => {
      if (audience !== 'fake-google-web-client' || !providerProfiles.has(idToken)) throw new Error('Unknown fixture identity');
      return { getPayload: () => providerProfiles.get(idToken) };
    });
    await mongoose.connect(uri, { dbName: `auth_recovery_${randomUUID().replaceAll('-', '')}` });
    await Promise.all([User.init(), AuthSession.init()]);
    passwordHash = await bcrypt.hash(password, 4);
    const { default: auth } = await import('../routes/auth.js');
    app.set('trust proxy', 'loopback');
    app.use(apiSecurityHeaders, mobileLinkRoutes);
    app.use(cookieParser(), express.json(), cookieOrigin, passport.initialize());
    app.use('/api/auth', auth);
    base = `${transport}/api/auth`;
    if (browserBinary) {
      app.use('/api', (_req, res) => res.status(404).json({ message: 'Fixture endpoint not available.' }));
      app.use(express.static(dist));
      app.get(/.*/, (_req, res) => res.sendFile('index.html', { root: dist }));
      const { chromium } = await import('../../mobile/node_modules/playwright/index.mjs');
      browser = await chromium.launch({ executablePath: browserBinary, headless: true,
        ...(tlsCert && { args: ['--host-resolver-rules=MAP acb-qa.test 127.0.0.1', '--no-proxy-server'] }) });
    }
  });

  beforeEach(async () => {
    ip = `192.0.2.${++clientNumber}`;
    providerProfiles.clear();
    sendPasswordResetEmail.mockClear();
    await Promise.all([User.deleteMany({}), AuthSession.deleteMany({})]);
  });

  afterAll(async () => {
    preview?.kill();
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const member = (name, fields = {}) => User.create({ email: `${name}@example.test`, kullaniciAdi: name,
    emailVerified: true, birthYear: 1990, sifreHash: passwordHash, ...newTermsAcceptance(), ...fields });

  async function request(path, body, headers) {
    const response = await fetch(base + path, { redirect: 'manual', method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Forwarded-For': ip, ...headers },
      ...(body && { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json().catch(() => null),
      cookies: response.headers.getSetCookie(), redirect: response.headers.get('location') };
  }

  function login(user, native = false) {
    return request('/login', { email: user.email, sifre: password, ...(native && { client: 'native' }) });
  }

  async function webGoogleCallback(authorization, cookies, profile) {
    const state = new URL(authorization.redirect).searchParams.get('state');
    const code = randomUUID();
    providerProfiles.set(code, profile);
    return request(`/google/callback?${new URLSearchParams({ code, state })}`, null, { Cookie: cookies });
  }

  it('rejects browser Bearer restoration while keeping prior Android sessions and web cookies', async () => {
    const user = await member('session_transport');
    const web = await login(user);
    const webCookie = cookie(web, 'token');
    const webToken = decodeURIComponent(webCookie.slice('token='.length));
    expect((await request('/me', null, bearer(webToken))).status).toBe(401);
    expect((await request('/me', null, { Cookie: webCookie })).status).toBe(200);
    const native = (await login(user, true)).data.token;
    const { client, ...oldClaims } = jwt.decode(native);
    expect(client).toBe('native');
    const oldToken = jwt.sign(oldClaims, process.env.JWT_SECRET);
    expect((await request('/me', null, { ...bearer(oldToken), Origin: '' })).status).toBe(200);
    expect((await request('/me', null, { ...bearer(oldToken), 'Sec-Fetch-Site': 'same-origin' })).status).toBe(401);
    expect((await request('/me', null, { ...bearer(native), 'Sec-Fetch-Site': 'same-origin' })).status).toBe(401);
    expect((await request('/me', null, bearer(native))).status).toBe(200);
  });

  it.skipIf(!tlsCert || !browserBinary)('uses a host-only HTTPS cookie and checks refresh, logout, headers and CSRF', async () => {
    const user = await member('https_browser');
    const page = await browser.newPage({ ignoreHTTPSErrors: true });
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const authorizations = [];
    page.on('request', entry => { if (entry.url().startsWith(`${origin}/api/`)) authorizations.push(entry.headers().authorization); });
    await page.addInitScript(() => {
      if (sessionStorage.getItem('qa-seeded')) return;
      for (const storage of [localStorage, sessionStorage]) {
        storage.setItem('token', 'synthetic-browser-bearer'); storage.setItem('user', 'old-browser-profile');
      }
      localStorage.setItem('qa-draft', 'retain'); sessionStorage.setItem('qa-seeded', 'yes');
    });
    try {
      const document = await page.goto(`${origin}/login`);
      expect(document.headers()['strict-transport-security']).toContain('max-age=31536000');
      expect(document.headers()['content-security-policy']).toContain("frame-ancestors 'self'");
      expect(document.headers()['x-content-type-options']).toBe('nosniff');
      expect(document.headers()['referrer-policy']).toBe('no-referrer');
      await page.getByLabel('E-posta', { exact: true }).fill(user.email);
      await page.getByLabel('Şifre', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
      await page.waitForURL(url => url.pathname !== '/login');
      const token = (await page.context().cookies()).find(row => row.name === 'token');
      expect(token).toMatchObject({ domain: 'acb-qa.test', httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
      expect(await page.evaluate(() => ({ cookie: document.cookie, legacy: [localStorage.getItem('token'), localStorage.getItem('user'),
        sessionStorage.getItem('token'), sessionStorage.getItem('user')], draft: localStorage.getItem('qa-draft') })))
        .toMatchObject({ cookie: expect.not.stringContaining('token='), legacy: [null, null, null, null], draft: 'retain' });
      const csrf = await request('/logout', {}, { Cookie: `token=${token.value}`, Origin: 'https://foreign.example.test' });
      expect(csrf.status).toBe(403);
      await page.reload();
      expect(await page.evaluate(async () => {
        const res = await fetch('/api/auth/me', { credentials: 'include' });
        return { status: res.status, cache: res.headers.get('cache-control') };
      })).toEqual({ status: 200, cache: 'private, no-store' });
      expect(await page.evaluate(async () => (await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })).status)).toBe(200);
      expect((await page.context().cookies()).find(row => row.name === 'token')).toBeUndefined();
      expect((await request('/me', null, { Cookie: `token=${token.value}` })).status).toBe(401);
      expect(authorizations.every(value => value === undefined)).toBe(true);
    } finally { await page.close(); }
  }, 45_000);

  it.skipIf(!tlsCert || !browserBinary || !process.env.ACB_QA_ANDROID_CERT_SHA256)('matches the local APK association and offers a browser reset when the app is absent', async () => {
    const page = await browser.newPage({ ignoreHTTPSErrors: true });
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    try {
      const configured = await fetch(`${transport}/.well-known/assetlinks.json`);
      expect(configured.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await configured.json()).toEqual([{ relation: ['delegate_permission/common.handle_all_urls'], target: {
        namespace: 'android_app', package_name: 'com.acbatolyesi.mobile', sha256_cert_fingerprints: [process.env.ACB_QA_ANDROID_CERT_SHA256],
      } }]);
      const fallback = await page.goto(`${origin}/mobile-link/reset?otp=123456&email=fixture@example.test`);
      expect(fallback.headers()['cache-control']).toBe('no-store');
      expect(await page.getByRole('link', { name: 'ACB Atölyesi uygulamasını aç' }).getAttribute('href')).toBe('acbatolyesi://mobile-link/reset');
      await page.getByRole('link', { name: 'Web sitesinde şifreyi sıfırla' }).click();
      await page.getByLabel('E-postadaki 6 haneli kod').waitFor();
      expect(new URL(page.url()).pathname).toBe('/sifre-sifirla');
    } finally { await page.close(); }
  });

  it('keeps existing Google-only profiles reachable by subject in the browser and old native client', async () => {
    const user = await member('google_only', { googleId: 'bound_google_subject', authProvider: 'google', sifreHash: null });
    const profile = { sub: user.googleId };
    const start = await request('/google?rememberMe=true');
    const web = await webGoogleCallback(start, cookie(start, 'oauth_state'), profile);
    expect(web.redirect).toBe(`${origin}/auth/callback`);
    expect((await request('/me', null, { Cookie: cookie(web, 'token') })).data.user._id).toBe(String(user._id));

    providerProfiles.set('legacy-native-id-token', { ...profile, email: 'changed@example.test' });
    const native = await request('/google/mobile', { idToken: 'legacy-native-id-token' });
    expect(native.status).toBe(200);
    expect(native.data.user).toMatchObject({ _id: String(user._id), email: user.email, hasPassword: false });
    expect((await request('/me', null, bearer(native.data.token))).status).toBe(200);
  });

  it('keeps unpaired Google sign-in on both clients from changing a matching ACB account', async () => {
    const user = await member('unpaired');
    const profile = identity('provider_subject', user.email);
    const start = await request('/google');
    const web = await webGoogleCallback(start, cookie(start, 'oauth_state'), profile);
    expect(web.redirect).toBe(`${origin}/login?error=google-link-required`);
    expect(cookie(web, 'token')).toBeUndefined();

    providerProfiles.set('native-id-token', profile);
    const native = await request('/google/mobile', { idToken: 'native-id-token' });
    expect(native.status).toBe(409);
    expect(native.data.code).toBe('GOOGLE_LINK_REQUIRED');
    expect((await User.findById(user._id)).googleId).toBeNull();
  });

  it('links after web password confirmation, keeping ACB e-mail and current session', async () => {
    const user = await member('web_link');
    const session = cookie(await login(user), 'token');
    const rejected = await request('/google/link/start', { currentPassword: 'incorrect fixture password' }, { Cookie: session });
    expect(rejected.data.code).toBe('GOOGLE_REAUTH_REQUIRED');
    expect(cookie(rejected, 'oauth_state')).toBeUndefined();
    const start = await request('/google/link/start', { currentPassword: password }, { Cookie: session });
    const cookies = `${session}; ${cookie(start, 'oauth_state')}`;
    const authorize = await request('/google/link/authorize', null, { Cookie: cookies });
    expect(new URL(authorize.redirect).origin).toBe('https://accounts.google.com');
    const result = await webGoogleCallback(authorize, cookies, identity('newly_bound_subject'));
    expect(result.redirect).toBe(`${origin}/ayarlar?google=linked`);
    expect(cookie(result, 'token')).toBeUndefined();
    expect((await request('/me', null, { Cookie: session })).data.user).toMatchObject({ email: user.email, googleLinked: true, authProvider: 'both' });
  });

  it('requires the same web session at authorization completion', async () => {
    const first = await member('first_browser');
    const second = await member('second_browser');
    const firstCookie = cookie(await login(first), 'token');
    const secondCookie = cookie(await login(second), 'token');
    const start = await request('/google/link/start', { currentPassword: password }, { Cookie: firstCookie });
    const grant = cookie(start, 'oauth_state');
    const authorize = await request('/google/link/authorize', null, { Cookie: `${firstCookie}; ${grant}` });
    const completion = await webGoogleCallback(authorize, `${secondCookie}; ${grant}`, identity('different_browser_subject'));
    expect(completion.redirect).toBe(`${origin}/ayarlar?google=retry`);
    expect(await User.countDocuments({ googleId: 'different_browser_subject' })).toBe(0);
  });

  it('uses native reauthentication and commits a Google identity to only one account', async () => {
    const first = await member('first_native');
    const second = await member('second_native');
    const sessions = await Promise.all([login(first, true), login(second, true)]);
    providerProfiles.set('native-link-identity', identity('shared_subject'));
    const body = { idToken: 'native-link-identity', currentPassword: password };
    expect((await request('/google/link/mobile', body)).status).toBe(401);
    const wrong = await request('/google/link/mobile', { ...body, currentPassword: 'incorrect fixture password' }, bearer(sessions[0].data.token));
    expect(wrong.data.code).toBe('GOOGLE_REAUTH_REQUIRED');
    const links = await Promise.all(sessions.map(r => request('/google/link/mobile', body, bearer(r.data.token))));
    expect(links.map(result => result.status).sort()).toEqual([200, 409]);
    expect(await User.countDocuments({ googleId: 'shared_subject' })).toBe(1);
    const winner = await User.findOne({ googleId: 'shared_subject' });
    const signIn = await request('/google/mobile', { idToken: body.idToken });
    expect(signIn.data.user._id).toBe(String(winner._id));
  });

  it('keeps duplicate historical subjects blocked and permits verified-email recovery for an account missing its subject', async () => {
    const duplicate = { googleId: 'legacy_duplicate_subject', authProvider: 'google', sifreHash: null };
    await member('duplicate_a', duplicate);
    await member('duplicate_b', duplicate);
    providerProfiles.set('legacy-duplicate', identity(duplicate.googleId));
    expect((await request('/google/mobile', { idToken: 'legacy-duplicate' })).data.code).toBe('GOOGLE_IDENTITY_CONFLICT');
    const missing = await member('missing_subject', { sifreHash: null, authProvider: 'google' });
    await request('/forgot-password', { email: missing.email, client: 'native' });
    const otp = sendPasswordResetEmail.mock.lastCall[1];
    expect((await request('/reset-password', { email: missing.email, otp, newPassword })).status).toBe(200);
    expect((await User.findById(missing._id)).authProvider).toBe('local');
    expect((await request('/login', { email: missing.email, sifre: newPassword })).status).toBe(200);
    expect(await User.countDocuments({ googleId: duplicate.googleId })).toBe(2);
  });

  it('gives the same response for unknown, ineligible, and known addresses and stores only a keyed digest', async () => {
    const user = await member('stored_digest');
    const ineligible = await member('unverified', { emailVerified: false });
    const missing = await request('/forgot-password', { email: 'unknown@example.test' });
    const unverified = await request('/forgot-password', { email: ineligible.email });
    const known = await request('/forgot-password', { email: ` ${user.email.toUpperCase()} ` });
    expect([known.status, missing.status, unverified.status]).toEqual([200, 200, 200]);
    expect(known.data).toEqual(missing.data);
    expect(known.data).toEqual(unverified.data);
    expect(sendPasswordResetEmail).toHaveBeenCalledOnce();
    const stored = await User.collection.findOne({ _id: user._id });
    expect(stored.passwordRecovery.challenge.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(stored).not.toHaveProperty('passwordResetOtp');
    expect(JSON.stringify(stored.passwordRecovery)).not.toContain(`"${sendPasswordResetEmail.mock.lastCall[1]}"`);
  });

  it('preserves the account verification budget on resend and caps attempts on each code', async () => {
    const user = await member('limited_recovery');
    const issue = () => request('/forgot-password', { email: user.email, client: 'native' });
    const reset = otp => request('/reset-password', { email: user.email, otp, newPassword });
    for (let round = 0; round < 2; round++) {
      await issue();
      const otp = sendPasswordResetEmail.mock.lastCall[1];
      ip = `198.51.100.${clientNumber + round * 100}`;
      for (let attempt = 0; attempt < 5; attempt++) expect((await reset(wrongCode(otp))).status).toBe(400);
      expect((await reset(otp)).status).toBe(400);
      await User.updateOne({ _id: user._id }, { $set: { 'passwordRecovery.sentAt': new Date(Date.now() - 61_000) } });
    }
    await issue();
    const stored = await User.findById(user._id).select('+passwordRecovery');
    expect(stored.passwordRecovery.attempts).toBe(10);
    expect(stored.passwordRecovery.challenge.attempts).toBe(5);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(2);
  });

  it('caps sends per account across callers and denies old, expired, or replaced codes', async () => {
    const user = await member('send_limits', { passwordResetOtp: '101012', passwordResetToken: 'previous-link-fixture',
      passwordResetOtpExpires: new Date(Date.now() + 60_000), passwordResetExpires: new Date(Date.now() + 60_000) });
    const issue = () => request('/forgot-password', { email: user.email });
    const reset = otp => request('/reset-password', { email: user.email, otp, newPassword });
    expect((await reset('101012')).data.code).toBe('RESET_CODE_INVALID');
    expect((await request('/reset-password', { token: 'previous-link-fixture', newPassword })).data.code).toBe('RESET_CODE_INVALID');
    await issue();
    await issue();
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    const first = sendPasswordResetEmail.mock.lastCall[1];
    await User.updateOne({ _id: user._id }, { $set: { 'passwordRecovery.sentAt': new Date(Date.now() - 61_000) } });
    await issue();
    expect((await reset(first)).status).toBe(400);
    await User.updateOne({ _id: user._id }, { $set: { 'passwordRecovery.sentAt': new Date(Date.now() - 61_000), 'passwordRecovery.challenge.expiresAt': new Date(Date.now() - 1_000) } });
    expect((await reset(sendPasswordResetEmail.mock.lastCall[1])).status).toBe(400);
    await issue();
    await User.updateOne({ _id: user._id }, { $set: { 'passwordRecovery.sentAt': new Date(Date.now() - 61_000) } });
    ip = `203.0.113.${clientNumber}`;
    expect((await issue()).status).toBe(200);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(3);
  });

  it('consumes one code exactly once when submitted simultaneously', async () => {
    const user = await member('concurrent_reset');
    await request('/forgot-password', { email: user.email });
    const otp = sendPasswordResetEmail.mock.lastCall[1];
    const out = await Promise.all([newPassword, 'another-new-password'].map(next =>
      request('/reset-password', { email: user.email, otp, newPassword: next })));
    expect(out.map(result => result.status).sort()).toEqual([200, 400]);
    expect((await User.findById(user._id).select('+passwordRecovery')).passwordRecovery.challenge.id).toBeUndefined();
  });

  it('audits the rollout without identifiers and clears only old reset fields when asked', async () => {
    const missing = await member('rollout_missing', { authProvider: 'google', sifreHash: null, passwordResetOtp: '102103',
      passwordResetOtpExpires: new Date(Date.now() + 60_000) });
    await member('rollout_duplicate_a', { googleId: 'duplicate_rollout_subject' });
    await member('rollout_duplicate_b', { googleId: 'duplicate_rollout_subject' });
    const recovered = await member('rollout_new_code');
    await request('/forgot-password', { email: recovered.email });
    const loopback = new URL(uri);
    loopback.pathname = `/${mongoose.connection.name}`;
    const script = fileURLToPath(new URL('../scripts/auth-rollout.mjs', import.meta.url));
    const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, [script, ...args], {
      env: { ...process.env, AUTH_ROLLOUT_MONGO_URI: loopback.href }, windowsHide: true,
    })).stdout);
    expect(await run()).toEqual({ missingGoogleSubject: 1, duplicateSubjects: 1, accountsWithDuplicateSubjects: 2, legacyResetRecords: 1 });
    expect((await User.collection.findOne({ _id: missing._id })).passwordResetOtp).toBe('102103');
    expect((await run('--clear-legacy-resets')).clearedLegacyResetRecords).toBe(1);
    expect((await run()).legacyResetRecords).toBe(0);
    expect((await request('/reset-password', { email: recovered.email, otp: sendPasswordResetEmail.mock.lastCall[1], newPassword })).status).toBe(200);
  });

  it.skipIf(!browserBinary)('clicks through the web login, Google settings and recovery forms on localhost', async () => {
    const user = await member('browser_member');
    const profile = identity('web_browser_subject', user.email);
    const page = await browser.newPage({ ignoreHTTPSErrors: !!tlsCert });
    page.setDefaultTimeout(12_000);
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!['/api/auth/google', '/api/auth/google/link/authorize'].includes(url.pathname)) return route.continue();
      const upstream = await route.fetch({ maxRedirects: 0, url: `${transport}${url.pathname}${url.search}` });
      const location = upstream.headers().location;
      if (!location || new URL(location).origin !== 'https://accounts.google.com') return route.fulfill({ response: upstream });
      const code = randomUUID();
      providerProfiles.set(code, profile);
      const state = new URL(location).searchParams.get('state');
      return route.fulfill({ response: upstream, headers: { ...upstream.headers(),
        location: `${origin}/api/auth/google/callback?${new URLSearchParams({ code, state })}` } });
    });
    try {
      await page.goto(`${origin}/login`);
      await page.getByRole('button', { name: 'Google ile devam et' }).click();
      await page.getByText('ACB şifrenle giriş yap', { exact: false }).waitFor();
      await page.getByLabel('E-posta', { exact: true }).fill(user.email);
      await page.getByLabel('Şifre', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
      await page.waitForURL(url => url.pathname !== '/login');
      await page.goto(`${origin}/ayarlar`);
      await page.getByLabel('Mevcut ACB şifren').fill(password);
      await page.getByRole('button', { name: 'Google hesabını bağla' }).click();
      await page.getByText('Google hesabın bağlandı.', { exact: true }).waitFor();
      expect((await User.findById(user._id)).googleId).toBe(profile.sub);

      await page.context().clearCookies();
      await page.goto(`${origin}/login`);
      const oauthReturn = page.waitForResponse(response => new URL(response.url()).pathname === '/auth/callback');
      await page.getByRole('button', { name: 'Google ile devam et' }).click();
      expect((await oauthReturn).ok()).toBe(true);
      await page.waitForURL(url => !['/login', '/auth/callback'].includes(url.pathname));
      await vi.waitFor(async () => expect(await page.evaluate(async () => (await fetch('/api/auth/me')).ok)).toBe(true), { timeout: 12_000 });
      const oauthCookie = (await page.context().cookies()).find(row => row.name === 'token');
      expect(oauthCookie).toMatchObject({ httpOnly: true, secure: !!tlsCert, sameSite: 'Lax' });
      expect(await page.evaluate(() => [localStorage.getItem('token'), localStorage.getItem('user')])).toEqual([null, null]);

      await page.goto(`${origin}/login`);
      await page.getByRole('link', { name: 'Şifremi unuttum' }).click();
      await page.getByRole('heading', { name: 'Şifreni mi unuttun?' }).waitFor();
      await page.getByLabel('E-posta').fill(user.email);
      const resetRequest = page.waitForResponse(response => response.url() === `${origin}/api/auth/forgot-password`);
      await page.getByRole('button', { name: 'Sıfırlama kodu iste' }).click();
      expect((await resetRequest).status()).toBe(200);
      await page.getByRole('link', { name: 'Kodu gir' }).click();
      await page.getByLabel('E-postadaki 6 haneli kod').fill(sendPasswordResetEmail.mock.lastCall[1]);
      await page.getByLabel('Yeni Şifre', { exact: true }).fill(newPassword);
      await page.getByLabel('Şifre Tekrar').fill(newPassword);
      await page.getByRole('button', { name: 'Şifremi Güncelle' }).click();
      await page.getByRole('heading', { name: /Şifren güncellendi/ }).waitFor();
      expect(await page.evaluate(async () => (await fetch('/api/auth/me')).status)).toBe(401);
    } finally { await page.close(); }
  }, 60_000);

  it.skipIf(!browserBinary)('drives the mobile login, settings and reset screens with an RN Web preview and the same backend', async () => {
    const port = 5202;
    const mobileOrigin = `http://127.0.0.1:${port}`;
    preview = spawn(process.execPath, ['scripts/design-preview.mjs'], {
      cwd: fileURLToPath(new URL('../../mobile/', import.meta.url)), windowsHide: true,
      env: { ...process.env, MOBILE_QA_PORT: String(port), MOBILE_AUTH_QA: '1' }, stdio: 'pipe',
    });
    let output = '';
    preview.stdout.on('data', chunk => { output += chunk; });
    preview.stderr.on('data', chunk => { output += chunk; });
    await vi.waitFor(() => expect(output).toContain('Visual QA:'), { timeout: 25_000, interval: 100 });

    const user = await member('mobile_browser_member');
    const initial = (await login(user, true)).data;
    providerProfiles.set('qa-native-id-token', identity('mobile_browser_subject'));
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await page.addInitScript(fixture => { window.__authQa = fixture; }, { ...initial, idToken: 'qa-native-id-token' });
    const paths = [];
    await page.route('**/*', async route => {
      const network = route.request();
      const url = new URL(network.url());
      if (url.origin === mobileOrigin) return route.continue();
      if (url.origin !== 'https://visual-qa.invalid' || !url.pathname.startsWith('/api/auth/')) return route.abort();
      const cors = { 'Access-Control-Allow-Origin': mobileOrigin, 'Access-Control-Allow-Headers': 'authorization,content-type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
      if (network.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const path = url.pathname.replace('/api/auth', '');
      paths.push(path);
      const authorization = network.headers().authorization;
      const result = await request(path, network.postDataJSON(), authorization ? { Authorization: authorization } : {});
      return route.fulfill({ status: result.status, json: result.data, headers: cors });
    });
    try {
      await page.goto(`${mobileOrigin}/#/settings`);
      await page.getByLabel('Google bağlamak için mevcut ACB şifren', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Google hesabını bağla' }).click();
      await page.getByText('Google hesabın bağlı.', { exact: true }).waitFor();
      await page.goto(`${mobileOrigin}/#/auth/login`);
      const nativeLogin = page.waitForResponse(response => response.url().endsWith('/auth/google/mobile'));
      await page.getByRole('button', { name: 'Google ile giriş yap' }).click();
      expect((await nativeLogin).ok()).toBe(true);
      await page.goto(`${mobileOrigin}/#/auth/login`);
      await page.getByRole('button', { name: 'Şifremi unuttum' }).click();
      await page.getByText('Şifreyi sıfırla', { exact: true }).waitFor();
      await page.getByLabel('E-posta', { exact: true }).fill(user.email);
      const forgotRequest = page.waitForRequest(response => response.url().endsWith('/auth/forgot-password') && response.method() === 'POST');
      await page.getByRole('button', { name: 'Sıfırlama kodu gönder' }).click();
      expect((await forgotRequest).postDataJSON()).toMatchObject({ email: user.email, client: 'native' });
      await page.waitForURL(url => url.hash.startsWith('#/auth/reset?'));
      await vi.waitFor(() => expect(sendPasswordResetEmail).toHaveBeenCalledWith(user.email, expect.stringMatching(/^\d{6}$/), 'native'));
      await page.getByLabel('E-postadaki 6 haneli kod').fill(sendPasswordResetEmail.mock.lastCall[1]);
      await page.getByLabel('Yeni şifre (en az 6 karakter)').fill(newPassword);
      await page.getByRole('button', { name: 'Şifreyi güncelle' }).click();
      await page.getByText('Şifren güncellendi. Giriş yapabilirsin.', { exact: true }).waitFor();
      expect(paths).toEqual(expect.arrayContaining(['/google/link/mobile', '/google/mobile', '/forgot-password', '/reset-password']));
      expect((await request('/me', null, bearer(initial.token))).status).toBe(401);
    } finally { await context.close(); }
  }, 60_000);
});
