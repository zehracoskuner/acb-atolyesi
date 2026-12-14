import { MemberGate } from '../../src/components/MemberGate';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Keyboard, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import RenderHTML from 'react-native-render-html';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused, usePreventRemove } from '@react-navigation/native';
import { api } from '../../src/api';
import { createAutosave } from '../../src/autosave';
import { ChapterPanel } from '../../src/components/ChapterPanel';
import { KeyboardViewport } from '../../src/components/KeyboardViewport';
import { useSession } from '../../src/session';
import { openDraft, useSync } from '../../src/sync';
import { DraftEngine, words, type Draft } from '../../src/draftEngine';
import type { EditorFormatting } from '../../src/editorDocument';
import { RichEditor, type EditorHandle, type FindResult } from '../../src/components/RichEditor';
import { Button, ErrorBox, Field, IconButton, Loading, Page, TextAction, Title, useUI, ThemedModal } from '../../src/ui';
import type { Chapter } from '../../src/types';
import { listChapterBackups, listDrafts } from '../../src/storage';
import { defaultReaderPrefs, parseReaderPrefs, readerPrefsKey, resolveReaderPalette, type ReaderPrefs } from '../../src/readerModel';
import { proseGutter, proseSize, proseSpacing, proseWidth } from '../../src/proseStyle';

const stateLabel = (status?: string) => ({ draft: 'Taslak', published: 'Yayında', pending_review: 'İncelemede', rejected: 'Reddedildi' })[status || 'draft'] || 'Taslak';
function WriterRoute({ id, workId }: { id: string; workId: string }) {
  const { colors, styles } = useUI(); const { user } = useSession(); const { tick, online } = useSync(); const navigation = useNavigation();
  const focused = useIsFocused();
  const [engine, setEngine] = useState<DraftEngine | null>(null); const [error, setError] = useState<unknown>(null);
  const [sheet, setSheet] = useState<'menu' | 'chapters' | 'preview' | 'recovery' | null>(null); const [chapters, setChapters] = useState<Chapter[]>([]);
  const [backups, setBackups] = useState<Draft[] | null>(null);
  const [backupError, setBackupError] = useState<unknown>(null);
  const [keyboard, setKeyboard] = useState(false); const [formats, setFormats] = useState(false); const [unsupported, setUnsupported] = useState(false);
  const [formatting, setFormatting] = useState<EditorFormatting>();
  const [previewPrefs, setPreviewPrefs] = useState<ReaderPrefs>(defaultReaderPrefs);
  const resumeTyping = useRef(false);
  const [busy, setBusy] = useState(false); const lock = useRef(false); const mounted = useRef(true); const confirming = useRef(false);
  const [canLeave, setCanLeave] = useState(false); const exitAction = useRef<Parameters<typeof navigation.dispatch>[0] | null>(null);
  const editor = useRef<EditorHandle>(null); const { width } = useWindowDimensions();
  const { top: windowTop } = useSafeAreaInsets();
  const [findOpen, setFindOpen] = useState(false), [findQuery, setFindQuery] = useState(''), [replacement, setReplacement] = useState('');
  const [findResult, setFindResult] = useState<FindResult>();
  const [editorEpoch, setEditorEpoch] = useState(0);
  const onlineRef = useRef(online); onlineRef.current = online;
  const wordCount = useMemo(() => words(engine?.draft.content || ''), [engine?.draft.content]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const fail = (e: unknown) => { if (mounted.current) setError(e); };
  const save = async (target: DraftEngine) => {
    try {
      await target.persist().catch(() => target.retryPersist());
      if (onlineRef.current) await target.sync();
      if (mounted.current) setError(null);
    } catch (e) { fail(e); }
  };
  const saveCurrent = useRef(() => {});
  saveCurrent.current = () => { if (engine && onlineRef.current) void save(engine); };
  const [autosave] = useState(() => createAutosave(() => saveCurrent.current()));
  usePreventRemove(!!engine && !canLeave, ({ data }) => {
    if (!engine || lock.current) return;
    Keyboard.dismiss();
    void Promise.resolve(editor.current?.flush()).then(() => engine.persist().catch(() => engine.retryPersist())).then(() => {
      exitAction.current = data.action; setCanLeave(true);
    }).catch(fail);
  });
  useEffect(() => { if (canLeave && exitAction.current) navigation.dispatch(exitAction.current); }, [canLeave, navigation]);
  useEffect(() => {
    if (!user) return; let active = true;
    void openDraft(user._id, id, workId).then(e => { if (active) setEngine(e); }).catch(fail);
    return () => { active = false; };
  // Account/chapter identity owns the editor, never a synchronization tick.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?._id, id, workId]);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheet === 'preview') { setSheet(null); return true; }
      if (Keyboard.isVisible()) { Keyboard.dismiss(); return true; }
      if (findOpen) { editor.current?.find(''); setFindOpen(false); return true; }
      if (formats) { setFormats(false); return true; }
      return false;
    });
    return () => back.remove();
  }, [sheet, findOpen, formats]);
  useEffect(() => {
    if (!engine) return;
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') void (async () => {
        try { await editor.current?.flush(); } catch { /* Persist edits already received if the WebView is suspended. */ }
        await save(engine);
      })();
    });
    return () => { sub.remove(); autosave.cancel(); void engine.persist().then(() => { if (onlineRef.current) return engine.sync(); }).catch(() => {}); };
  // Every edit reaches the disk before the network, including offline.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);
  const edit = (title: string, content: string, organic: boolean) => {
    if (!engine || (title === engine.draft.title && content === engine.draft.content)) return;
    setError(null); void engine.edit(title, content, organic).catch(fail);
    if (onlineRef.current) autosave.schedule();
  };
  const run = async (task: () => Promise<void>) => { if (lock.current) return; lock.current = true; setBusy(true); setError(null); try { await task(); } catch (e) { fail(e); } finally { lock.current = false; if (mounted.current) setBusy(false); } };
  const showPreview = () => void run(async () => {
    resumeTyping.current = keyboard || Keyboard.isVisible();
    const [storedPrefs] = await Promise.all([
      AsyncStorage.getItem(readerPrefsKey(user?._id)).catch(() => null),
      editor.current?.flush(),
    ]);
    setPreviewPrefs(parseReaderPrefs(storedPrefs));
    setFormats(false);
    setSheet('preview');
  });
  const select = async (chapterId: string) => {
    if (!engine || chapterId === id) { setSheet(null); return; }
    await engine.persist().catch(() => engine.retryPersist()); setSheet(null);
    lock.current = false;
    router.replace({ pathname: '/write/[id]', params: { id: chapterId, workId } });
  };
  const showChapters = () => {
    setSheet('chapters');
    void (async () => {
      if (user) {
        const local = (await listDrafts(user._id)).filter(d => d.workId === workId);
        setChapters(local.map(d => ({ _id: d.chapterId, title: d.title, content: d.content, revision: d.baseRevision, status: d.status, reviewStatus: d.reviewStatus, order: d.order })));
      }
      if (online) setChapters((await api<{ items: Chapter[] }>(`/chapters?workId=${encodeURIComponent(workId)}`)).items);
    })().catch(fail);
  };
  const showRecovery = async () => {
    if (!user) return;
    setBackupError(null);
    setBackups(null);
    setSheet('recovery');
    try { setBackups(await listChapterBackups(user._id, workId, id)); }
    catch (error) { setBackupError(error); }
  };
  const publish = async (unpublish = false) => {
    if (!engine || lock.current || confirming.current) return;
    confirming.current = true;
    try { await editor.current?.flush(); } catch (e) { confirming.current = false; fail(e); return; }
    const confirmed = { title: engine.draft.title, content: engine.draft.content };
    Alert.alert(`“${confirmed.title}”`, unpublish ? 'Bölüm okurlardan kaldırılıp taslağa alınacak. Devam etmek istiyor musun?' : engine.draft.status === 'published' ? 'Değişiklikler okurlara yansıyacak. Yayınlamak istiyor musun?' : 'Bu bölümü yayınlamak istiyor musun?', [
      { text: 'Vazgeç', style: 'cancel', onPress: () => { confirming.current = false; } }, { text: unpublish ? 'Yayından kaldır' : 'Yayınla', style: unpublish ? 'destructive' : 'default', onPress: () => { confirming.current = false; void run(async () => {
        setSheet(null); if (!online) throw new Error('Yayınlamak için internet bağlantısı gerekli.');
        await engine.persist().catch(() => engine.retryPersist());
        await engine.publish(confirmed, async d => (await api<{ item: Chapter }>(`/chapters/${d.chapterId}/status?editor=1`, 'PATCH', { status: unpublish ? 'draft' : 'published', workId: d.workId, expectedRevision: d.baseRevision })).item);
      }); } },
    ]);
  };
  void tick;
  if (!engine) return <Page safeTop><Loading/><ErrorBox error={error} retry={() => { if (user) void openDraft(user._id, id, workId).then(setEngine).catch(fail); }}/></Page>;
  const d = engine.draft;
  const status = engine.localState === 'failed' ? 'Cihaz kaydı başarısız' : engine.localState === 'pending' ? 'Kaydediliyor…'
    : engine.syncing ? 'Senkronize ediliyor…' : d.conflict ? 'Sürüm çakışması'
    : d.dirty ? (!online || error ? 'Senkronizasyon bekleniyor' : 'Cihazda kayıtlı') : 'Kaydedildi';
  const statusColor = engine.localState === 'failed' ? colors.error : d.conflict ? colors.warning
    : engine.localState === 'pending' || engine.syncing || d.dirty ? colors.info : colors.success;
  const inlinePreview = sheet === 'preview' && !unsupported && !d.conflict;
  const { colors: previewPalette, dark: previewDark } = resolveReaderPalette(previewPrefs.theme);
  const unpublished = d.status === 'published' && (d.hasUnpublishedChanges || d.dirty);
  const command = (name: string, value = '') => editor.current?.command(name, value);
  const find = (operation?: Parameters<EditorHandle['find']>[1]) => editor.current?.find(findQuery, operation, replacement);
  const previewInHeader = width < 344 && keyboard && !unsupported;
  const tool = (label: string, icon: React.ComponentProps<typeof Feather>['name'], onPress: () => void, selected?: boolean) =>
    <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress}
      style={({ pressed }) => ({ minWidth: 48, minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
        backgroundColor: pressed ? colors.pressedSurface : selected ? colors.selectedSurface : 'transparent' })}>
      <Feather name={icon} size={18} color={selected ? colors.accent : colors.iconPrimary}/>
    </Pressable>;
  return <SafeAreaView style={[styles.page, inlinePreview && { backgroundColor: previewPalette.paper }]}><KeyboardViewport androidWindowTop={windowTop}>
    {focused && inlinePreview && <StatusBar style={previewDark ? 'light' : 'dark'}/>}
    {inlinePreview ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: proseGutter, borderBottomWidth: 1, borderColor: previewPalette.line }}>
      <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}><Feather name="arrow-left" size={18} color={previewPalette.accent}/><Text style={[styles.text, { color: previewPalette.accent }]}>Yazmaya dön</Text></Pressable>
      <Text style={[styles.muted, { color: previewPalette.muted }]}>Taslak önizleme</Text>
    </View> : <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: keyboard ? proseGutter : 6, minHeight: keyboard ? 42 : 52,
      gap: 8, borderBottomWidth: 1, borderColor: colors.divider, backgroundColor: colors.navigationSurface }}>
      {!keyboard && <IconButton icon="arrow-back" label="Geri" onPress={() => router.back()}/>}
      {keyboard ? <Text numberOfLines={1} style={[styles.muted, { flex: 1 }]}>{d.order != null ? `${d.order}. Bölüm` : d.title || 'Bölüm'}</Text> : <Pressable accessibilityRole="button" accessibilityLabel={`Bölüm seç: ${d.title}`} onPress={showChapters} style={{ flex: 1, minHeight: 48, justifyContent: 'center' }}><Text numberOfLines={1} style={styles.text}>{d.title || 'Bölüm'} ▾</Text></Pressable>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '54%' }}>
        {engine.localState === 'saved' && <Feather name="check" size={14} color={statusColor}/>}
        <Text accessibilityLiveRegion="polite" style={[styles.metadata, { color: statusColor, flexShrink: 1 }]}>{status}</Text>
      </View>
      {previewInHeader && tool('Okur gibi gör', 'eye', showPreview)}
      {!keyboard && <IconButton icon="ellipsis-horizontal" label="Bölüm menüsü" onPress={() => setSheet('menu')}/>}
    </View>}
    {!inlinePreview && !keyboard && (unpublished || d.reviewStatus || d.status === 'pending_review' || d.status === 'rejected') && <View style={{ paddingHorizontal: 18, paddingVertical: 4 }}>
      {unpublished && <Pressable accessibilityRole="button" disabled={busy} onPress={() => publish()} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={[styles.muted, { fontSize: 12 }]}>Yayınlanmamış değişiklikler var · <Text style={{ color: colors.accent }}>Değişiklikleri yayınla</Text></Text></Pressable>}
      {(d.reviewStatus || d.status === 'pending_review' || d.status === 'rejected') && <Text style={styles.muted}>{stateLabel(d.reviewStatus || d.status)}{d.status === 'published' ? ' · Mevcut yayın okurlara açık' : ''}{d.reviewNote ? ` · ${d.reviewNote}` : ''}</Text>}
    </View>}
    {!!error && !inlinePreview && <ErrorBox error={error} retry={() => { void save(engine); }}/>}
    {d.conflict ? <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}><Title description="Yerel taslak ve sunucu farklı. Seçimden önce iki sürümün yedeği cihazda saklanır.">Yazını kurtar</Title>
      <Text style={styles.heading}>Cihaz: {d.title}</Text><RenderHTML contentWidth={width - 40} source={{ html: d.content }} defaultTextProps={{ selectable: true }} baseStyle={{ color: colors.ink }}/>
      <Text style={styles.heading}>Sunucu: {d.conflict.title}</Text><RenderHTML contentWidth={width - 40} source={{ html: d.conflict.content }} defaultTextProps={{ selectable: true }} baseStyle={{ color: colors.ink }}/>
      <Button busy={busy} title="Cihazdaki yazıyla devam et" onPress={() => { void run(async () => { await engine.resolve('local'); setEditorEpoch(n => n + 1); await save(engine); }); }}/>
      <Button busy={busy} secondary title="Sunucudaki yazıyla devam et" onPress={() => { void run(async () => { await engine.resolve('remote'); setEditorEpoch(n => n + 1); }); }}/>
    </ScrollView> : <>
      {unsupported && <Text style={[styles.muted, { padding: 12 }]}>Bu metinde mobil editörün desteklemediği içerik var. Kaybı önlemek için metin salt okunur açıldı. Önizleyebilir veya web editöründe düzenleyebilirsin.</Text>}
      {findOpen && !inlinePreview && !unsupported && <View testID="chapter-find-panel" style={{ padding: 10, gap: 4, borderBottomWidth: 1, borderColor: colors.line }}>
        <View style={[styles.row, { justifyContent: 'space-between' }]}><Text style={styles.text}>Bul ve değiştir</Text>
          <TextAction title="Kapat" onPress={() => { editor.current?.find(''); setFindOpen(false); Keyboard.dismiss(); }}/></View>
        <View style={[styles.row, { alignItems: 'stretch' }]}>
          <View style={{ flex: 1, minWidth: 108 }}><Field label="Bul" value={findQuery} autoCapitalize="none" maxLength={150} onChangeText={query => { setFindQuery(query); editor.current?.find(query); }}/></View>
          <View style={{ flex: 1, minWidth: 108 }}><Field label="Yerine yaz" value={replacement} autoCapitalize="none" maxLength={150} onChangeText={setReplacement}/></View>
        </View>
        {!!findQuery && <Text accessibilityLiveRegion="polite" style={styles.muted}>{findResult?.blocked ? 'Klavye girişini tamamlayıp tekrar dene.' : [findResult?.replaced ? `${findResult.replaced} değişiklik` : '', findResult?.count ? `${findResult.index} / ${findResult.count}` : 'Eşleşme yok'].filter(Boolean).join(' · ')}</Text>}
        <View style={[styles.row, { columnGap: 12 }]}>
          <TextAction title="Önceki" disabled={!findResult?.count} onPress={() => find('previous')}/>
          <TextAction title="Sonraki" disabled={!findResult?.count} onPress={() => find('next')}/>
          <TextAction title="Değiştir" disabled={!findResult?.count} onPress={() => find('replace')}/>
          <TextAction title="Tümünü değiştir" disabled={!findResult?.count} onPress={() => find('replaceAll')}/>
        </View>
      </View>}
      <RichEditor key={`${id}:${editorEpoch}`} ref={editor} initial={d.content} title={d.title} position={d.position} preview={inlinePreview ? previewPrefs : undefined} resumeTyping={resumeTyping.current} onFindResult={setFindResult} onFormatting={setFormatting} onPosition={position => { void engine.rememberPosition(position).catch(fail); }} onUnsupported={() => setUnsupported(true)} onPasteBlocked={() => Alert.alert('Yapıştırma durduruldu', 'Panodaki bazı biçimler desteklenmiyor. İçeriği kaybetmemek için web editörünü kullan veya düz metin olarak yapıştır.')} onChange={(html, organic, title) => edit(title ?? engine.draft.title, html, organic)} onBlur={() => { void save(engine); }}/>
      {!inlinePreview && <>
        {!keyboard && <Text style={[styles.muted, { fontSize: 13, paddingHorizontal: proseGutter, paddingVertical: 6 }]}>{wordCount.toLocaleString('tr-TR')} kelime · {stateLabel(d.status)}</Text>}
        {formats && !unsupported && <ScrollView horizontal keyboardShouldPersistTaps="always" accessibilityLabel="Ek biçimlendirme araçları"
          style={{ flexGrow: 0, maxHeight: 52, borderTopWidth: 1, borderColor: colors.line }}
          contentContainerStyle={{ paddingHorizontal: 6, alignItems: 'center', gap: 4 }}>
          <TextAction title={formatting?.heading ? 'Normal paragraf' : 'Başlık'} onPress={() => command('toggleHeading')}/>
          {tool('Madde listesi', 'list', () => command('insertUnorderedList'), formatting?.insertUnorderedList)}
          {tool('Numaralı liste', 'hash', () => command('insertOrderedList'), formatting?.insertOrderedList)}
          {tool('Alıntı biçimi', 'message-square', () => command('toggleQuote'), formatting?.quote)}
          {tool('Sola hizala', 'align-left', () => command('justifyLeft'), formatting?.alignment === 'justifyLeft')}
          {tool('Ortala', 'align-center', () => command('justifyCenter'), formatting?.alignment === 'justifyCenter')}
          {tool('Sağa hizala', 'align-right', () => command('justifyRight'), formatting?.alignment === 'justifyRight')}
          {tool('İki yana hizala', 'align-justify', () => command('justifyFull'), formatting?.alignment === 'justifyFull')}
          <TextAction title="Yazı biçimini temizle" onPress={() => command('removeFormat')}/>
        </ScrollView>}
        <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, minHeight: 49, borderTopWidth: 1, borderColor: colors.divider, backgroundColor: colors.navigationSurface }}
          contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}>
          {!unsupported && <>
            {tool('Geri al', 'corner-up-left', () => command('undo'))}
            {tool('Yinele', 'corner-up-right', () => command('redo'))}
            {tool('Kalın', 'bold', () => command('bold'), formatting?.bold ?? false)}
            {tool('İtalik', 'italic', () => command('italic'), formatting?.italic ?? false)}
            {tool('Altı çizili', 'underline', () => command('underline'), formatting?.underline ?? false)}
            <IconButton icon="options-outline" label="Diğer biçimler" active={formats} expanded={formats} onPress={() => setFormats(v => !v)}/>
          </>}
          {!previewInHeader && <Pressable accessibilityRole="button" accessibilityLabel="Okur gibi gör" disabled={busy} onPress={showPreview}
            style={{ minHeight: 48, minWidth: 48, flexShrink: 1, flexDirection: 'row', gap: 4, alignItems: 'center', justifyContent: 'center' }}>
            <Feather name="eye" size={18} color={colors.accent}/>
            {width >= 390 && <Text numberOfLines={2} style={[styles.muted, { color: colors.accent, fontSize: 12, lineHeight: 14, maxWidth: 62 }]}>Okur gibi gör</Text>}
          </Pressable>}
        </ScrollView>
      </>}
    </>}
    {sheet === 'chapters' && <ChapterPanel studio activeId={id} chapters={chapters.map(ch => ch._id === id ? { ...ch, title: d.title } : ch)} error={error}
      close={() => setSheet(null)} open={chapterId => { void run(() => select(chapterId)); }} footer={<View style={{ gap: 8, paddingTop: 16 }}>
        <Button title="Yeni bölüm" icon="add-outline" busy={busy} disabled={!online} onPress={() => { void run(async () => {
          await engine.persist();
          const { item } = await api<{ item: Chapter }>('/chapters', 'POST', { workId });
          await select(item._id);
        }); }}/>
        {!!online && <TextAction title="Bölümleri yönet" icon="options-outline" onPress={() => { setSheet(null); router.push({ pathname: '/studio/[id]', params: { id: workId, chapters: '1' } }); }}/>}
      </View>}/>}
    <ThemedModal visible={sheet !== null && sheet !== 'chapters' && !inlinePreview} animationType="slide" onRequestClose={() => setSheet(null)}><SafeAreaView style={[styles.page, { backgroundColor: colors.modalSurface }]}><View style={[styles.row, { justifyContent: 'space-between', paddingHorizontal: 16 }]}><Text numberOfLines={1} style={[styles.heading, { flex: 1 }]}>{sheet === 'preview' ? 'Taslak önizleme' : sheet === 'recovery' ? 'Kurtarma yedekleri' : d.title}</Text><IconButton icon="close-outline" label="Kapat" onPress={() => setSheet(null)}/></View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 14, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
        {sheet === 'preview' && !inlinePreview && <><Text style={styles.title}>{d.title}</Text><RenderHTML contentWidth={Math.min(width - 40, proseWidth)} source={{ html: d.content }} baseStyle={{ fontSize: proseSize, lineHeight: proseSize * proseSpacing, color: colors.ink }}/></>}
        {sheet === 'menu' && !unsupported && !d.conflict && <Button secondary title="Bul ve değiştir" icon="search-outline" onPress={() => { setSheet(null); setFindOpen(true); editor.current?.find(findQuery); }}/>}
        {sheet === 'menu' && <TextAction title="Kurtarma yedekleri" onPress={() => { void showRecovery(); }}/>}
        {sheet === 'recovery' && <>
          <ErrorBox error={backupError} retry={showRecovery}/>
          {!backupError && !backups && <Loading/>}
          {backups?.length === 0 && <Text style={styles.muted}>Bu bölüm için kayıtlı yedek yok.</Text>}
          {backups?.map((backup, index) => <View key={index} style={styles.card}>
            <Text style={styles.heading}>{backup.backupReason === 'exercise' ? 'Egzersiz aktarımından önce' : 'Cihazdaki sürüm'} · {backup.title}</Text>
            <RenderHTML contentWidth={width - 72} source={{ html: backup.content }} defaultTextProps={{ selectable: true }} baseStyle={{ color: colors.ink }}/>
            {backup.conflict && <><Text style={styles.heading}>Sunucudaki sürüm · {backup.conflict.title}</Text>
              <RenderHTML contentWidth={width - 72} source={{ html: backup.conflict.content }} defaultTextProps={{ selectable: true }} baseStyle={{ color: colors.ink }}/></>}
          </View>)}
        </>}
        {sheet === 'menu' && <><TextAction title="Şimdi kaydet" icon="checkmark-outline" disabled={busy || engine.syncing} onPress={() => { void run(async () => { await editor.current?.flush(); await save(engine); }); }}/><TextAction title="Okur gibi gör" icon="eye-outline" disabled={busy} onPress={showPreview}/><Button title={d.status === 'published' ? 'Değişiklikleri yayınla' : 'Yayınla'} disabled={d.status === 'published' && !unpublished} busy={busy} onPress={() => publish()}/>{(d.status === 'published' || d.status === 'pending_review') && <TextAction title="Yayından kaldır / taslağa al" disabled={busy} onPress={() => publish(true)}/>}</>}
        <ErrorBox error={error}/>
      </ScrollView></SafeAreaView></ThemedModal>
  </KeyboardViewport></SafeAreaView>;
}
export default function Writer() { const { id, workId } = useLocalSearchParams<{ id: string; workId: string }>(); return <MemberGate title="Bölüm düzenle"><WriterRoute key={`${workId}:${id}`} id={id} workId={workId}/></MemberGate>; }
