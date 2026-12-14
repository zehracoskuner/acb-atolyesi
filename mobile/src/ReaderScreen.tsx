import { router, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, AppState, BackHandler, Keyboard, Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { api, ApiError, message } from './api';
import { hapticSuccess } from './hapticFeedback';
import { orderedChapters } from './chapterOrder';
import { useSession } from './session';
import { joinAtelier } from './components/MemberGate';
import { discardClearedPosition, preferredReadingPosition, readPosition, trackReading, type RemoteReadingPosition } from './reading';
import { canDownload, changeBookmarks, deleteDownload, listDownloads, readBookmarks, readDownload, readWorkBookmarks, saveDownload, syncBookmarks, type ChapterIndex, type ChapterReaderData, type ReaderBookmark, type WorkBookmark } from './offlineReading';
import { defaultReaderPrefs, parseReaderPrefs, readerPrefsKey, readerThemes, resolveReaderPalette, resumeLocation, type ReaderBlock, type ReaderLocation, type ReaderPalette, type ReaderPrefs } from './readerModel';
import { ReaderSurface, type ReaderMessage } from './components/ReaderSurface';
import { focusReaderControl, ReaderButton, ReaderIconButton, ReaderLayer, ReaderSheet } from './components/ReaderControls';
import { BookCover } from './components/BookCover';
import { BookmarkEditor, type BookmarkDetails } from './components/BookmarkEditor';
import { defaultBookmarkColor } from '../../shared/bookmarkColors.js';
import { ReaderComments } from './components/ReaderComments';
import { speechRates, useReaderSpeech } from './readerSpeech';
import type { Work } from './types';
import { fonts } from './ui';
import type { SearchQuote } from './librarySearch';
import { quotePolicy, type QuoteSelection } from '../../shared/quoteSource.js';
import { useChapterEndComments } from './useChapterEndComments';

type Panel = 'settings' | 'menu' | 'comments' | 'paragraph' | 'detached' | 'preface' | 'bookmarks' | 'speech' | null;
type Loaded = { chapter: ChapterReaderData; work: Work; chapters: ChapterIndex[]; preview: boolean; offline: boolean; initial: ReaderLocation };
const bookmarkLocation = (bookmark: ReaderBookmark, chapter: ChapterReaderData): ReaderLocation => {
  const block = chapter.blocks.find(candidate => bookmark.paragraphId && candidate.paragraphId === bookmark.paragraphId);
  const original = bookmark.location.anchor;
  if (block) return { scrollPosition: bookmark.location.scrollPosition, anchor: { id: block.id, paragraphId: block.paragraphId,
    fraction: original?.id === block.id ? original.fraction : 0 } };
  return bookmark.version === chapter.contentVersion ? bookmark.location : { scrollPosition: 0 };
};
// One explicit guest-to-member handoff; never imported as an account's saved history.
const guestResume = new Map<string, ReaderLocation>();
function ReaderContent({ workId, chapterId, mode, discussion, passage, matchVersion, bookmarkId, inlineComment }: {
  workId: string; chapterId: string; mode?: string; discussion?: string; passage?: string; matchVersion?: string; bookmarkId?: string; inlineComment?: string;
}) {
  const { user } = useSession();
  const focused = useIsFocused();
  const accountId = user?._id;
  const [prefs, setPrefs] = useState<ReaderPrefs>(defaultReaderPrefs), [prefsReady, setPrefsReady] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null), [error, setError] = useState<unknown>(null), [loading, setLoading] = useState(true);
  const chapterComments = useChapterEndComments(loaded?.offline ? undefined : loaded?.chapter._id);
  const speech = useReaderSpeech(accountId, loaded?.chapter._id || chapterId, loaded?.chapter.contentVersion, loaded?.chapter.blocks);
  const [panel, setPanel] = useState<Panel>(null), [paragraph, setParagraph] = useState<ReaderBlock>(), [selection, setSelection] = useState<QuoteSelection | null>(null), [notice, setNotice] = useState('');
  const [percent, setPercent] = useState(0), [tools, setTools] = useState(false), [surfaceReady, setSurfaceReady] = useState(false), [reducedMotion, setReducedMotion] = useState(true);
  const [counts, setCounts] = useState<Record<number, number>>({}), [detachedCount, setDetachedCount] = useState(0), [like, setLike] = useState<{ liked: boolean; likeCount: number }>();
  const [commentTotal, setCommentTotal] = useState<number>();
  const likeRequest = useRef(0), summaryRequest = useRef(0), countsRequest = useRef(0);
  const likePending = useRef(false), [likeBusy, setLikeBusy] = useState(false);
  const [newVersion, setNewVersion] = useState(false);
  const acceptTotal = useCallback((total: number) => { summaryRequest.current++; setCommentTotal(total); }, []);
  const commentBack = useRef<(() => boolean) | null>(null), discussionOpened = useRef(false);
  const [library, setLibrary] = useState<boolean>(), [busy, setBusy] = useState(false), [actionError, setActionError] = useState(''), [progressError, setProgressError] = useState('');
  const [downloaded, setDownloaded] = useState(false), [bookmarks, setBookmarks] = useState<WorkBookmark[]>([]);
  const [jump, setJump] = useState<ReaderLocation>();
  const [bookmarkEditor, setBookmarkEditor] = useState<ReaderLocation>();
  const customizeBookmark = useRef(false);
  const location = useRef<ReaderLocation>({ scrollPosition: 0 }), restored = useRef(false), changed = useRef(false), generation = useRef(0), running = useRef(false);
  const lastSave = useRef(0), positionTime = useRef(0), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsButton = useRef<View>(null), menuButton = useRef<View>(null), origin = useRef<View | null>(null);
  const surface = useRef<React.ElementRef<typeof ReaderSurface>>(null);
  const { colors: c, dark: readerDark } = resolveReaderPalette(prefs.theme);
  const index = loaded?.chapters.findIndex(ch => ch._id === loaded.chapter._id) ?? -1;
  const previous = loaded?.chapters[index - 1], next = loaded?.chapters[index + 1];
  const prefsKey = readerPrefsKey(accountId);
  const surfacePrefs = useMemo(() => loaded?.offline ? { ...prefs, markers: false } : prefs, [loaded?.offline, prefs]);
  const bookmarkBlocks = useMemo(() => loaded ? bookmarks.flatMap(mark => {
    const id = mark.chapterId === loaded.chapter._id ? bookmarkLocation(mark, loaded.chapter).anchor?.id : undefined;
    return id ? [id] : [];
  }) : [], [bookmarks, loaded]);
  const join = (register = false) => {
    const sameTarget = loaded?.chapter._id === chapterId;
    if (sameTarget) {
      const anchor = location.current.anchor;
      const block = loaded?.chapter.blocks.find(b => b.id === anchor?.id);
      guestResume.set(`${workId}:${chapterId}`, { scrollPosition: 0, ...(anchor ? { anchor: { ...anchor, fraction: anchor.fraction * (block?.anchorScale ?? 1) } } : {}) });
    }
    save();
    joinAtelier({ pathname: '/read/[workId]/[chapterId]', params: { workId, chapterId, mode: sameTarget ? 'preview' : 'start',
      ...(['comments', 'paragraph', 'detached'].includes(panel || '') ? { discussion: panel!, passage: paragraph?.paragraphId ?? paragraph?.id } : {}) } }, register ? 'register' : 'login');
  };
  useEffect(() => { let active = true; AsyncStorage.getItem(prefsKey).then(value => { if (active) setPrefs(parseReaderPrefs(value)); }).catch(() => { if (active) setNotice('Tercihler alınamadı; varsayılan görünüm açık.'); }).finally(() => { if (active) setPrefsReady(true); }); return () => { active = false; }; }, [prefsKey]);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReducedMotion);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => sub.remove();
  }, []);
  const save = useCallback(() => {
    if (!user || !restored.current || !changed.current || !loaded || loaded.preview) return;
    const snapshot = { storyId: workId, chapterId: loaded.chapter._id, ...location.current, savedAt: positionTime.current, contentVersion: loaded.chapter.contentVersion };
    changed.current = false; lastSave.current = Date.now();
    void trackReading(user._id, snapshot, false, !loaded.offline).then(() => setProgressError('')).catch(e => setProgressError(e instanceof ApiError ? 'Konum cihazda saklandı; sunucu eşitlemesi bekliyor.' : 'Konum cihazda saklanamadı. Tekrar dene.'));
  }, [user, loaded, workId]);
  useEffect(() => { const sub = AppState.addEventListener('change', state => { if (state !== 'active') save(); }); return () => { sub.remove(); if (timer.current) clearTimeout(timer.current); save(); }; }, [save]);
  const load = useCallback(async (keepLocation?: ReaderLocation) => {
    const request = ++generation.current; setLoading(true); setError(null);
    try {
      const local = accountId && (mode === 'resume' || mode === 'download') ? await readPosition(accountId, workId).catch(() => null) : null;
      let result: Omit<Loaded, 'initial'>;
      const offline = async () => {
        if (!accountId) return null;
        const cached = await readDownload(accountId, workId, chapterId);
        if (!cached) return null;
        const chapters = orderedChapters((await listDownloads(accountId)).filter(item => item.work._id === workId).map(item => item.chapter));
        return { ...cached, chapters, preview: false, offline: true };
      };
      const network = accountId ? await NetInfo.fetch().catch(() => null) : null;
      try {
        if (network?.isConnected === false || network?.isInternetReachable === false) throw new ApiError(0, 'İnternet bağlantısı yok.');
        const response = await api<{ item: ChapterReaderData; preview?: boolean }>(accountId ? `/public/works/${workId}/chapters/${chapterId}` : `/public/works/${workId}/preview`);
        const [work, listing] = await Promise.all([
          api<{ item: Work }>(`/public/works/${workId}`), api<{ items: ChapterIndex[] }>(`/public/works/${workId}/chapters?reader=1`),
        ]);
        result = { work: work.item, chapter: response.item, chapters: orderedChapters(listing.items), preview: !!response.preview, offline: false };
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.status !== 0) throw cause;
        const cached = await offline();
        if (!cached) throw cause;
        result = cached;
      }
      let saved = local;
      if (accountId && mode === 'resume' && !result.offline) {
        try {
          const remote = await api<RemoteReadingPosition>(`/reading-progress/${workId}`);
          if (!remote.found && remote.clearedAt !== undefined) void discardClearedPosition(accountId, workId, remote.clearedAt).catch(() => {});
          saved = preferredReadingPosition(workId, local, remote);
        } catch { /* Local progress remains available offline. */ }
      }
      if (request !== generation.current) return;
      if (!Array.isArray(result.chapter.blocks)) throw new Error('Bölüm açılamadı.');
      if (mode === 'resume' && saved && saved.chapterId !== chapterId && result.chapters.some(ch => ch._id === saved!.chapterId)) {
        router.replace({ pathname: '/read/[workId]/[chapterId]', params: { workId, chapterId: saved.chapterId, mode: 'resume' } }); return;
      }
      const initial = { ...(keepLocation ?? (mode === 'preview' ? guestResume.get(`${workId}:${chapterId}`) || { scrollPosition: 0 } : resumeLocation(mode === 'download' ? 'resume' : mode, result.chapter._id, saved))) };
      if (mode === 'preview' && accountId) guestResume.delete(`${workId}:${chapterId}`);
      if (saved?.contentVersion && saved.contentVersion !== result.chapter.contentVersion) delete initial.anchor;
      if ((mode === 'download' || mode === 'source') && passage) {
        const match = result.chapter.blocks.find(block => block.paragraphId === passage ||
          (result.chapter.contentVersion === matchVersion && block.id === passage));
        if (match) initial.anchor = { id: match.id, paragraphId: match.paragraphId, fraction: 0 };
        else if (mode === 'source') setNotice('Kaynak pasaj değişmiş olabilir. Bölümün güncel metni açıldı.');
      }
      if (accountId && bookmarkId && !result.preview) {
        const marks = await readBookmarks(accountId, workId, result.chapter._id).catch(() => []);
        if (request !== generation.current) return;
        const bookmark = marks.find(mark => mark.id === bookmarkId);
        if (bookmark) {
          const target = bookmarkLocation(bookmark, result.chapter);
          Object.assign(initial, target);
          if (bookmark.version !== result.chapter.contentVersion && !target.anchor) setNotice('Ayraç pasajı artık bulunamadı. Bölümün başı açıldı.');
        }
        else setNotice('Bu ayraç artık cihazda bulunmuyor.');
      }
      location.current = initial; setPercent(initial.scrollPosition);
      setJump(undefined);
      setNewVersion(false);
      setLoaded({ ...result, initial });
      if (accountId && !result.offline && !canDownload(result.work)) {
        void deleteDownload(accountId, workId, chapterId).catch(() => {});
        setDownloaded(false);
      }
      if (!accountId && result.chapter._id !== chapterId) setNotice('Bu bölümü okumak için giriş yap.');
    } catch (e) {
      if (accountId && e instanceof ApiError && [403, 404, 410, 428].includes(e.status)) {
        void deleteDownload(accountId, workId, chapterId).catch(() => {});
      }
      if (request === generation.current) { setLoaded(null); setError(e); }
    }
    finally { if (request === generation.current) setLoading(false); }
  }, [workId, chapterId, mode, accountId, passage, matchVersion, bookmarkId]);
  useEffect(() => { const requests = generation; void load(); return () => { requests.current++; }; }, [load]);
  useEffect(() => {
    if (!accountId) return;
    let active = true;
    void listDownloads(accountId).then(items => { if (active) setDownloaded(items.some(item => item.work._id === workId && item.chapter._id === chapterId)); }).catch(() => {});
    void readWorkBookmarks(accountId, workId).then(items => { if (active) setBookmarks(items); }).catch(() => { if (active) setNotice('Ayraçlar açılamadı.'); });
    if (!loaded?.offline) void syncBookmarks(accountId).then(async () => {
      const items = await readWorkBookmarks(accountId, workId);
      if (active) setBookmarks(items);
    }).catch(() => {});
    return () => { active = false; };
  }, [accountId, workId, chapterId, loaded?.offline]);
  const refreshComments = useCallback(() => {
    if (!loaded || loaded.offline) return;
    const request = generation.current, summary = ++summaryRequest.current, markerSummary = ++countsRequest.current;
    const latestMarkers = () => request === generation.current && markerSummary === countsRequest.current;
    void api<{ counts: Record<number, number>; detachedCount: number }>(`/inline-comments?chapterId=${loaded.chapter._id}&summary=1&contentVersion=${loaded.chapter.contentVersion}`).then(r => { if (latestMarkers()) { setCounts(r.counts); setDetachedCount(r.detachedCount); } }).catch(e => { if (latestMarkers() && e instanceof ApiError && e.status === 409) { setCounts({}); setNewVersion(true); } });
    void api<{ total: number }>(`/comments/chapter/${loaded.chapter._id}?summary=1`).then(r => { if (request === generation.current && summary === summaryRequest.current) setCommentTotal(r.total); }).catch(() => {});
  }, [loaded]);
  const likeChapter = loaded?.offline ? undefined : loaded?.chapter._id;
  const refreshLike = useCallback(async (intended?: boolean) => {
    if (!likeChapter || likePending.current) return;
    const request = generation.current, revision = ++likeRequest.current;
    try {
      const result = await api<{ liked: boolean; likeCount: number }>(`/chapters/${likeChapter}/like/check`);
      if (request === generation.current && revision === likeRequest.current) {
        setLike({ ...result, likeCount: Math.max(0, result.likeCount) });
        if (intended === result.liked) setActionError('');
      }
    } catch { /* Recheck on reconnect, focus or the next explicit like. */ }
  }, [likeChapter]);
  useEffect(() => { refreshComments(); if (!loaded || loaded.offline) return;
    let active = true;
    if (accountId) void api<{ inLibrary: boolean }>(`/library/check/${workId}`).then(r => { if (active) setLibrary(r.inLibrary); }).catch(() => {});
    return () => { active = false; };
  }, [loaded, accountId, workId, refreshComments]);
  useEffect(() => {
    if (!focused || !likeChapter) return;
    void refreshLike();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') { refreshComments(); void refreshLike(); } });
    let wasOffline = false;
    const unsubscribe = NetInfo.addEventListener(state => {
      if (state.isConnected === false || state.isInternetReachable === false) wasOffline = true;
      else if (state.isConnected && wasOffline) { wasOffline = false; void refreshLike(); }
    });
    return () => { sub.remove(); unsubscribe(); };
  }, [focused, likeChapter, refreshComments, refreshLike]);
  const close = () => { if (commentBack.current?.()) return; setPanel(null); setActionError(''); requestAnimationFrame(() => focusReaderControl(origin.current)); };
  const open = (p: Panel, control: View | null = menuButton.current) => { save(); origin.current = control; setActionError(''); setPanel(p); };
  useEffect(() => {
    if (!loaded || loaded.offline || discussionOpened.current || !['comments', 'paragraph', 'detached'].includes(discussion || '')) return;
    discussionOpened.current = true;
    const block = passage ? loaded.chapter.blocks.find(b => b.paragraphId === passage || b.id === passage) : undefined;
    setParagraph(block); setPanel(discussion === 'paragraph' && !block ? 'detached' : discussion as Panel);
    origin.current = null;
  }, [loaded, discussion, passage]);
  const back = () => { save(); if (router.canGoBack()) router.back(); else router.replace(`/work/${workId}`); };
  useEffect(() => { const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (Keyboard.isVisible()) { Keyboard.dismiss(); return true; } if (panel) { close(); return true; } back(); return true; }); return () => sub.remove(); });
  const act = async (fn: () => Promise<void>) => { if (running.current) return; running.current = true; setBusy(true); setActionError(''); try { await fn(); } catch (e) { setActionError(message(e)); } finally { running.current = false; setBusy(false); } };
  const changePrefs = (value: ReaderPrefs) => { setPrefs(value); void AsyncStorage.setItem(prefsKey, JSON.stringify(value)).catch(() => setNotice('Tercih cihazda saklanamadı. Tekrar seçebilirsin.')); };
  const go = (id: string) => { save(); close(); router.replace({ pathname: '/read/[workId]/[chapterId]', params: { workId, chapterId: id, mode: 'start', entry: String(Date.now()) } }); };
  const checkVersion = () => void act(async () => {
    if (!loaded || loaded.preview) return;
    const response = await api<{ item: ChapterReaderData }>(`/public/works/${workId}/chapters/${loaded.chapter._id}`);
    if (response.item.contentVersion === loaded.chapter.contentVersion && response.item.title === loaded.chapter.title) { setActionError('Son yayınlanmış sürümü okuyorsun.'); return; }
    Alert.alert('Yeni sürüm yayınlandı', 'Metni şimdi güncellemek ister misin? Okuma konumun mümkün olduğunca korunacak.', [{ text: 'Okumayı sürdür', style: 'cancel' }, { text: 'Yeni sürüme geç', onPress: () => { save(); restored.current = false; changed.current = false; setSurfaceReady(false); setNewVersion(false); setCounts({}); setLoaded({ ...loaded, chapter: response.item, initial: { ...location.current } }); close(); } }]);
  });
  const toggleDownload = () => void act(async () => {
    if (!accountId || !loaded || loaded.preview) return;
    if (downloaded) await deleteDownload(accountId, workId, loaded.chapter._id);
    else {
      await saveDownload(accountId, loaded.work, loaded.chapter);
      void hapticSuccess();
    }
    setDownloaded(!downloaded);
    close();
    setNotice(downloaded ? 'İndirme kaldırıldı.' : 'Bölüm cihazına indirildi.');
  });
  const addBookmark = async (here: ReaderLocation, details?: BookmarkDetails) => {
    if (!accountId || !loaded || loaded.preview || !restored.current) return;
    const block = loaded.chapter.blocks.find(candidate => here.anchor?.paragraphId ? candidate.paragraphId === here.anchor.paragraphId : candidate.id === here.anchor?.id);
    const id = `${Date.now()}:${Math.random()}`;
    const mark = { id, chapterTitle: loaded.chapter.title, workTitle: loaded.work.title, coverImage: loaded.work.coverImage, order: loaded.chapter.order,
      createdAt: Date.now(), color: details?.color ?? defaultBookmarkColor, note: details?.note ?? '',
      location: here, paragraphId: block?.paragraphId, version: loaded.chapter.contentVersion };
    await changeBookmarks(accountId, workId, loaded.chapter._id, items => [...items, mark]);
    setBookmarks(items => [...items, { ...mark, chapterId: loaded.chapter._id, workId }]);
    if (!loaded.offline) void syncBookmarks(accountId).catch(() => {});
    setNotice('Ayraç eklendi.');
    void hapticSuccess();
  };
  const captureBookmark = (edit: boolean) => {
    if (!accountId) { join(); return; }
    customizeBookmark.current = edit;
    surface.current?.captureBookmark();
  };
  const openBookmark = (bookmark: WorkBookmark) => {
    if (!loaded) return;
    close();
    if (bookmark.chapterId === loaded.chapter._id) {
      const target = bookmarkLocation(bookmark, loaded.chapter);
      setJump(target);
      if (bookmark.version !== loaded.chapter.contentVersion && !target.anchor) setNotice('Ayraç pasajı artık bulunamadı. Bölümün başı açıldı.');
    }
    else {
      save();
      router.replace({ pathname: '/read/[workId]/[chapterId]', params: { workId, chapterId: bookmark.chapterId, mode: 'start', bookmarkId: bookmark.id } });
    }
  };
  const saveQuote = (excerpt: QuoteSelection | null) => void act(async () => {
    if (!loaded || loaded.offline) return;
    if (!accountId) { join(); return; }
    if (!excerpt || excerpt.text.length < quotePolicy.min || excerpt.text.length > quotePolicy.max)
      throw new Error(`Alıntı için bölümden ${quotePolicy.min}–${quotePolicy.max} karakter seç.`);
    const { item } = await api<{ item: SearchQuote }>('/quotes', 'POST', { workId, chapterId: loaded.chapter._id,
      contentVersion: loaded.chapter.contentVersion, ...excerpt });
    if (!item?._id) throw new Error('Alıntının sunucu kaydı doğrulanamadı.');
    if (Platform.OS !== 'web' && item.text) void import('./librarySearch').then(search => search.cacheSearchQuotes(accountId, [item], false)).catch(() => {});
    surface.current?.clearSelection();
    setSelection(null);
    setNotice('Alıntı kaydedildi.');
  });
  const toggleLike = async () => {
    if (!likeChapter || likePending.current) return;
    if (!user) { join(); return; }
    const request = generation.current, revision = ++likeRequest.current;
    let retry = false, intended: boolean | undefined;
    likePending.current = true; setLikeBusy(true); setActionError('');
    try {
      const current = like || await api<{ liked: boolean; likeCount: number }>(`/chapters/${likeChapter}/like/check`);
      if (request !== generation.current) return;
      setLike(current);
      intended = !current.liked;
      const result = await api<{ liked: boolean; likeCount: number }>(`/chapters/${likeChapter}/like`, 'POST', { liked: intended });
      if (request === generation.current && revision === likeRequest.current) setLike({ ...result, likeCount: Math.max(0, result.likeCount) });
    } catch (failure) {
      if (request === generation.current) { setActionError(message(failure)); retry = true; }
    } finally {
      likePending.current = false;
      setLikeBusy(false);
      if (request === generation.current && retry) void refreshLike(intended);
    }
  };
  const onMessage = (data: ReaderMessage) => {
    if (data.ready) { restored.current = true; setSurfaceReady(true); }
    if (data.excerpt !== undefined) setSelection(data.excerpt);
    if (data.action === 'bookmark-position') {
      const edit = customizeBookmark.current;
      customizeBookmark.current = false;
      const position = data.position;
      if (position && edit) setBookmarkEditor(position);
      else if (position) void act(() => addBookmark(position));
      return;
    }
    if (data.position && restored.current) {
      location.current = data.position; changed.current = true; positionTime.current = Date.now(); setPercent(data.position.scrollPosition);
      if (Date.now() - lastSave.current >= 5000) save();
      if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(save, 1000);
    }
    if (data.paragraph !== undefined && !loaded?.offline) {
      const block = loaded?.chapter.blocks.find(b => b.text && (data.paragraphId ? b.paragraphId === data.paragraphId : b.index === data.paragraph));
      if (block) { setParagraph(block); open('paragraph', null); }
    }
    if (data.action === 'next' && next) {
      if (restored.current) {
        location.current = { scrollPosition: 100 };
        positionTime.current = Date.now();
        changed.current = true;
      }
      go(next._id);
    }
    if (data.action === 'previous' && previous) go(previous._id);
    if (data.action === 'text-tap' && !panel) setTools(value => !value);
    if (data.action === 'info') { save(); router.push(`/work/${workId}`); }
    if (data.action === 'author' && loaded?.work.author?._id) { save(); router.push(`/profile/${loaded.work.author._id}`); }
    if (data.action === 'comments-visible') chapterComments.show();
    if (data.action === 'comments-more') chapterComments.more();
    if (data.action === 'comments' && !loaded?.offline) open('comments', null);
    if (data.action === 'login' || data.action === 'register') join(data.action === 'register');
    if (data.action === 'quote') saveQuote(data.excerpt === undefined ? selection : data.excerpt);
    if (data.action === 'like') void toggleLike();
  };
  const button = (title: string, onPress: () => void, primary = false, disabled = false) => <ReaderButton palette={c} title={title} onPress={onPress} primary={primary} disabled={disabled || busy}/>;
  const text = { color: c.ink, fontFamily: fonts.body, fontSize: 16, lineHeight: 25 };
  const author = loaded?.work.isAnonymous ? 'Anonim yazar' : loaded?.work.author?.kullaniciAdi || loaded?.work.author?.username || 'Anonim yazar';
  const menuRow = (title: string, icon: React.ComponentProps<typeof Ionicons>['name'], press: () => void, disabled?: boolean) =>
    <ReaderMenuRow title={title} icon={icon} palette={c} onPress={press} disabled={disabled || busy}/>;
  const speechPlaying = speech.playing;
  const briefNotice = notice === 'Ayraç eklendi.' || notice === 'Alıntı kaydedildi.';
  useEffect(() => {
    if (!briefNotice) return;
    const timeout = setTimeout(() => setNotice(current => current === notice ? '' : current), 1800);
    return () => clearTimeout(timeout);
  }, [notice, briefNotice]);
  return <SafeAreaView style={{ flex: 1, backgroundColor: c.paper }} edges={['top', 'bottom', 'left', 'right']}>
    {focused && <StatusBar hidden style={readerDark ? 'light' : 'dark'}/>}
    <View style={{ flex: 1 }}>
      {loading && !loaded && <Text style={[text, { padding: 24 }]}>Bölüm hazırlanıyor…</Text>}
      {!!error && <View style={{ padding: 22, gap: 14 }}>
        <Text style={text}>{error instanceof ApiError && error.status === 404 ? 'Bu bölüm kaldırılmış veya artık erişilemiyor. Eserden başka bir bölüm seçebilirsin.' : message(error)}</Text>
        {button('Tekrar dene', () => void load())}{button('Eserin bölümlerine dön', () => router.replace(`/work/${workId}`))}
        {error instanceof ApiError && error.status === 428 && button('Hassas içerik uyarısını kabul et', () => void act(async () => { await api(`/public/works/${workId}/mature-acknowledgement`, 'POST', {}); await load(); }))}
      </View>}
      {loaded?.offline && <Text style={{ color: c.muted, paddingHorizontal: 16, paddingVertical: 6 }}>Çevrimdışı · İndirilen bölüm</Text>}
      {loaded && prefsReady && <ReaderSurface ref={surface} key={`${loaded.chapter.contentVersion}:${loaded.chapter.title}:${loaded.offline}`}
        data={{ title: loaded.chapter.title, author, media: loaded.chapter.media, authorLink: !!loaded.work.author?._id && !loaded.work.isAnonymous && !loaded.offline,
          number: loaded.preview ? 'MİSAFİR ÖNİZLEMESİ' : `BÖLÜM ${loaded.chapter.order ?? index + 1}`, blocks: loaded.chapter.blocks,
          preview: loaded.preview, offline: loaded.offline, previous: !!previous, next: !!next, focusByDefault: true,
          protectedText: !(accountId && (loaded.work.isOwner || loaded.work.author?._id === accountId)) }}
        prefs={surfacePrefs} palette={c} location={loaded.initial} jump={jump} counts={counts} comments={chapterComments.state}
        bookmarkBlocks={bookmarkBlocks} toolsVisible={tools} activePassage={panel === 'paragraph' ? paragraph : undefined}
        like={like} commentTotal={commentTotal} likeBusy={likeBusy} onMessage={onMessage}/>}
      {tools && <View testID="reader-tools" style={{ position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center',
        paddingHorizontal: 4, minHeight: 52, backgroundColor: c.toolbar, borderBottomWidth: 1, borderColor: c.line }}>
        <ReaderIconButton icon="arrow-back" label="Geri dön" palette={c} onPress={back}/>
        <Text numberOfLines={1} style={{ flex: 1, color: c.ink, fontFamily: fonts.medium, fontSize: 14, paddingHorizontal: 4 }}>{loaded?.work.title || 'Okuma'}</Text>
        <Pressable ref={menuButton} accessibilityRole="button" accessibilityLabel="Okuma menüsü" onPress={() => open('menu', menuButton.current)}
          style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="list-outline" size={23} color={c.ink}/></Pressable>
        <Pressable ref={settingsButton} accessibilityRole="button" accessibilityLabel="Okuma ayarları" onPress={() => open('settings', settingsButton.current)}
          style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: c.ink, fontFamily: fonts.reading, fontSize: 23 }}>Aa</Text></Pressable>
        <ReaderIconButton icon="bookmark-outline" label="Ayraç ekle" hint="Renk ve not için basılı tut" palette={c} color={c.bookmark} disabled={!surfaceReady || busy}
          onPress={() => captureBookmark(false)} onLongPress={() => captureBookmark(true)}/>
      </View>}
      {(tools || speechPlaying || (!!selection && !loaded?.offline)) && <View pointerEvents="box-none"
        style={{ position: 'absolute', bottom: 0, left: tools ? 0 : undefined, right: 0, flexDirection: 'row', justifyContent: 'flex-end' }}>
        <View style={{ flex: tools ? 1 : undefined, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8,
          minHeight: 48, backgroundColor: c.toolbar, borderTopWidth: 1, borderColor: c.line, borderTopLeftRadius: tools ? 0 : 12 }}>
          {selection && !loaded?.offline ? <ReaderMenuRow title="Alıntılarıma ekle" icon="chatbox-ellipses-outline" palette={c} disabled={busy} onPress={() => saveQuote(selection)}/>
            : tools && <Text accessibilityLabel={`Bölüm içindeki konum yüzde ${Math.round(percent)}`} style={{ color: c.muted, flex: 1, fontSize: 12, paddingHorizontal: 8 }}>Bölüm içi %{Math.round(percent)}</Text>}
          {speechPlaying && <><ReaderIconButton icon="pause-outline" label="Dinlemeyi duraklat" palette={c} onPress={speech.pause}/>
            <ReaderIconButton icon="stop-outline" label="Dinlemeyi durdur" palette={c} onPress={speech.stop}/></>}
        </View>
      </View>}
      {briefNotice ? <View pointerEvents="none" style={{ position: 'absolute', top: 59, right: 12, backgroundColor: c.soft, padding: 10, borderRadius: 9 }}>
        <Text accessibilityLiveRegion="polite" style={{ color: c.ink }}>{notice}</Text>
      </View> : !!(notice || progressError || (!panel && actionError)) && <View style={{ position: 'absolute', bottom: 56, left: 16, right: 16, padding: 10, borderRadius: 12, backgroundColor: c.soft, flexDirection: 'row', alignItems: 'center' }}>
        <Text accessibilityLiveRegion="polite" style={{ color: c.ink, flex: 1 }}>{notice || progressError || actionError}</Text>
        <ReaderIconButton icon="close" label="Kapat" palette={c} onPress={() => { setNotice(''); setProgressError(''); setActionError(''); }}/>
      </View>}
    </View>
    {bookmarkEditor && <BookmarkEditor title="Ayraç ekle" palette={c} close={() => setBookmarkEditor(undefined)}
      onSave={details => addBookmark(bookmarkEditor, details)}/>}
    {panel === 'menu' && <ReaderLayer title="Okuma menüsü" palette={c} place="side" close={close}>
      {loaded && <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <BookCover work={loaded.work} width={44}/>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.ink, fontFamily: fonts.display, fontSize: 20 }}>{loaded.work.title}</Text>
            <Text style={{ color: c.muted, marginTop: 4 }}>{author}</Text>
          </View>
        </View>
        {speech.available && menuRow('Sesli okuma', 'headset-outline', () => open('speech'))}
        {accountId && !loaded.preview && <>
          {menuRow('Bu eserdeki ayraçlarım', 'bookmarks-outline', () => open('bookmarks'))}
          {(downloaded || (!loaded.offline && canDownload(loaded.work))) && menuRow(downloaded ? 'İndirmeyi kaldır' : 'Bölümü indir', 'download-outline', toggleDownload)}
          {loaded.offline && menuRow('Çevrimiçi sürümü aç', 'cloud-outline', () => { save(); close(); void load(location.current); })}
        </>}
        {newVersion && !loaded.preview && menuRow('Yeni sürüme geç', 'document-text-outline', checkVersion)}
        <Text accessibilityRole="header" style={{ color: c.ink, fontFamily: fonts.semibold, marginTop: 12, paddingVertical: 8, borderTopWidth: 1, borderColor: c.line }}>Bölümler</Text>
        {!!loaded.work.preface && menuRow('Önsöz', 'book-outline', () => open('preface'))}
        {loaded.chapters.map((ch, i) => <ReaderMenuRow key={ch._id} title={`${ch.order ?? i + 1}. ${ch.title}`}
          icon={ch._id === loaded.chapter._id ? 'checkmark-outline' : undefined} selected={ch._id === loaded.chapter._id} palette={c}
          onPress={() => ch._id === loaded.chapter._id ? close() : go(ch._id)}/>)}
        {!loaded.offline && <View style={{ marginTop: 8, borderTopWidth: 1, borderColor: c.line }}>
          {menuRow('Eser bilgisi', 'information-circle-outline', () => { close(); save(); router.push(`/work/${workId}`); })}
          {detachedCount > 0 && menuRow(`Eski pasaj yorumları (${detachedCount})`, 'chatbubbles-outline', () => open('detached'))}
          {menuRow(library ? 'Kütüphanemden çıkar' : 'Kütüphaneme ekle', 'library-outline', () => !user ? join() : void act(async () => {
            const state = library ?? (await api<{ inLibrary: boolean }>(`/library/check/${workId}`)).inLibrary;
            await api(state ? `/library/${workId}` : '/library', state ? 'DELETE' : 'POST', { workId });
            setLibrary(!state);
          }))}
          {menuRow('Okuma listesine ekle', 'add-outline', () => { if (!user) join(); else { close(); router.push({ pathname: '/lists', params: { workId } }); } })}
          {menuRow('Bölümü şikâyet et', 'flag-outline', () => { if (!user) join(); else { close(); router.push({ pathname: '/report', params: { targetType: 'chapter', targetId: loaded.chapter._id } }); } })}
        </View>}
      </>}
      {!!actionError && <Text accessibilityRole="alert" style={text}>{actionError}</Text>}
    </ReaderLayer>}
    {panel === 'settings' && <ReaderLayer title="Okuma ayarları" palette={c} place="top" close={close}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text numberOfLines={2} style={[text, { flex: 1, fontSize: 14 }]}>Yazı boyutu · {prefs.size}</Text>
        {button('A−', () => changePrefs({ ...prefs, size: prefs.size - 1 }), false, prefs.size <= 14)}
        {button('A+', () => changePrefs({ ...prefs, size: prefs.size + 1 }), false, prefs.size >= 34)}
      </View>
      <Text style={text}>Satır aralığı</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>{[1.5, 1.7, 1.9, 2.1].map(spacing => <ReaderButton key={spacing} title={String(spacing).replace('.', ',')}
        palette={c} selected={prefs.spacing === spacing} onPress={() => changePrefs({ ...prefs, spacing })}/>)}</View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>{[true, false].map(serif => <ReaderButton key={String(serif)} title={serif ? 'Serif' : 'Sans serif'}
        palette={c} selected={prefs.serif === serif} onPress={() => changePrefs({ ...prefs, serif })}/>)}</View>
      <Text style={text}>Okuma teması</Text>
      <View style={{ flexDirection: 'row', gap: 4 }}>{readerThemes.map(theme => <ReaderButton key={theme.id} palette={c} title={theme.title} compact
        selected={prefs.theme === theme.id} onPress={() => changePrefs({ ...prefs, theme: theme.id })}/>)}</View>
      {prefs.theme === 'sepia' && <Text style={{ color: c.muted }}>Kayıtlı okuma teması · Sepya</Text>}
      {menuRow(prefs.markers ? 'Paragraf yorum işaretlerini gizle' : 'Paragraf yorum işaretlerini göster', 'chatbubble-outline', () => changePrefs({ ...prefs, markers: !prefs.markers }))}
      {menuRow('Varsayılana dön', 'refresh-outline', () => changePrefs(defaultReaderPrefs))}
    </ReaderLayer>}
    {panel === 'bookmarks' && accountId && loaded && <ReaderLayer title="Bu eserdeki ayraçlarım" palette={c} place="side" close={close}>
      {!bookmarks.length && <Text style={{ color: c.muted }}>Bu eserde henüz ayracın yok.</Text>}
      {bookmarks.map(mark => {
        const chapter = loaded.chapters.find(item => item._id === mark.chapterId);
        return <View key={`${mark.chapterId}:${mark.id}`} style={{ borderBottomWidth: 1, borderColor: c.line, paddingVertical: 6 }}>
          <Text style={{ color: c.muted, paddingHorizontal: 8 }}>{chapter?.title || 'Bölüm şu anda erişilemiyor'}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}><ReaderMenuRow title={mark.note || mark.title || `Bölüm içi %${Math.round(mark.location.scrollPosition)}`} icon="bookmark" palette={c} disabled={!chapter || busy} onPress={() => openBookmark(mark)}/></View>
            <ReaderIconButton label="Ayracı kaldır" icon="trash-outline" palette={c} disabled={busy} onPress={() => void act(async () => {
              await changeBookmarks(accountId, workId, mark.chapterId, list => list.filter(item => item.id !== mark.id));
              setBookmarks(items => items.filter(item => item.chapterId !== mark.chapterId || item.id !== mark.id));
              if (!loaded.offline) void syncBookmarks(accountId).catch(() => {});
            })}/>
          </View>
        </View>;
      })}
      {!!actionError && <Text accessibilityRole="alert" style={text}>{actionError}</Text>}
    </ReaderLayer>}
    {panel && panel !== 'menu' && panel !== 'settings' && panel !== 'bookmarks' && <ReaderSheet
      title={{ comments: 'Bölüm yorumları', paragraph: 'Paragraf yorumları', detached: 'Önceki sürümdeki paragraf yorumları', preface: 'Önsöz', speech: 'Sesli okuma' }[panel]}
      palette={c} close={close} reducedMotion={reducedMotion} compact={panel === 'paragraph'} virtualized={['comments', 'paragraph', 'detached'].includes(panel)}>
      {panel === 'speech' && <>
        {speechPlaying ? <View style={{ flexDirection: 'row', gap: 8 }}>{button('Duraklat', speech.pause, true)}{button('Durdur', speech.stop)}</View>
          : button(speech.position ? 'Dinlemeye devam et' : 'Buradan dinle', () => { void speech.play(location.current.anchor?.id); }, true)}
        {!!speech.position && !speechPlaying && <>{button('Okuduğum yerden dinle', () => { void speech.play(location.current.anchor?.id, false); })}{button('Durdur', speech.stop)}</>}
        <Text style={text}>Hız</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {speechRates.map(rate => <ReaderButton key={rate} title={`${String(rate).replace('.', ',')}×`} palette={c}
            selected={speech.rate === rate} disabled={speechPlaying} onPress={() => speech.changeRate(rate)}/>)}
        </View>
        {!!speech.error && <Text accessibilityRole="alert" style={text}>{speech.error}</Text>}
      </>}
      {panel === 'preface' && <Text selectable style={text}>{loaded?.work.preface}</Text>}
      {['comments', 'paragraph', 'detached'].includes(panel) && loaded && <ReaderComments key={`${panel}:${paragraph?.paragraphId ?? paragraph?.id ?? ''}`}
        workId={workId} chapterId={loaded.chapter._id} userId={user?._id} palette={c} block={panel === 'paragraph' ? paragraph : undefined} focusId={inlineComment}
        detached={panel === 'detached'} version={loaded.chapter.contentVersion} workTitle={loaded.work.title} chapterTitle={loaded.chapter.title}
        onChanged={() => { refreshComments(); if (panel === 'comments') chapterComments.refresh(); }} onTotal={acceptTotal}
        onLogin={() => join()} backHandler={commentBack} onProfile={id => { save(); setPanel(null); router.push(`/profile/${id}`); }}/>}
      {!!actionError && <Text accessibilityRole="alert" style={text}>{actionError}</Text>}
    </ReaderSheet>}
  </SafeAreaView>;
}
function ReaderMenuRow({ title, icon, selected, palette: c, onPress, disabled }: {
  title: string; icon?: React.ComponentProps<typeof Ionicons>['name']; selected?: boolean; disabled?: boolean; palette: ReaderPalette; onPress: () => void;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={selected ? `${title} · Okuyorsun` : title} accessibilityState={{ selected, disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => ({ minHeight: 48, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, alignItems: 'center',
      flexDirection: 'row', gap: 8, opacity: disabled ? .55 : 1, backgroundColor: pressed || selected ? c.soft : 'transparent' })}>
    {icon && <Ionicons name={icon} size={19} color={selected ? c.accent : c.marker}/>}
    <Text style={{ color: c.ink, flexShrink: 1, fontFamily: selected ? fonts.semibold : fonts.body, fontSize: 15 }}>{title}</Text>
  </Pressable>;
}
export default function Reader() {
  const { workId, chapterId, mode, entry, discussion, passage, matchVersion, bookmarkId, inlineComment } = useLocalSearchParams<{
    workId: string; chapterId: string; mode?: string; entry?: string; discussion?: string; passage?: string; matchVersion?: string; bookmarkId?: string; inlineComment?: string;
  }>();
  const { user } = useSession();
  return <ReaderContent key={`${user?._id || 'guest'}:${workId}:${chapterId}:${mode}:${entry}:${bookmarkId}:${inlineComment}`}
    workId={workId} chapterId={chapterId} mode={mode} discussion={discussion} passage={passage} matchVersion={matchVersion} bookmarkId={bookmarkId} inlineComment={inlineComment}/>;
}
