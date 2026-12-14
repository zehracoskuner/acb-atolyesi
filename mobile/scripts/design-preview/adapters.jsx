import { Alert, Keyboard } from 'react-native';
Keyboard.isVisible ||= () => false;
Alert.alert = (title, message, buttons = []) => { if (window.confirm(title + '\n' + (message || ''))) buttons.find(b => b.style !== 'cancel')?.onPress?.(); };
import React, { useEffect, useState } from 'react';
import { api, configureSession, setAccountId } from '../../src/api';
import { DraftEngine, fromChapter } from '../../src/draftEngine';
export { groupDeviceDrafts, studioContinuation } from '../../src/studioStorage.ts';
export const user = { _id: 'visual-author', kullaniciAdi: new URLSearchParams(window.location.search).has('long') ? 'uzun_bir_kullanici_adi_12345' : 'deniz_yazar', email: 'deniz@example.test', profileComplete: true, bio: 'Kelimelerin peşinde. Biraz şehir, biraz düş, biraz da yol.', canChooseUsername: false };
setAccountId(user._id);
const appearanceAdmin = new URLSearchParams(location.search).has('appearanceQA') ? { ...user, role: 'admin' } : null;
const incompleteUser = { ...user, kullaniciAdi: 'google_1234567890', profileComplete: false, canChooseUsername: true, authProvider: 'google' };
const works = [
  { _id: 'visual-1', title: 'Şehrin Unuttuğu Sesler', author: { _id: 'visual-author', kullaniciAdi: 'deniz_yazar' }, genres: ['Öykü', 'Dram'], chapterCount: 8, status: 'published', description: 'Bazı sokaklar bir yere çıkmaz. Bazılarıysa insanın yıllardır unuttuğunu sandığı bir kapıyı açar. İstanbul’un arka sokaklarında birbirine değen hayatların hikâyesi.' },
  { _id: 'visual-2', title: 'Bir Başka Gökyüzü', author: { _id: 'other', kullaniciAdi: 'ece_kalem' }, genres: ['Fantastik'], chapterCount: 12, status: 'draft' },
  { _id: 'visual-3', title: 'Kıyıda Kalanlar', author: { _id: 'other2', kullaniciAdi: 'arda_s' }, genres: ['Roman', 'Dram'], chapterCount: 4, status: 'draft' },
];
const chapter = { _id: 'visual-chapter', title: 'Sokağın Sonundaki Işık', content: '<p>Sabah, şehrin henüz kendine gelmediği bir saatte başladı. Pencerenin önünde duran fincandan yükselen buhar, dışarıdaki sisle aynı renkteydi.</p><p>Defterini açtı. Dün yarım bıraktığı cümle hâlâ oradaydı; bitmesini bekleyen bir yol gibi.</p><blockquote>İnsan bazen bir yere varmak için değil, kendi sesini duymak için yürür.</blockquote><p>Sokağın sonundaki ışık yanıyordu. Birinin, bütün gece o masada oturduğunu düşündü. Belki de her hikâye, bir başkasının uykusuzluğuna açılan küçük bir pencereydi.</p>', revision: 2, status: 'draft' };
const feed = [
  { _id: 'log-1', type: 'log', author: { _id: 'other', kullaniciAdi: 'ece_kalem' }, createdAt: new Date().toISOString(), content: 'Bugün bir karakterimin sesini ilk kez gerçekten duydum. Bazen hikâyeyi ilerletmek için yazmayı bırakıp biraz dinlemek gerekiyormuş.', likeCount: 12, likedByMe: false, relatedWork: works[1] },
  { _id: 'chapter-2', type: 'chapter', author: { _id: 'other2', kullaniciAdi: 'arda_s' }, createdAt: new Date().toISOString(), chapter: { title: 'Denize Bakan Pencere' }, work: works[2], likeCount: 7, likedByMe: true },
];
const sync = { online: true, tick: 0, issues: [], error: null, sync: async () => {} };
const authFixture = window.__authQa;
let authUser = authFixture?.user;
if (authFixture) { configureSession(authFixture.token || null); setAccountId(authUser?._id || null); }
export const useSession = () => ({
  user: authFixture ? authUser : new URLSearchParams(window.location.search).has('guest') ? null : window.location.hash.includes('/auth/complete') ? incompleteUser : appearanceAdmin ?? user,
  loading: false, expired: false, logout: async () => {},
  refresh: async () => { if (authFixture) authUser = (await api('/auth/me')).user; },
  setLogin: async (token, account) => {
    if (authFixture) { configureSession(token); setAccountId(account._id); authUser = account; }
  },
});
export const useSync = () => sync;
export const removeChapterDraft = async () => {};
export const discardLocalDrafts = async () => {};
export const disablePush = async () => {};
export default {
  fetch: async () => ({ isConnected: navigator.onLine, isInternetReachable: navigator.onLine }),
  addEventListener(listener) {
    const update = () => listener({ isConnected: navigator.onLine, isInternetReachable: navigator.onLine });
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  },
};
export const useIsFocused = () => true;
export const useFocusEffect = callback => useEffect(callback, [callback]);
export const usePreventRemove = (enabled, callback) => { useEffect(() => { window.__characterGuard = enabled ? callback : null; return () => { window.__characterGuard = null; }; }, [enabled, callback]); };
export const useNavigation = () => ({ dispatch: action => action(), addListener: () => () => {} });
const href = target => typeof target === 'string' ? target : target.pathname.replace(/\[([^\]]+)\]/g, (_, key) => target.params?.[key] || key) + '?' + new URLSearchParams(target.params);
export const router = { canGoBack: () => true, back: () => window.__characterGuard ? window.__characterGuard({ data: { action: () => history.back() } }) : history.back(), push: target => { window.location.hash = href(target); }, replace: target => { window.location.hash = href(target); },
  setParams: params => {
    const [route, search] = location.hash.split('?');
    const query = new URLSearchParams(search);
    for (const [key, value] of Object.entries(params)) query.set(key, value);
    history.replaceState(null, '', `${route}?${query}`);
  },
};
export const Stack = Object.assign(({ children }) => <>{children}</>, { Screen: () => null });
export function Redirect({ href }) {
  useEffect(() => router.replace(href), [href]);
  return null;
}
export const useLocalSearchParams = () => {
  const [route, search] = location.hash.split('?');
  const query = Object.fromEntries(new URLSearchParams(search));
  const [, , area, detail] = route.split('/');
  if (route === '#/compose' || route === '#/reading-collection') return query;
  if (route.startsWith('#/discussion/')) return { id: area, ...query };
  if (route.startsWith('#/read/')) return { workId: area, chapterId: detail, ...query };
  if (route.startsWith('#/profile/')) return { id: area, ...query };
  if (/^#\/(characters|plot|tools)\//.test(route)) return { workId: area, id: detail, ...query };
  return { mode: area || 'login', id: 'visual-1', workId: 'visual-1', chapterId: chapter._id, ...query };
};
export const readDeviceStudio = async () => ({ drafts: [], works, indexError: null });
export const cacheStudioIndex = async () => {};
export const pickAndUpload = async endpoint => endpoint === '/upload' && new URLSearchParams(location.search).has('coverTest')
  ? { url: 'https://visual-qa.invalid/covers/new.png' } : null;
export const GoogleSignin = {
  configure() {}, async hasPlayServices() {},
  async signIn() { return authFixture?.idToken ? { type: 'success', data: { idToken: authFixture.idToken } } : { type: 'cancelled' }; },
};
export const openDraft = async () => new DraftEngine(fromChapter(chapter, user._id, 'visual-1'), { read: async () => null, write: async () => {} }, async d => ({ ...chapter, title: d.title, content: d.content, revision: d.baseRevision + 1 }), () => {});
function result(path) {
  if (!path) return null;
  if (path === '/auth/me' && appearanceAdmin) return { user: appearanceAdmin };
  if (path === '/admin/stats' && appearanceAdmin) return { kullanicilar: { toplam: 5 }, icerik: { toplamEser: 3, toplamBolum: 10 }, bekleyen: { reviewQueue: 0, sikayetler: 0, feedback: 0 } };
  if (path === '/world/visual-1') return { world: { locations: [], timeline: [], rules: [], notes: [] } };
  if (path === '/works/visual-1/notes') return { items: [] };
  if (path.includes('feed?')) return { items: path.includes('following') ? feed.slice(0, 1) : feed, hasMore: false };
  if (path === '/works/genres') return { genres: ['Öykü', 'Roman', 'Fantastik', 'Dram', 'Deneme', 'Macera'].map(genre => ({ genre, count: 3 })) };
  if (path.startsWith('/works/discover')) { const q = new URLSearchParams(path.split('?')[1]); const items = works.filter(w => w.title.toLocaleLowerCase('tr').includes((q.get('q') || '').toLocaleLowerCase('tr')) && (!q.get('genres') || w.genres.includes(q.get('genres')))); return { items, pagination: { totalPages: 1, total: items.length } }; }
  if (path.startsWith('/search/users')) return { items: [user] };
  if (path === '/user/profile') return { user, stats: { totalWorks: 3, totalViews: 1240, totalLikes: 86, totalWords: 18420 } };
  if (path.startsWith('/public/profile/')) return path.endsWith('/works') ? { items: works.slice(1) } : { user: { ...user, _id: path.split('/')[3], followerCount: 42, followingCount: 18, isFollowedByMe: false } };
  if (path.startsWith('/notifications?')) return { unreadCount: 1, items: [
    { _id: 'notice-1', text: 'ece_kalem günlük girdini beğendi.', type: 'log_like', log: 'log-1', sender: { _id: 'other1', kullaniciAdi: 'ece_kalem' }, read: false, createdAt: new Date().toISOString() },
    ...(!path.includes('unread=1') ? [{ _id: 'notice-2', text: 'arda_s seni takip etmeye başladı.', type: 'follow', sender: { _id: 'other2', kullaniciAdi: 'arda_s' }, read: true, createdAt: new Date().toISOString() }] : []),
  ] };
  if (path === '/library') return { items: works.slice(1) };
  if (path.startsWith('/library/check')) return { inLibrary: false };
  if (path.startsWith('/likes/check')) return { liked: false, likeCount: 24 };
  if (path === '/reading-progress') {
    const completion = new URLSearchParams(location.search).get('readingDone');
    return { items: [{ story: works[0], chapter, scrollPosition: completion ? 100 : 38,
      ...(completion && { nextChapter: completion === 'next' ? { _id: 'chapter-two', title: 'Unutulmuş Bir Mektup' } : null }) }] };
  }
  if (path.startsWith('/reading-progress/')) return { found: false };
  if (/\/chapters\//.test(path)) return { item: chapter };
  if (path.endsWith('/chapters')) return { items: [
    { ...chapter, _id: 'chapter-two', title: 'Unutulmuş Bir Mektup', order: 11 },
    { ...chapter, order: 9, status: 'published' },
    ...Array.from({ length: 8 }, (_, index) => ({ ...chapter, _id: `previous-chapter-${index}`, title: `Bölüm ${index + 1}`, order: index + 1, status: 'published' })),
  ] };
  if (path === '/user/works' || path === '/user/works?metrics=1') return { items: works };
  if (path.startsWith('/logs/')) return { items: feed.filter(i=>i.type==='log'), hasMore: false };
  if (path === '/works' || path === '/works?studio=1') return { items: works.filter(w => w.author._id === user._id), latestChapter: { chapterId: chapter._id, workId: works[0]._id, title: chapter.title, savedAt: '2026-11-30T12:00:00Z' } };
  if (path.startsWith('/works/') || path.startsWith('/public/works/')) return { item: works[0] };
  if (path === '/mobile/config') return { termsVersion: 'test', legal: [], features: {} };
  return { items: [] };
}
export function useResource(path) {
  const query = new URLSearchParams(location.search);
  const archiveQA = query.has('archiveQA') && /^\/(?:world\/[^/]+|works\/[^/]+\/notes)$/.test(path || '');
  const exerciseCharacters = location.hash.startsWith('#/atolye') && path?.startsWith('/characters?workId=');
  const transportQA = path === '/notes' || archiveQA || exerciseCharacters || /^#\/(characters|plot)\//.test(location.hash) || query.has('coverTest') && path === '/works/visual-1';
  const [data, setData] = useState(() => transportQA ? null : result(path));
  const [loading, setLoading] = useState(transportQA); const [error, setError] = useState(null);
  const reload = async () => {
    if (!transportQA) { setData(result(path)); return; }
    setLoading(true); setError(null);
    try { const response = await fetch('https://visual-qa.invalid/api' + path); const body = await response.json(); if (!response.ok) throw new Error(body.message); setData(body); }
    catch (e) { setError(e); } finally { setLoading(false); }
  };
  useEffect(() => { void reload(); }, [path]);
  return { data, loading, error, setData, reload };
}
