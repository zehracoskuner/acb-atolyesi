import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import User from '../models/User.js';
import { humanAccounts } from '../config/accountTypes.js';
import { passwordFingerprint } from './authSession.js';
import { sendPasswordResetEmail } from './emailService.js';
import { createVerificationCode, matchesVerificationCode, verificationCodeHash } from './verificationCode.js';

const minute = 60_000;
const maxSends = 3;
const maxAccountAttempts = 10;
const maxCodeAttempts = 5;
const purpose = 'password-recovery';
const legacyResetFields = { passwordResetToken: '', passwordResetExpires: '', passwordResetOtp: '', passwordResetOtpExpires: '' };

function recoveryAccount(address) {
  const email = typeof address === 'string' ? address.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return User.findOne({ ...humanAccounts, email, emailVerified: true })
    .select('_id email sifreHash googleId +passwordRecovery').lean();
}

const accountFilter = user => ({ _id: user._id, email: user.email, emailVerified: true, sifreHash: user.sifreHash ?? null });
const revisionFilter = user => ({ ...accountFilter(user), 'passwordRecovery.revision': user.passwordRecovery?.revision ?? null });

async function issueCode(email, client) {
  for (let retry = 0; retry <= maxAccountAttempts + maxSends; retry++) {
    const user = await recoveryAccount(email);
    if (!user) return;
    const state = user.passwordRecovery || {};
    const now = Date.now();
    const sends = state.sendWindowEndsAt > now ? state.sends : 0;
    if (sends >= maxSends || state.sentAt > now - minute ||
        (state.attemptWindowEndsAt > now && state.attempts >= maxAccountAttempts)) return;

    let code = createVerificationCode();
    while (state.challenge?.id && matchesVerificationCode(state.challenge.digest, purpose, state.challenge.id, code)) {
      code = createVerificationCode();
    }
    const id = randomUUID();
    const passwordRecovery = {
      ...state,
      revision: randomUUID(),
      sentAt: new Date(now),
      sends: sends + 1,
      sendWindowEndsAt: sends ? state.sendWindowEndsAt : new Date(now + 60 * minute),
      challenge: { id, digest: verificationCodeHash(purpose, id, code), expiresAt: new Date(now + 15 * minute),
        passwordFingerprint: passwordFingerprint(user), attempts: 0 },
    };
    const saved = await User.updateOne(revisionFilter(user), { $set: { passwordRecovery }, $unset: legacyResetFields });
    if (!saved.modifiedCount) continue;

    // Delivery runs independently of the response for either account state.
    void Promise.resolve().then(() => sendPasswordResetEmail(user.email, code, client)).catch(async () => {
      console.error('Şifre sıfırlama e-postası gönderilemedi.');
      await User.updateOne({ ...accountFilter(user), 'passwordRecovery.challenge.id': id }, {
        $set: { 'passwordRecovery.revision': randomUUID() }, $unset: { 'passwordRecovery.challenge': '' },
      }).catch(() => console.error('Gönderilemeyen şifre sıfırlama kodu temizlenemedi.'));
    });
    return;
  }
}

export async function requestPasswordReset(email, client) {
  // A uniform response floor also covers suppressed sends and unknown addresses.
  await Promise.all([delay(250), issueCode(email, client).catch(() => console.error('Şifre sıfırlama isteği kaydedilemedi.'))]);
}

export async function resetPassword(email, code, newPassword) {
  let expectedChallenge;
  for (let retry = 0; retry <= maxAccountAttempts; retry++) {
    const user = await recoveryAccount(email);
    const state = user?.passwordRecovery;
    const challenge = state?.challenge;
    const now = Date.now();
    if (!challenge?.id || challenge.expiresAt <= now || challenge.attempts >= maxCodeAttempts ||
        challenge.passwordFingerprint !== passwordFingerprint(user)) return false;
    expectedChallenge ??= challenge.id;
    if (challenge.id !== expectedChallenge) return false;

    const attempts = state.attemptWindowEndsAt > now ? state.attempts : 0;
    if (attempts >= maxAccountAttempts) return false;
    const reserved = await User.updateOne(revisionFilter(user), { $set: {
      'passwordRecovery.revision': randomUUID(),
      'passwordRecovery.attempts': attempts + 1,
      'passwordRecovery.attemptWindowEndsAt': attempts ? state.attemptWindowEndsAt : new Date(now + 60 * minute),
      'passwordRecovery.challenge.attempts': challenge.attempts + 1,
    } });
    if (!reserved.modifiedCount) continue;
    if (!matchesVerificationCode(challenge.digest, purpose, challenge.id, code)) return false;

    const sifreHash = await bcrypt.hash(newPassword, 12);
    const authProvider = typeof user.googleId === 'string' && user.googleId.trim() ? 'both' : 'local';
    // The same atomic write consumes the code and invalidates every old session fingerprint.
    const changed = await User.updateOne({ ...accountFilter(user), googleId: user.googleId ?? null, 'passwordRecovery.challenge.id': challenge.id,
      'passwordRecovery.challenge.expiresAt': { $gt: new Date() } }, {
      $set: { sifreHash, authProvider, 'passwordRecovery.revision': randomUUID() },
      $unset: { ...legacyResetFields, 'passwordRecovery.challenge': '' },
    });
    return !!changed.modifiedCount;
  }
  return false;
}
