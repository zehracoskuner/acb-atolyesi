import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import User, { googleBindingIndex } from '../models/User.js';
import { humanAccounts } from '../config/accountTypes.js';
import { notifyNewRegistration } from '../services/activityNotifications.js';

export const googleError = (status, code, message) => Object.assign(new Error(message), { status, code });
const unavailable = () => googleError(409, 'GOOGLE_LINK_REQUIRED', 'Önce ACB hesabına giriş yapıp Google hesabını Ayarlar üzerinden bağla. Giriş yapamıyorsan şifre sıfırlamayı kullan.');
const conflict = () => googleError(409, 'GOOGLE_IDENTITY_CONFLICT', 'Bu Google kimliği güvenle bağlanamadı. Mevcut ACB giriş yöntemini kullan veya desteğe başvur.');
const invalid = () => googleError(400, 'GOOGLE_IDENTITY_INVALID', 'Google kimliği doğrulanamadı. Google girişini yeniden başlat.');

export const hasGoogleIdentity = user => typeof user?.googleId === 'string' && /^[\x21-\x7e]{1,255}$/.test(user.googleId);

export async function prepareGoogleIdentityIndexes() {
  await User.collection.createIndex({ googleId: 1, accountType: 1 }, { name: 'google_subject_lookup' });
  await User.collection.createIndex({ googleId: 1 }, googleBindingIndex);
}

async function findBySubject(googleId) {
  if (!hasGoogleIdentity({ googleId })) throw invalid();
  const matches = await User.find({ googleId, ...humanAccounts }).limit(2);
  if (matches.length > 1) throw conflict();
  return matches[0];
}

export async function googleUpsert({ email, googleId, emailVerified, hostedDomain, avatarUrl = '' }) {
  const existing = await findBySubject(googleId);
  if (existing) return existing;

  const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (emailVerified !== true || address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw invalid();
  if (await User.exists({ email: address, ...humanAccounts })) throw unavailable();

  let user;
  try {
    user = await User.create({
      kullaniciAdi: `google_${randomBytes(10).toString('hex')}`,
      email: address, googleId, googleBindingVersion: 1, sifreHash: null,
      authProvider: 'google', profileComplete: false, avatarUrl,
      emailVerified: address.endsWith('@gmail.com') || (typeof hostedDomain === 'string' && !!hostedDomain),
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const created = await findBySubject(googleId);
    if (created) return created;
    throw unavailable();
  }
  await notifyNewRegistration(user).catch(error => console.error('Google kayıt bildirimi:', error.name));
  return user;
}

export async function confirmGoogleLinkPassword(userId, password) {
  const user = await User.findOne({ _id: userId, ...humanAccounts });
  if (!user?.emailVerified || !user.sifreHash || typeof password !== 'string' || !password ||
      Buffer.byteLength(password) > 1024 || !await bcrypt.compare(password, user.sifreHash)) {
    throw googleError(400, 'GOOGLE_REAUTH_REQUIRED', 'ACB hesabının mevcut şifresini doğrula. Gerekirse e-postanla yeni şifre belirle.');
  }
  if (user.googleId != null && user.googleId !== '') throw conflict();
  return user;
}

export async function linkGoogleIdentity(user, googleId) {
  const linked = await findBySubject(googleId);
  if (linked && String(linked._id) !== String(user._id)) throw conflict();
  if (linked) return linked;
  try {
    const updated = await User.findOneAndUpdate({ _id: user._id, ...humanAccounts, googleId: { $in: [null, ''] },
      emailVerified: true, sifreHash: user.sifreHash, role: { $ne: 'banned' } },
    { $set: { googleId, googleBindingVersion: 1, authProvider: 'both' } }, { new: true });
    if (updated) return updated;
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  throw conflict();
}
