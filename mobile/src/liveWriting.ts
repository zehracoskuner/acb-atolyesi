import NetInfo from '@react-native-community/netinfo';
import { randomUUID } from 'expo-crypto';
import { AppState } from 'react-native';
import { liveWritingApi } from '../../shared/liveWriting.js';
import { createLiveWritingSession } from '../../shared/liveWritingClient';
import { activeAccountId, api } from './api';
import { subscribeCommunity } from './communityStore';
import { readPrivate, writePrivate } from './privateVault';
import { createLiveEvaluationSession, liveEvaluationApi } from '../../shared/liveWritingEvaluationClient';
import { liveEvaluationMobileStorage } from './liveWritingEvaluationStorage';
import { personalResultApi } from '../../shared/liveWritingPersonalResult';
import { resultAppearanceApi, resultThemeAdminApi } from '../../shared/liveWritingResultAppearance';

export const liveWriting = liveWritingApi(api);
export const liveEvaluation = (eventId: string) => liveEvaluationApi(api, eventId);
export const livePersonalResult = (eventId: string) => personalResultApi(api, eventId);
export const liveResultAppearance = resultAppearanceApi(api);
export const adminResultThemes = resultThemeAdminApi(<T>(path: string, method: string, body?: unknown) =>
  api<T>(`/admin${path}`, method, body));

export function openLiveEvaluationSession(account: string, eventId: string, initiallyFocused = true) {
  if (activeAccountId() !== account) throw new Error('Oturum değişti.');
  const session = createLiveEvaluationSession({ account, eventId, activeAccount: activeAccountId, endpoint: liveEvaluation(eventId),
    storage: liveEvaluationMobileStorage(account, eventId), uuid: randomUUID });
  let focused = initiallyFocused;
  const visibility = () => session.setActive(focused && AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const app = AppState.addEventListener('change', visibility);
  const network = NetInfo.addEventListener(state => session.setConnected(state.isConnected !== false && state.isInternetReachable !== false));
  const unsubscribe = subscribeCommunity(() => { if (activeAccountId() !== account) void close(); });
  visibility();
  async function close(clear = false) { unsubscribe(); app.remove(); network(); await session.close(clear); }
  return { ...session, ready: session.start(), close, setFocused(next: boolean) { focused = next; visibility(); } };
}

export async function openLiveWritingSession(account: string, eventId: string, initiallyFocused = true) {
  const key = `live-writing:${account}:${eventId}`;
  const writerKey = `${key}:writer`;
  let writerId = randomUUID();
  let writerStorageError: unknown;
  try {
    const savedWriter = await readPrivate(account, writerKey);
    if (savedWriter) writerId = savedWriter;
    else await writePrivate(account, writerKey, writerId);
  } catch (failure) { writerStorageError = failure; }
  if (activeAccountId() !== account) throw new Error('Oturum değişti.');
  const session = createLiveWritingSession({ account, eventId, writerId, activeAccount: activeAccountId, endpoint: liveWriting(eventId),
    storage: { read: () => readPrivate(account, key), write: async value => {
      await writePrivate(account, key, value);
      if (writerStorageError) {
        await writePrivate(account, writerKey, writerId);
        writerStorageError = undefined;
      }
    } },
  });
  let focused = initiallyFocused;
  function updateVisibility() { session.setActive(focused && AppState.currentState !== 'background' && AppState.currentState !== 'inactive'); }
  const app = AppState.addEventListener('change', updateVisibility);
  const network = NetInfo.addEventListener(state => session.setConnected(state.isConnected !== false && state.isInternetReachable !== false));
  updateVisibility();
  void session.start();
  const unsubscribe = subscribeCommunity(() => { if (activeAccountId() !== account) void close(); });
  async function close() { unsubscribe(); app.remove(); network(); await session.close(); }
  return { ...session, close, setFocused(value: boolean) { focused = value; updateVisibility(); } };
}
