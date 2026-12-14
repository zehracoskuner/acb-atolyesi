import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, randomUUID } from 'expo-crypto';
import { toByteArray } from 'base64-js';
import { activeAccountId } from './api';
import { listPrivateFiles, readPrivateFile, removePrivateDirectory, removePrivateFile, writePrivateFile } from './privateFiles';

const reference = 'vault.v1:';
const fileName = /^[a-f\d-]{36}\.gcm$/i;
const queues = new Map<string, Promise<unknown>>();
const erased = new Set<string>();
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const keyName = (account: string) => `acb.private.v1.${account}`;
const scopes = ['draft:', 'form-draft:', 'tool-form:', 'studio-index:', 'acb.log-draft:', 'reading-bookmarks.v2:',
  'reading-bookmarks.v1:downloaded-reading.v1:', 'private-search:', 'reading:', 'reader.comment.draft.v1:', 'exercise-recommendations:', 'live-writing:', 'live-evaluation:v1:'];

function owns(account: string, name: string) {
  return /^[a-zA-Z\d_-]{1,128}$/.test(account) && scopes.some(scope => {
    const prefix = `${scope}${account}`;
    return name === prefix || name.startsWith(`${prefix}:`);
  });
}

export const accountWasErased = (account: string) => erased.has(account);
export function blockErasedAccount(account: string) { erased.add(account); }

function enqueue<T>(account: string, work: () => Promise<T>) {
  const operation = (queues.get(account) || Promise.resolve()).catch(() => {}).then(work);
  queues.set(account, operation);
  return operation.finally(() => { if (queues.get(account) === operation) queues.delete(account); });
}

function check(account: string, name?: string) {
  if (erased.has(account) || activeAccountId() !== account || (name && !owns(account, name))) {
    throw new Error('Bu özel kaydı açmak için kendi hesabınla giriş yap.');
  }
}

async function encryptionKey(account: string, create: boolean) {
  const existing = await SecureStore.getItemAsync(keyName(account), secureOptions);
  if (existing) return AESEncryptionKey.import(existing, 'hex');
  if (!create) throw new Error('Cihazdaki bu özel kaydın anahtarı bulunamadı.');
  const key = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(keyName(account), await key.encoded('hex'), secureOptions);
  return key;
}

const associatedData = (account: string, name: string) => new TextEncoder().encode(`acb-private-v1:${account}:${name}`);
async function decrypt(account: string, name: string, file: string, key?: AESEncryptionKey) {
  if (!fileName.test(file)) throw new Error('Özel kaydın dosyası doğrulanamadı.');
  const ciphertext = await readPrivateFile(account, file);
  try {
    const bytes = toByteArray(ciphertext);
    const value = await aesDecryptAsync(AESSealedData.fromCombined(bytes), key ?? await encryptionKey(account, false),
      { additionalData: associatedData(account, name) });
    return new TextDecoder('utf-8', { fatal: true }).decode(value);
  } catch {
    throw new Error('Şifreli cihaz kaydı doğrulanamadı. Dosya korunuyor.');
  }
}

async function put(account: string, name: string, value: string) {
  const oldFile = await AsyncStorage.getItem(reference + name);
  const legacy = await AsyncStorage.getItem(name);
  const key = await encryptionKey(account, !oldFile);
  const sealed = await aesEncryptAsync(new TextEncoder().encode(value), key, { additionalData: associatedData(account, name) });
  const file = `${randomUUID()}.gcm`;
  let committed = false;
  try {
    await writePrivateFile(account, file, await sealed.combined('base64'));
    if (legacy !== null && await decrypt(account, name, file, key) !== value) throw new Error('Şifreli kayıt geri okunamadı.');
    if (erased.has(account)) throw new Error('Bu hesap silindi.');
    await AsyncStorage.setItem(reference + name, file);
    committed = true;
    if (legacy !== null) await AsyncStorage.removeItem(name);
  } finally {
    if (!committed) await removePrivateFile(account, file).catch(() => {});
    if (committed && oldFile && fileName.test(oldFile)) await removePrivateFile(account, oldFile).catch(() => {});
  }
}

async function read(account: string, name: string) {
  const legacy = await AsyncStorage.getItem(name);
  const file = await AsyncStorage.getItem(reference + name);
  if (file) {
    const value = await decrypt(account, name, file);
    // A crash may leave both copies. Only remove the old row after authenticating the new one.
    if (legacy !== null) await AsyncStorage.removeItem(name);
    return value;
  }
  if (legacy !== null) await put(account, name, legacy);
  return legacy;
}

async function namesFor(account: string) {
  return [...new Set((await AsyncStorage.getAllKeys()).map(name => name.startsWith(reference) ? name.slice(reference.length) : name)
    .filter(name => owns(account, name)))];
}

export function readPrivate(account: string, name: string) {
  return enqueue(account, async () => {
    check(account, name);
    const value = await read(account, name);
    check(account, name);
    return value;
  });
}

export function writePrivate(account: string, name: string, value: string) {
  return enqueue(account, async () => { check(account, name); await put(account, name, value); });
}

export function listPrivateKeys(account: string, prefix: string) {
  return enqueue(account, async () => activeAccountId() !== account || erased.has(account)
    ? [] : (await namesFor(account)).filter(name => name.startsWith(prefix)));
}

export function removePrivate(account: string, names: string[]) {
  return enqueue(account, async () => {
    check(account);
    for (const name of names) {
      check(account, name);
      await removeRecord(account, name);
    }
  });
}

export function maintainPrivateEvaluations(account: string, retain?: (raw: string) => string | null) {
  return enqueue(account, async () => {
    const prefix = `live-evaluation:v1:${account}:`;
    for (const name of (await namesFor(account)).filter(key => key.startsWith(prefix) && !key.endsWith(':drafts'))) {
      if (!retain) { await removeRecord(account, name); continue; }
      check(account, name);
      const raw = await read(account, name);
      if (raw === null) continue;
      const next = retain(raw);
      if (next === null) await removeRecord(account, name);
      else if (next !== raw) await put(account, name, next);
    }
  });
}

async function removeRecord(account: string, name: string) {
  const file = await AsyncStorage.getItem(reference + name);
  await AsyncStorage.multiRemove([name, reference + name]);
  if (file && fileName.test(file)) await removePrivateFile(account, file);
}

export function clearPrivateSearchCache(account: string) {
  return enqueue(account, async () => {
    for (const name of await namesFor(account)) if (name.startsWith(`private-search:${account}:`)) await removeRecord(account, name);
  });
}

export const flushPrivateAccount = (account: string) => enqueue(account, async () => {});

export async function protectSignedOutLegacyRecords() {
  const groups = new Map<string, string[]>();
  for (const name of await AsyncStorage.getAllKeys()) {
    const scope = scopes.find(prefix => name.startsWith(prefix));
    const account = scope && name.slice(scope.length).split(':')[0];
    if (!account || !/^[a-f\d]{24}$/i.test(account) || !owns(account, name) || erased.has(account)) continue;
    const records = groups.get(account) || [];
    records.push(name);
    groups.set(account, records);
  }
  for (const [account, records] of groups) {
    await enqueue(account, async () => {
      for (const name of records) {
        if (erased.has(account)) return;
        // This maintenance path never returns plaintext to the caller.
        await read(account, name).catch(() => {});
      }
    });
  }
}

export function preserveLegacySearchEntry(account: string, name: string, value: string) {
  return enqueue(account, async () => {
    if (erased.has(account) || !owns(account, name) || !name.startsWith(`private-search:${account}:`)) return false;
    if (!await read(account, name)) await put(account, name, value);
    return !!await read(account, name);
  });
}

export function migratePrivateAccount(account: string) {
  return enqueue(account, async () => {
    check(account);
    const keys = await namesFor(account);
    for (const name of keys) {
      check(account, name);
      if (await AsyncStorage.getItem(name) !== null) await read(account, name);
    }
    const references = new Set(await Promise.all(keys.map(name => AsyncStorage.getItem(reference + name))));
    for (const file of await listPrivateFiles(account)) if (fileName.test(file) && !references.has(file)) await removePrivateFile(account, file);
  });
}

export function wipePrivateAccount(account: string) {
  blockErasedAccount(account);
  return enqueue(account, async () => {
    await SecureStore.deleteItemAsync(keyName(account), secureOptions);
    await removePrivateDirectory(account);
    const names = await namesFor(account);
    await AsyncStorage.multiRemove(names.flatMap(name => [name, reference + name]));
  });
}
