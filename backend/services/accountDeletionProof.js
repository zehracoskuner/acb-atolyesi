import bcrypt from 'bcryptjs';
import { randomBytes, randomUUID } from 'node:crypto';
import User from '../models/User.js';
import AccountDeletionProof from '../models/AccountDeletionProof.js';
import AuthSession from '../models/AuthSession.js';
import { humanAccounts } from '../config/accountTypes.js';
import { hashSession, passwordFingerprint } from './authSession.js';
import { sendMail } from './emailService.js';
import { createVerificationCode, matchesVerificationCode, verificationCodeHash } from './verificationCode.js';

const purpose = 'account-deletion';
const lifetime = 5 * 60_000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const expires = () => new Date(Date.now() + lifetime);
const bound = (account, sessionHash) => ({ _id: account._id, sessionHash, fingerprint: passwordFingerprint(account), email: account.email });

export async function requestDeletionProof(userId, sessionHash, body) {
  const account = await User.findOne({ _id: userId, ...humanAccounts });
  if (!account) throw fail(404, 'Hesap bulunamadı.');
  const filter = bound(account, sessionHash);
  const expiresAt = expires();
  const grant = randomBytes(32).toString('hex');
  if (account.sifreHash) {
    const { currentPassword } = body;
    if (typeof currentPassword !== 'string' || !currentPassword || Buffer.byteLength(currentPassword) > 1024 ||
        !await bcrypt.compare(currentPassword, account.sifreHash)) throw fail(400, 'Mevcut ACB parolanı doğru gir.');
    await AccountDeletionProof.updateOne({ _id: account._id }, { $set: { ...filter, grantHash: hashSession(grant), expiresAt },
      $unset: { codeId: '', codeHash: '', attempts: '' } }, { upsert: true });
    return { grant, expiresAt };
  }

  if (!account.emailVerified || !account.email) throw fail(403, 'Hesabına bağlı doğrulanmış bir e-posta gerekli. E-postanı doğrula veya desteğe başvur.');
  if (body.sendCode === true) {
    const otp = createVerificationCode();
    const codeId = randomUUID();
    const now = new Date();
    try {
      await AccountDeletionProof.updateOne({ _id: account._id,
        $or: [{ sentAt: { $exists: false } }, { sentAt: { $lte: new Date(+now - 60_000) } }] },
      { $set: { ...filter, codeId, codeHash: verificationCodeHash(purpose, codeId, otp), attempts: 0, sentAt: now, expiresAt },
        $unset: { grantHash: '' } }, { upsert: true });
    } catch (error) {
      if (error.code === 11000) throw fail(429, 'Yeni silme kodu istemek için bir dakika bekle.');
      throw error;
    }
    try {
      await sendMail({ to: account.email, subject: 'Hesap silme onayı — ACB Atölyesi',
        text: `Hesap silme kodun: ${otp}. Kod 5 dakika geçerlidir. Bu isteği sen yapmadıysan kodu kullanma.` });
    } catch {
      await AccountDeletionProof.updateOne({ _id: account._id, codeId }, { $unset: { codeHash: '' } });
      throw fail(503, 'Silme kodu gönderilemedi. Biraz sonra yeniden dene.');
    }
    return { codeSent: true, expiresAt };
  }

  if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) throw fail(400, 'E-postana gelen 6 haneli silme kodunu gir.');
  const codeFilter = { ...filter, expiresAt: { $gt: new Date() }, codeHash: { $exists: true } };
  const pending = await AccountDeletionProof.findOneAndUpdate({ ...codeFilter, attempts: { $lt: 5 } },
    { $inc: { attempts: 1 } }, { new: true });
  if (!pending || !matchesVerificationCode(pending.codeHash, purpose, pending.codeId, body.code)) {
    throw fail(400, 'Silme kodu geçersiz, süresi dolmuş veya deneme sınırına ulaşılmış.');
  }
  const issued = await AccountDeletionProof.updateOne({ ...codeFilter, codeId: pending.codeId },
    { $set: { grantHash: hashSession(grant), expiresAt }, $unset: { codeId: '', codeHash: '', attempts: '' } });
  if (!issued.modifiedCount) throw fail(400, 'Silme kodu kullanılmış. Yeni bir kod iste.');
  return { grant, expiresAt };
}

export async function consumeDeletionProof(account, sessionHash, grant, session) {
  if (typeof grant !== 'string' || !/^[a-f0-9]{64}$/.test(grant)) return false;
  const live = await AuthSession.exists({ user: account._id, tokenHash: sessionHash,
    passwordFingerprint: passwordFingerprint(account), expiresAt: { $gt: new Date() } }).session(session);
  if (!live) return false;
  return !!await AccountDeletionProof.findOneAndDelete({ ...bound(account, sessionHash),
    grantHash: hashSession(grant), expiresAt: { $gt: new Date() } }, { session });
}
