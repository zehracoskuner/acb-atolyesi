import { beforeEach, vi } from 'vitest';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

const state = vi.hoisted(() => ({ keys: new Map<string, string>(), files: new Map<string, string>() }));
export const testVaultFiles = state.files;
export const testSecureKeys = state.keys;

vi.mock('expo-crypto', () => ({
  randomUUID,
  AESEncryptionKey: {
    generate: async () => ({ key: randomBytes(32), encoded: async function () { return this.key.toString('hex'); } }),
    import: async (hex: string) => ({ key: Buffer.from(hex, 'hex') }),
  },
  AESSealedData: { fromCombined: (value: Uint8Array) => Buffer.from(value) },
  aesEncryptAsync: async (plain: Uint8Array, { key }: { key: Buffer }, { additionalData }: { additionalData: Uint8Array }) => {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(additionalData);
    const data = Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
    return { combined: async () => data.toString('base64') };
  },
  aesDecryptAsync: async (data: Buffer, { key }: { key: Buffer }, { additionalData }: { additionalData: Uint8Array }) => {
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decipher.setAAD(additionalData);
    decipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]);
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device',
  getItemAsync: async (name: string) => state.keys.get(name) ?? null,
  setItemAsync: async (name: string, value: string) => { state.keys.set(name, value); },
  deleteItemAsync: async (name: string) => { state.keys.delete(name); },
}));

vi.mock('../src/privateFiles', () => ({
  async readPrivateFile(account: string, file: string) {
    const value = state.files.get(`${account}/${file}`);
    if (value === undefined) throw new Error('Fixture file not found');
    return value;
  },
  async writePrivateFile(account: string, file: string, data: string) { state.files.set(`${account}/${file}`, data); },
  async listPrivateFiles(account: string) { return [...state.files.keys()].filter(key => key.startsWith(`${account}/`)).map(key => key.split('/')[1]); },
  async removePrivateFile(account: string, file: string) { state.files.delete(`${account}/${file}`); },
  async removePrivateDirectory(account: string) { for (const key of state.files.keys()) if (key.startsWith(`${account}/`)) state.files.delete(key); },
}));

beforeEach(() => { state.keys.clear(); state.files.clear(); });
