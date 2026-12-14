import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { testSecureKeys, testVaultFiles } from './deviceVaultAdapters';

const fixture = vi.hoisted(() => ({ active: 'writer', disk: new Map<string, string>(), api: vi.fn(),
  stop: vi.fn().mockResolvedValue(undefined), search: vi.fn().mockResolvedValue(undefined), downloads: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/api', () => ({ activeAccountId: () => fixture.active, api: fixture.api }));
vi.mock('../src/sync', () => ({ stopAccountSync: fixture.stop }));
vi.mock('../src/librarySearch', () => ({ clearLibrarySearch: fixture.search }));
vi.mock('../src/offlineReading', () => ({ clearAccountDownloads: fixture.downloads }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => fixture.disk.get(key) ?? null,
  setItem: async (key: string, value: string) => { fixture.disk.set(key, value); },
  removeItem: async (key: string) => { fixture.disk.delete(key); },
  getAllKeys: async () => [...fixture.disk.keys()],
  multiRemove: async (keys: string[]) => { keys.forEach(key => fixture.disk.delete(key)); },
} }));

const chapter = 'draft:writer:work:chapter';
const note = 'form-draft:writer:personal';
const journal = 'acb.log-draft:writer';
const marks = 'reading-bookmarks.v2:writer';
const text = 'Eşitlenmemiş özel metin — çiçek 🌱';
beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); fixture.disk.clear(); fixture.active = 'writer'; });

describe('on-device private writing and erasure', () => {
  it('upgrades signed-out plaintext drafts without erasing data for an account that has no verified receipt', async () => {
    const owner = '0123456789abcdef01234567';
    const key = `draft:${owner}:work:chapter`;
    const legacyPayload = JSON.stringify({ userId: owner, dirty: true, content: text });
    fixture.disk.set(key, legacyPayload);
    fixture.active = 'other';

    const vault = await import('../src/privateVault');
    await vault.protectSignedOutLegacyRecords();
    expect(fixture.disk.has(key)).toBe(false);
    expect(fixture.disk.has(`vault.v1:${key}`)).toBe(true);
    const onErased = vi.fn();
    await (await import('../src/accountCleanup')).checkAccountErasures(onErased);
    expect(fixture.api).not.toHaveBeenCalled();
    expect(onErased).not.toHaveBeenCalled();
    expect(await vault.listPrivateKeys(owner, `draft:${owner}:`)).toEqual([]);
    await expect(vault.readPrivate(owner, key)).rejects.toThrow('kendi hesabınla');

    vi.resetModules();
    fixture.active = owner;
    expect(await (await import('../src/privateVault')).readPrivate(owner, key)).toBe(legacyPayload);
  });

  it('verifies every migrated record before removing plaintext, including after an interrupted transition', async () => {
    for (const key of [chapter, note, journal, marks]) fixture.disk.set(key, text);
    const vault = await import('../src/privateVault');
    const io = await import('../src/privateFiles');
    vi.spyOn(io, 'readPrivateFile').mockRejectedValueOnce(new Error('reading fixture interrupted'));
    await expect(vault.migratePrivateAccount('writer')).rejects.toThrow('interrupted');
    expect(fixture.disk.get(chapter)).toBe(text);
    expect(fixture.disk.has(`vault.v1:${chapter}`)).toBe(false);
    vi.spyOn(AsyncStorage, 'removeItem').mockRejectedValueOnce(new Error('process closed after pointer commit'));
    await expect(vault.migratePrivateAccount('writer')).rejects.toThrow('closed');
    expect(fixture.disk.get(chapter)).toBe(text);
    expect(fixture.disk.has(`vault.v1:${chapter}`)).toBe(true);

    vi.resetModules();
    const restarted = await import('../src/privateVault');
    await restarted.migratePrivateAccount('writer');
    for (const key of [chapter, note, journal, marks]) {
      expect(await restarted.readPrivate('writer', key)).toBe(text);
      expect(fixture.disk.has(key)).toBe(false);
    }
    expect([...testVaultFiles.values()].some(value => value.includes(text))).toBe(false);
    expect(testSecureKeys.has('acb.private.v1.writer')).toBe(true);
  });

  it('rejects copying authenticated ciphertext to another record and hides another account’s drafts', async () => {
    const vault = await import('../src/privateVault');
    await vault.writePrivate('writer', chapter, text.repeat(100_000));
    await vault.writePrivate('writer', note, text);
    const savedPointer = fixture.disk.get(`vault.v1:${note}`)!;
    fixture.disk.set(`vault.v1:${note}`, fixture.disk.get(`vault.v1:${chapter}`)!);
    await expect(vault.readPrivate('writer', note)).rejects.toThrow();
    fixture.disk.set(`vault.v1:${note}`, savedPointer);
    fixture.active = 'second';
    expect(await vault.listPrivateKeys('writer', 'draft:writer:')).toEqual([]);
    await expect(vault.readPrivate('writer', chapter)).rejects.toThrow('kendi hesabınla');
    await vault.writePrivate('second', 'draft:second:work:chapter', 'İkinci kullanıcı');
    expect(testSecureKeys.get('acb.private.v1.second')).not.toBe(testSecureKeys.get('acb.private.v1.writer'));
    fixture.active = 'writer';
    vi.resetModules();
    expect(await (await import('../src/privateVault')).readPrivate('writer', note)).toBe(text);
  });

  it('preserves a normal sign-out and waits for server confirmation after lost connectivity or a web deletion', async () => {
    const vault = await import('../src/privateVault');
    const cleanup = await import('../src/accountCleanup');
    await vault.writePrivate('writer', chapter, text);
    await cleanup.rememberErasureWitness('writer', 'signed-fixture-receipt');
    fixture.active = 'second';
    await vault.writePrivate('second', 'draft:second:work:chapter', 'Başka taslak');
    const close = vi.fn();
    fixture.api.mockRejectedValueOnce(new Error('offline'));
    await cleanup.checkAccountErasures(close);
    expect(close).not.toHaveBeenCalled();
    expect(testSecureKeys.has('acb.private.v1.writer')).toBe(true);
    fixture.api.mockResolvedValueOnce({ deleted: false });
    await cleanup.checkAccountErasures(close);
    expect(close).not.toHaveBeenCalled();
    fixture.active = 'writer';
    expect(await vault.readPrivate('writer', chapter)).toBe(text);
    fixture.active = 'second';
    fixture.api.mockResolvedValueOnce({ deleted: true });
    await cleanup.checkAccountErasures(close);
    expect(close).toHaveBeenCalledWith('writer');
    expect(fixture.stop).toHaveBeenCalledWith('writer');
    expect(fixture.search).toHaveBeenCalledWith('writer');
    expect(fixture.downloads).toHaveBeenCalledWith('writer');
    expect(testSecureKeys.has('acb.private.v1.writer')).toBe(false);
    expect(testSecureKeys.has('acb.erasure.witness.writer')).toBe(false);
    expect(fixture.disk.has(`vault.v1:${chapter}`)).toBe(false);
    expect(await vault.readPrivate('second', 'draft:second:work:chapter')).toBe('Başka taslak');
  });

  it('retries the local erasure after restart and blocks any late write for the deleted account', async () => {
    const vault = await import('../src/privateVault');
    const hooks = await import('../src/accountCleanup');
    const files = await import('../src/privateFiles');
    await vault.writePrivate('writer', chapter, text);
    vi.spyOn(files, 'removePrivateDirectory').mockRejectedValueOnce(new Error('disk blocked'));
    const close = vi.fn();
    await expect(hooks.confirmAccountErasure('writer', close)).rejects.toThrow('disk blocked');
    expect(testSecureKeys.has('acb.private.v1.writer')).toBe(false);
    expect(fixture.disk.has('acb.erasure-cleanup:writer')).toBe(true);
    await expect(vault.writePrivate('writer', chapter, 'late edit')).rejects.toThrow('kendi hesabınla');
    vi.resetModules();
    await (await import('../src/accountCleanup')).resumeAccountCleanups(close);
    expect(fixture.disk.has('acb.erasure-cleanup:writer')).toBe(false);
    expect(fixture.disk.has(`vault.v1:${chapter}`)).toBe(false);
    expect(testVaultFiles.size).toBe(0);
  });
});
