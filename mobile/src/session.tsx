import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import NetInfo from '@react-native-community/netinfo';
import { AppState, Platform } from 'react-native';
import { api, activeAccountId, configureSession, ApiError, setAccountId } from './api';
import { clearStoredSession, readStoredSession, saveStoredSession } from './sessionStorage';
import type { User } from './types';
import { checkAccountErasures, confirmAccountErasure, rememberErasureWitness, resumeAccountCleanups, serverErasedAccount } from './accountCleanup';
import { accountWasErased, flushPrivateAccount, migratePrivateAccount, protectSignedOutLegacyRecords } from './privateVault';
import { clearLiveEvaluationMobileCache, pruneLiveEvaluationMobileCache } from './liveWritingEvaluationStorage';

type Session = { user: User | null; loading: boolean; expired: boolean; setLogin: (token: string, user: User) => Promise<void>; refresh: () => Promise<void>; logout: () => Promise<void>; deleteAccount: (grant: string) => Promise<void> };
const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context)!;

export function SessionProvider({ children }: React.PropsWithChildren) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const token = useRef<string | null>(null);
  const generation = useRef(0);

  const close = useCallback((ended: boolean) => {
    const account = activeAccountId();
    generation.current++;
    token.current = null;
    configureSession(null);
    setAccountId(null);
    setUser(null);
    setExpired(ended);
    return Promise.all([clearStoredSession(), account && clearLiveEvaluationMobileCache(account)]).then(() => {});
  }, []);
  const closeErased = useCallback((account: string) => activeAccountId() === account ? close(false) : undefined, [close]);
  const applyAccount = useCallback((account: User) => {
    if (accountWasErased(account._id)) return;
    setAccountId(account._id);
    setUser(account);
    setExpired(false);
  }, []);
  const refresh = useCallback(async () => {
    const credential = token.current;
    if (!credential) return;
    const revision = generation.current;
    const result = await api<{ user: User; erasureWitness?: string }>('/auth/me');
    if (revision !== generation.current) return;
    if (typeof result.user?._id !== 'string' || !result.user._id) {
      throw new ApiError(502, 'Oturumun sunucu yanıtı doğrulanamadı.');
    }
    if (Platform.OS !== 'web') await rememberErasureWitness(result.user._id, result.erasureWitness).catch(() => {});
    if (revision !== generation.current || accountWasErased(result.user._id)) return;
    await saveStoredSession(credential, result.user);
    if (revision === generation.current) applyAccount(result.user);
  }, [applyAccount]);
  const bind = useCallback((credential: string) => {
    token.current = credential;
    configureSession(credential,
      () => { if (token.current === credential) void close(true).catch(() => {}); },
      () => { void refresh().catch(() => {}); });
  }, [close, refresh]);

  useEffect(() => {
    let active = true;
    const revision = generation.current;
    const current = () => active && revision === generation.current;
    void (async () => {
      try {
        const saved = Platform.OS === 'web' && !await SecureStore.isAvailableAsync() ? null : await readStoredSession();
        if (Platform.OS !== 'web') {
          await resumeAccountCleanups(async account => {
            if (saved?.user?._id === account && current()) await close(false);
          });
          void protectSignedOutLegacyRecords().catch(() => {});
          void import('./librarySearch').then(({ protectSignedOutSearchRecords }) => protectSignedOutSearchRecords()).catch(() => {});
        }
        if (!saved || !current()) return;
        bind(saved.token);
        const network = await NetInfo.fetch().catch(() => null);
        if (!current()) return;
        if (network?.isConnected === false || network?.isInternetReachable === false) {
          if (saved.user) applyAccount(saved.user);
          else { token.current = null; configureSession(null); }
          return;
        }
        if (Platform.OS !== 'web' && saved.user && await serverErasedAccount(saved.token).catch(() => false)) {
          await confirmAccountErasure(saved.user._id, () => current() ? close(false) : undefined);
          return;
        }
        try {
          await refresh();
        } catch (error) {
          if (!current()) return;
          if (!(error instanceof ApiError) || ![0, 404, 429, 500, 502, 503, 504].includes(error.status)) throw error;
          if (saved.user) applyAccount(saved.user);
          else { token.current = null; configureSession(null); }
        }
      } catch {
        if (current()) await close(true).catch(() => {});
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [applyAccount, bind, close, refresh]);

  useEffect(() => {
    if (Platform.OS === 'web' || loading) return;
    const check = () => {
      void checkAccountErasures(closeErased).catch(() => {});
    };
    const unwatch = NetInfo.addEventListener(network => {
      if (network.isConnected !== false && network.isInternetReachable !== false) check();
    });
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') check(); }, 60_000);
    return () => { unwatch(); foreground.remove(); clearInterval(timer); };
  }, [closeErased, loading]);

  const account = user?._id;
  useEffect(() => {
    if (!account || Platform.OS === 'web') return;
    const protect = () => {
      if (activeAccountId() !== account) return;
      void migratePrivateAccount(account).catch(() => {});
      void pruneLiveEvaluationMobileCache(account).catch(() => {});
      void import('./librarySearch').then(({ protectPrivateSearch }) => protectPrivateSearch(account)).catch(() => {});
    };
    protect();
    const app = AppState.addEventListener('change', state => { if (state === 'active') protect(); });
    return () => app.remove();
  }, [account]);

  const setLogin = async (credential: string, account: User) => {
    const revision = ++generation.current;
    const previous = activeAccountId();
    if (previous) await flushPrivateAccount(previous);
    if (revision !== generation.current || accountWasErased(account._id)) return;
    token.current = null;
    configureSession(null);
    setAccountId(null);
    setUser(null);
    if (previous && previous !== account._id) await clearLiveEvaluationMobileCache(previous);
    await saveStoredSession(credential, account);
    if (revision !== generation.current) return;
    bind(credential);
    applyAccount(account);
    if (Platform.OS !== 'web') void refresh().catch(() => {});
  };
  const logout = async () => {
    // Revoke the server session and device registration before confirming sign-out.
    const credential = token.current;
    const account = activeAccountId();
    if (account && Platform.OS !== 'web') await refresh().catch(() => {});
    const pushToken = await SecureStore.getItemAsync('acb.push');
    if (credential !== token.current) return;
    try {
      if (pushToken) await api('/mobile/push-device', 'DELETE', { token: pushToken });
      if (credential === token.current) await api('/auth/logout', 'POST', {});
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
    }
    // A delayed revocation response must not remove a newer account's session.
    if (account) await flushPrivateAccount(account);
    if (credential === token.current) await close(false);
  };
  const deleteAccount = async (grant: string) => {
    const account = activeAccountId();
    if (!account) throw new Error('Hesabını silmek için giriş yap.');
    if (Platform.OS !== 'web') {
      const result = await api<{ erasureWitness?: string }>('/auth/me');
      if (!result.erasureWitness) throw new Error('Silme işlemi için cihaz doğrulaması alınamadı.');
      await rememberErasureWitness(account, result.erasureWitness);
    }
    if (activeAccountId() !== account) throw new Error('Oturum değişti. Silme işlemini yeniden aç.');
    try {
      const result = await api<{ deleted: boolean }>('/user/account', 'DELETE', { grant });
      if (result.deleted !== true) throw new ApiError(502, 'Silme işlemi doğrulanamadı.');
    } catch (error) {
      if (Platform.OS !== 'web' && error instanceof ApiError && [0, 401, 409, 502, 503, 504].includes(error.status)) {
        void checkAccountErasures(closeErased).catch(() => {});
        throw new Error('Silme yanıtı alınamadı. Bağlantı geldiğinde hesap durumu doğrulanacak.');
      }
      throw error;
    }
    if (Platform.OS === 'web') await close(false);
    else await confirmAccountErasure(account, closeErased).catch(() => {});
  };
  return <Context.Provider value={{ user, loading, expired, setLogin, refresh, logout, deleteAccount }}>{children}</Context.Provider>;
}
