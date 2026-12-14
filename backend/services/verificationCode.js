import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { getJwtSecret } from '../config/jwt.js';

export const createVerificationCode = () => String(randomInt(1_000_000)).padStart(6, '0');

export function verificationCodeHash(purpose, requestId, code) {
  // Keep the existing digest format for email change requests during deployment.
  const scope = purpose === 'email-change' ? requestId : `${purpose}:${requestId}`;
  return createHmac('sha256', getJwtSecret()).update(`${scope}:${code}`).digest('hex');
}

export function matchesVerificationCode(digest, purpose, requestId, code) {
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return false;
  return timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(verificationCodeHash(purpose, requestId, code), 'hex'));
}
