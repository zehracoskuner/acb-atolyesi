import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { api } from './api';
import { accountWasErased, blockErasedAccount, wipePrivateAccount } from './privateVault';

const watchPrefix = 'acb.erasure-watch:';
const cleanupPrefix = 'acb.erasure-cleanup:';
const witnessKey = (account: string) => `acb.erasure.witness.${account}`;
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const identifier = /^[a-zA-Z\d_-]{1,128}$/;
const cleanups = new Map<string, Promise<void>>();

export async function rememberErasureWitness(account: string, proof: string | undefined) {
  if (!identifier.test(account) || !proof || accountWasErased(account) || await AsyncStorage.getItem(cleanupPrefix + account)) return;
  await SecureStore.setItemAsync(witnessKey(account), proof, options);
  await AsyncStorage.setItem(watchPrefix + account, '1');
}

export async function serverErasedAccount(proof: string) {
  const result = await api<{ deleted: boolean }>('/auth/account-erasure-status', 'POST', { proof });
  if (typeof result.deleted !== 'boolean') throw new Error('Hesap silme durumu doğrulanamadı.');
  return result.deleted;
}

async function eraseDeviceAccount(account: string) {
  const { stopAccountSync } = await import('./sync');
  const { clearLibrarySearch } = await import('./librarySearch');
  const { clearAccountDownloads } = await import('./offlineReading');
  const results = await Promise.allSettled([stopAccountSync(account), wipePrivateAccount(account), clearLibrarySearch(account), clearAccountDownloads(account)]);
  const failed = results.find(result => result.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  const keys = (await AsyncStorage.getAllKeys()).filter(key => [
    `reader.preferences.v2:${account}`, `reader-speech-rate.v1:${account}`, `recent.discussions.v1:${account}`,
  ].includes(key) || key.startsWith(`reader-speech.v1:${account}:`));
  await AsyncStorage.multiRemove(keys);
  await SecureStore.deleteItemAsync(witnessKey(account), options);
  await AsyncStorage.multiRemove([watchPrefix + account, cleanupPrefix + account]);
}

type ErasureNotice = (account: string) => void | Promise<void>;
export function confirmAccountErasure(account: string, onErased: ErasureNotice) {
  if (!identifier.test(account)) return Promise.reject(new Error('Geçersiz cihaz hesabı.'));
  const pending = cleanups.get(account);
  if (pending) return pending;
  blockErasedAccount(account);
  const task = (async () => {
    await AsyncStorage.setItem(cleanupPrefix + account, '1');
    await onErased(account);
    await eraseDeviceAccount(account);
  })().finally(() => cleanups.delete(account));
  cleanups.set(account, task);
  return task;
}

export async function resumeAccountCleanups(onErased: ErasureNotice) {
  const accounts = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(cleanupPrefix)).map(key => key.slice(cleanupPrefix.length));
  for (const account of accounts) {
    await confirmAccountErasure(account, onErased).catch(() => {});
  }
}

let checking: Promise<void> | undefined;
export function checkAccountErasures(onErased: ErasureNotice) {
  if (checking) return checking;
  checking = (async () => {
    await resumeAccountCleanups(onErased);
    const accounts = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(watchPrefix)).map(key => key.slice(watchPrefix.length));
    for (const account of accounts) {
      if (!identifier.test(account)) continue;
      try {
        const proof = await SecureStore.getItemAsync(witnessKey(account), options);
        if (proof && await serverErasedAccount(proof)) await confirmAccountErasure(account, onErased);
      } catch { /* Keep the watch and resume on the next connection or foreground event. */ }
    }
  })().finally(() => { checking = undefined; });
  return checking;
}
