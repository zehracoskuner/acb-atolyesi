import * as SecureStore from 'expo-secure-store';
import type { User } from './types';

const sessionKey = 'acb.session';
const oldIdentityKey = 'acb.identity';
let writes = Promise.resolve();

function enqueue(operation: () => Promise<void>) {
  const result = writes.then(operation, operation);
  writes = result;
  return result;
}

export async function readStoredSession(): Promise<{ token: string; user: User | null } | null> {
  await writes.catch(() => {});
  const raw = await SecureStore.getItemAsync(sessionKey);
  if (!raw) return null;
  // Older versions wrote the token and identity separately. The API must verify
  // this token before any account-scoped cache can be opened.
  if (!raw.startsWith('{')) return { token: raw, user: null };
  const entry = JSON.parse(raw);
  if (!entry || typeof entry.token !== 'string' || !entry.token || typeof entry.user?._id !== 'string' || !entry.user._id) return null;
  return { token: entry.token, user: entry.user };
}

export function saveStoredSession(token: string, user: User) {
  return enqueue(async () => {
    await SecureStore.setItemAsync(sessionKey, JSON.stringify({ token, user }));
    await SecureStore.deleteItemAsync(oldIdentityKey).catch(() => {});
  });
}

export function clearStoredSession() {
  return enqueue(async () => {
    const results = await Promise.allSettled([
      SecureStore.deleteItemAsync(sessionKey).catch(() => SecureStore.setItemAsync(sessionKey, '')),
      SecureStore.deleteItemAsync(oldIdentityKey),
      SecureStore.deleteItemAsync('acb.push'),
    ]);
    if (results.some(result => result.status === 'rejected')) throw new Error('Cihazdaki oturum bilgileri temizlenemedi.');
  });
}
