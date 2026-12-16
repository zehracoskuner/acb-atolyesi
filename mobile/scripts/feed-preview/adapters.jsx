// Test-only navigation/session adapters. All application requests use the real api.ts.
import React, { useEffect, useState } from 'react';
import { configureSession, setAccountId } from '../../src/api';
const params = new URLSearchParams(location.search);
let account = params.has('guest') ? null : { _id: 'viewer', kullaniciAdi: 'deniz_yazar', profileComplete: true, role: params.get('adminRole') || 'user' };
setAccountId(account?._id || null);
if (params.has('adminRole') && account) configureSession('qa-admin-session');
window.changeFeedAccount = value => { account = value; setAccountId(value?._id || null); window.dispatchEvent(new Event('qa-account')); };
export function useSession() {
  const [user, setUser] = useState(account);
  useEffect(() => { const update = () => setUser(account); window.addEventListener('qa-account', update); return () => window.removeEventListener('qa-account', update); }, []);
  return { user, loading: false };
}
export function useSync() { return { online: navigator.onLine }; }
let phoneOn = false;
export async function phoneNotificationStatus() { return phoneOn ? 'on' : 'off'; }
export async function enablePush() { phoneOn = true; }
export async function disablePush() { phoneOn = false; }
export const NotificationFeedbackType = { Success: 'success' };
export async function notificationAsync() {}
export async function discardLocalDrafts() {}
export async function pickAndUpload() { return null; }
export const useFocusEffect = callback => useEffect(callback, [callback]);
let guard;
export function usePreventRemove(enabled, callback) { useEffect(() => { guard = enabled ? callback : null; return () => { guard = null; }; }, [enabled, callback]); }
const testNavigation = { dispatch: () => history.back() };
export const useNavigation = () => testNavigation;
export const useIsFocused = () => true;
const href = target => typeof target === 'string' ? target : target.pathname.replace(/\[([^\]]+)\]/g, (_, key) => target.params[key]) + '?' + new URLSearchParams(target.params);
export const router = { push: target => { location.hash = href(target); }, replace: target => location.replace('#' + href(target)), back: () => guard ? guard() : history.back(), canGoBack: () => true,
  setParams: values => {
    const [path, search] = location.hash.slice(1).split('?');
    const params = new URLSearchParams(search);
    for (const [key,value] of Object.entries(values)) params.set(key,value);
    location.replace(`#${path}?${params}`);
  },
};
export const Stack = { Screen: () => null };
export function useLocalSearchParams() {
  const [pathname, search] = location.hash.slice(1).split('?');
  return { ...(pathname.startsWith('/admin/') && { section: pathname.split('/')[2] }),
    ...(/^\/workshop(?:-write|-review|-result|-public|-archive)?\//.test(pathname) && { id: pathname.split('/')[2] }), ...Object.fromEntries(new URLSearchParams(search)) };
}
