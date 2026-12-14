import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '../src/types';

const state = vi.hoisted(() => ({ disk: new Map<string, string>(), beforeWrite: vi.fn(async (_key: string, _value: string) => {}), beforeDelete: vi.fn(async (_key: string) => {}) }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => state.disk.get(key) || null,
  setItemAsync: async (key: string, value: string) => { await state.beforeWrite(key, value); state.disk.set(key, value); },
  deleteItemAsync: async (key: string) => { await state.beforeDelete(key); state.disk.delete(key); },
}));
import { clearStoredSession, readStoredSession, saveStoredSession } from '../src/sessionStorage';

const user = (id: string): User => ({ _id: id, kullaniciAdi: id, email: `${id}@example.test`, profileComplete: true });
beforeEach(() => {
  state.disk.clear(); state.beforeWrite.mockReset().mockResolvedValue(undefined); state.beforeDelete.mockReset().mockResolvedValue(undefined);
});

it('does not associate a legacy token with the separately stored identity while offline', async () => {
  state.disk.set('acb.session', 'new-token');
  state.disk.set('acb.identity', JSON.stringify(user('previous-account')));
  expect(await readStoredSession()).toEqual({ token: 'new-token', user: null });
  await saveStoredSession('new-token', user('verified-account'));
  expect(await readStoredSession()).toEqual({ token: 'new-token', user: user('verified-account') });
  expect(state.disk.has('acb.identity')).toBe(false);
});

it('leaves a coherent pair if a write is interrupted', async () => {
  await saveStoredSession('old-token', user('previous-account'));
  state.beforeWrite.mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(saveStoredSession('new-token', user('verified-account'))).rejects.toThrow('storage unavailable');
  expect(await readStoredSession()).toEqual({ token: 'old-token', user: user('previous-account') });
});

it('finishes credential cleanup before a subsequent login and preserves durable drafts', async () => {
  await saveStoredSession('old-token', user('previous-account'));
  state.disk.set('acb.push', 'registered-device');
  state.disk.set('draft:previous-account:w:c', 'durable draft');
  let release!: () => void;
  state.beforeDelete.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const clearing = clearStoredSession();
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  const login = saveStoredSession('next-token', user('next-account'));
  release();
  await Promise.all([clearing, login]);
  expect(state.disk.has('acb.push')).toBe(false);
  expect(state.disk.get('draft:previous-account:w:c')).toBe('durable draft');
  expect(await readStoredSession()).toEqual({ token: 'next-token', user: user('next-account') });
});
