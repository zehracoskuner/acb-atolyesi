import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, message } from '../api';
import { useCommentDraft } from '../commentDraft';
import type { Comment } from '../types';
import type { ReaderBlock, ReaderPalette } from '../readerModel';
import { focusReaderControl, ReaderButton, ReaderField, ReaderIconButton } from './ReaderControls';
import { SocialButton } from './SocialButton';
import { CommentAuthor } from './CommentAuthor';
import { recordDiscussion } from '../recentDiscussions';

type Inline = Comment & { paragraphText?: string; attached?: boolean; previousPassage?: boolean };
type Listing = { items: Inline[]; total: number; page: number; pages: number };
type Props = {
  chapterId?: string; workId: string; userId?: string; block?: ReaderBlock; detached?: boolean; focusId?: string;
  version: string; palette: ReaderPalette; workTitle: string; chapterTitle: string;
  onChanged: () => void; onTotal: (total: number) => void; onLogin: () => void;
  onProfile: (id: string) => void; backHandler: React.MutableRefObject<(() => boolean) | null>;
};
const unique = (items: Inline[]) => [...new Map(items.map(item => [item._id, item])).values()];

export function ReaderComments({ chapterId, workId, userId, block, detached, focusId, version, palette: c, workTitle, chapterTitle, onChanged, onTotal, onLogin, onProfile, backHandler }: Props) {
  const inline = !!block || !!detached, limit = inline ? 1000 : 2000;
  const workDiscussion = !chapterId;
  const [items, setItems] = useState<Inline[]>([]), [total, setTotal] = useState<number>(), [page, setPage] = useState(0), [pages, setPages] = useState(1);
  const [focused, setFocused] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({}), [menu, setMenu] = useState<Inline>(), [confirm, setConfirm] = useState<Inline>(), [report, setReport] = useState<Inline>();
  const [expandedPassages, setExpandedPassages] = useState<Record<string, boolean>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({}), [reason, setReason] = useState(''), [description, setDescription] = useState('');
  const [error, setError] = useState(''), [authError, setAuthError] = useState(false), [loadError, setLoadError] = useState(''), [notice, setNotice] = useState(''), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const running = useRef(false), fetching = useRef(false), generation = useRef(0), alive = useRef(true);
  const dialogHeading = useRef<Text>(null);
  const notified = useRef(false);
  const draftKey = `reader.comment.draft.v1:${userId || 'guest'}:${workId}:${chapterId}:${inline ? detached ? 'old' : `${block!.id}:${block!.index}:${version}` : 'chapter'}`;
  const { draft: drafts, update: setDrafts, prepareRequest, ready: draftReady, error: draftError } = useCommentDraft(draftKey, !!userId);
  const reply = drafts.reply;
  const setReply = (value: typeof reply) => setDrafts(current => ({ ...current, reply: value }));
  const endpoint = inline ? `/inline-comments?chapterId=${chapterId}&paragraphIndex=${detached ? -1 : block!.index}&contentVersion=${version}`
    : workDiscussion ? `/comments/work/${workId}?limit=10` : `/comments/chapter/${chapterId}?limit=20`;
  const edit = drafts.edit, text = edit ? edit.text : reply ? drafts.replies[reply.id] || '' : drafts.root;
  const setText = (value: string) => setDrafts(d => d.edit ? { ...d, edit: { ...d.edit, text: value } } : reply ? { ...d, replies: { ...d.replies, [reply.id]: value } } : { ...d, root: value });

  const load = useCallback(async (target = 1, append = false) => {
    if (fetching.current || running.current) return;
    fetching.current = true; const request = ++generation.current; setLoading(true); setLoadError('');
    try {
      const focus = inline && focusId && target === 1 && !notified.current ? `&focus=${encodeURIComponent(focusId)}` : '';
      const result = await api<Listing>(`${endpoint}&page=${target}${focus}`);
      if (!alive.current || request !== generation.current) return;
      setItems(previous => unique(append ? [...previous, ...result.items] : result.items));
      setPage(result.page || target); setPages(result.pages || 0); setTotal(result.total);
      if (userId && chapterId && !detached && target === 1) recordDiscussion(userId, 'chapter', chapterId);
      if (focusId) {
        const root = result.items.find(item => item.replies?.some(reply => reply._id === focusId));
        if (root) setExpanded(value => ({ ...value, [root._id]: true }));
        if (focus) notified.current = true;
      }
      if (!inline) onTotal(result.total);
    } catch (e) { if (alive.current && request === generation.current) setLoadError(message(e)); }
    finally { fetching.current = false; if (alive.current && request === generation.current) setLoading(false); }
  }, [endpoint, inline, onTotal, userId, detached, chapterId, focusId]);
  useEffect(() => { const requests = generation; alive.current = true; void load(); return () => { alive.current = false; requests.current++; }; }, [load]);

  useEffect(() => {
    if (!menu && !confirm && !report) return;
    focusReaderControl(dialogHeading.current);
  }, [menu, confirm, report]);
  backHandler.current = () => {
    if (Keyboard.isVisible()) { Keyboard.dismiss(); return true; }
    if (running.current) { setNotice('İşlem tamamlanıyor…'); return true; }
    if (confirm) { setConfirm(undefined); return true; }
    if (report) { setReport(undefined); return true; }
    if (menu) { setMenu(undefined); return true; }
    // Edits and unsent text persist; closing never implicitly cancels them.
    return false;
  };
  useEffect(() => () => { backHandler.current = null; }, [backHandler]);

  const act = async (fn: () => Promise<void>, refresh = false) => {
    if (!userId) { onLogin(); return; }
    if (running.current || fetching.current) return;
    running.current = true; setBusy(true); setError(''); setAuthError(false); setNotice('');
    try { await fn(); if (alive.current && refresh) { running.current = false; await load(); onChanged(); } }
    catch (e) { if (alive.current) { setError(message(e)); if (e instanceof ApiError && e.status === 401) { setAuthError(true); setNotice('Oturumun sona erdi. Yeniden giriş yapabilirsin.'); } } }
    finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const button = (title: string, onPress: () => void, disabled = false) => <ReaderButton title={title} palette={c} onPress={onPress} disabled={busy || loading || disabled}/>;
  const closeComposer = () => { setFocused(false); Keyboard.dismiss(); };
  const cancel = () => {
    if (edit) { setDrafts(d => ({ ...d, edit: undefined })); closeComposer(); return; }
    if (reply) {
      if (text) Alert.alert('Yanıt taslağı silinsin mi?', 'Gönderilmemiş yanıtın temizlenecek.', [{ text: 'Yazmaya devam et', style: 'cancel' }, { text: 'Taslağı sil', style: 'destructive', onPress: () => { setDrafts(d => ({ ...d, reply: undefined, replies: { ...d.replies, [reply.id]: '' } })); closeComposer(); } }]);
      else { setReply(undefined); closeComposer(); }
      return;
    }
    if (text) Alert.alert('Yorum taslağı silinsin mi?', 'Gönderilmemiş metnin temizlenecek.', [{ text: 'Yazmaya devam et', style: 'cancel' }, { text: 'Taslağı sil', style: 'destructive', onPress: () => { setText(''); closeComposer(); } }]);
    else closeComposer();
  };
  const send = () => void act(async () => {
    const path = edit ? `/${inline ? 'inline-comments' : 'comments'}/${edit.id}` : inline ? '/inline-comments'
      : workDiscussion ? `/comments/work/${workId}` : `/comments/chapter/${chapterId}`;
    const requestId = edit ? undefined : await prepareRequest(JSON.stringify([reply?.id, text.trim()]));
    const result = await api<{ item: Inline }>(path, edit ? 'PATCH' : 'POST', { content: text.trim(), workId, chapterId, requestId,
      ...(!edit && reply ? { parentId: reply.id } : {}),
      ...(block && !edit ? { paragraphIndex: block.index, blockId: block.id, paragraphId: block.paragraphId, contentVersion: version } : {}) });
    const sentReply = reply;
    setDrafts(d => edit ? { ...d, edit: undefined } : sentReply ? { ...d, request: undefined, reply: undefined, replies: { ...d.replies, [sentReply.id]: '' } } : { ...d, request: undefined, root: '' });
    const published = !result.item.status || result.item.status === 'published';
    if (!alive.current) return;
    if (published) setItems(previous => edit ? previous.map(item => item._id === edit.id ? { ...item, ...result.item, replies: item.replies } : { ...item, replies: item.replies?.map(child => child._id === edit.id ? { ...child, ...result.item } : child) })
      : reply ? previous.map(item => item._id === (result.item.parentId || reply.id) ? { ...item, replies: unique([...(item.replies || []), result.item]) } : item)
      : unique(inline ? [...previous, result.item] : [result.item, ...previous]));
    if (published && !edit && !reply) setTotal(previous => (previous || 0) + 1);
    if (sentReply) setExpanded(v => ({ ...v, [result.item.parentId || sentReply.id]: true }));
    closeComposer(); setNotice(published ? 'Yorumun kaydedildi.' : 'Yorumun inceleme için alındı.'); onChanged();
  });
  const toggleLike = (item: Inline) => void act(async () => {
    const result = await api<{ liked: boolean; likeCount: number }>(`/comments/${item._id}/like`, 'POST', { liked: !item.isLiked });
    if (!alive.current) return;
    const update = (i: Inline): Inline => i._id === item._id ? { ...i, isLiked: result.liked, likeCount: Math.max(0, result.likeCount) } : { ...i, replies: i.replies?.map(update) };
    setItems(previous => previous.map(update));
  });
  const openReport = (item: Inline) => {
    if (!userId) { onLogin(); return; }
    setMenu(undefined); setReport(item); setReason(''); setDescription(''); setError('');
    void api<{ reasons: Record<string, string> }>('/reports/reasons').then(r => {
      if (alive.current) setReasons(Object.fromEntries(Object.entries(r.reasons).filter(([key]) => key !== 'telif_ihlali')));
    }).catch(e => { if (alive.current) setError(message(e)); });
  };
  const dialog = menu || confirm || report;
  if (dialog) return <View accessibilityViewIsModal style={{ flex: 1, gap: 12 }}>
    <Text ref={dialogHeading} accessibilityRole="header" style={{ color: c.ink, fontSize: 20 }}>{confirm ? 'Bu yorumu silmek istediğine emin misin?' : report ? 'Yorumu şikâyet et' : 'Yorum menüsü'}</Text>
    <Text numberOfLines={3} style={{ color: c.muted }}>{dialog.content?.slice(0, 160)}</Text>
    {menu && (menu.author?._id === userId ? <>{button('Düzenle', () => { setDrafts(d => ({ ...d, edit: { id: menu._id, original: menu.content, text: menu.content } })); setReply(undefined); setMenu(undefined); setFocused(true); })}{button('Sil', () => { setConfirm(menu); setMenu(undefined); })}</> : button('Şikâyet et', () => openReport(menu)))}
    {confirm && <>{!!confirm.replies?.length && <Text style={{ color: c.ink }}>Yanıtlar korunacak, yorumun kaldırıldığı bilgisi görünecek.</Text>}{button('Sil', () => void act(async () => { await api(`/${inline ? 'inline-comments' : 'comments'}/${confirm._id}`, 'DELETE'); if (alive.current) { setConfirm(undefined); setDrafts(d => d.edit?.id === confirm._id ? { ...d, edit: undefined } : d); } }, true))}</>}
    {report && <FlatList data={Object.entries(reasons)} keyExtractor={item => item[0]} keyboardShouldPersistTaps="handled" renderItem={({ item: [key, label] }) => <ReaderButton palette={c} title={label} selected={reason === key} onPress={() => setReason(key)} disabled={busy}/>} ListHeaderComponent={<ReaderField compact={!!block} palette={c} label="Açıklama (isteğe bağlı, en fazla 500 karakter)" value={description} onChangeText={setDescription}/>} ListFooterComponent={<>{!Object.keys(reasons).length && button('Nedenleri tekrar yükle', () => openReport(report))}<ReaderButton palette={c} primary title={busy ? 'Gönderiliyor…' : 'Şikâyeti gönder'} disabled={busy || !reason || description.trim().length > 500} onPress={() => void act(async () => { await api('/reports', 'POST', { targetType: 'comment', targetId: report._id, reason, description: description.trim() }); if (alive.current) { setReport(undefined); setNotice('Şikâyetin incelemeye alındı.'); } })}/></>}/>}
    {!!error && <Text accessibilityRole="alert" style={{ color: c.ink }}>{error}</Text>}
    {button('Vazgeç', () => { setMenu(undefined); setConfirm(undefined); setReport(undefined); setError(''); })}
  </View>;

  const rows: { item: Inline; root: Inline; nested: boolean }[] = items.flatMap(item => [{ item, root: item, nested: false }, ...(expanded[item._id] ? (item.replies || []).map(child => ({ item: child, root: item, nested: true })) : [])]);
  const prompt = edit ? 'Düzenlemeye dön' : text ? 'Yorum taslağına dön' : reply ? 'Yanıt yaz…' : block ? 'Bu paragrafa yorum yaz…' : 'Yorum yaz…';
  const composer = (!detached || edit) && <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: block ? 8 : 10, gap: 8 }}>
    {!userId ? <View style={{ alignItems: 'flex-start' }}><SocialButton palette={c} title="Yorum yapmak için giriş yap" icon="chatbubble-outline" writing onPress={onLogin} disabled={busy || loading}/></View> : <>
      {focused || block || workDiscussion ? <>
        {reply && <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ color: c.ink, flex: 1 }}>@{reply.name} kullanıcısına yanıt</Text>
          <ReaderIconButton icon="close" label="Yanıttan çık" palette={c} disabled={busy} onPress={() => setReply(undefined)}/></View>}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
          <View style={{ flex: 1 }}><ReaderField key={edit?.id || reply?.id || 'root'} compact autoFocus={focused && (!!reply || !!edit || !block && !workDiscussion)}
            palette={c} editable={!busy && draftReady} label={edit ? 'Yorumunu düzenle' : reply ? 'Yanıtın' : 'Yorumun'} value={text} onChangeText={setText}/></View>
          <ReaderIconButton icon="send-outline" label={edit ? 'Değişikliği kaydet' : 'Gönder'} palette={c} filled
            disabled={busy || loading || !draftReady || !text.trim() || text.length > limit || (!!edit && text.trim() === edit.original.trim())} onPress={send}/>
        </View>
        {text.length >= limit - 200 && <Text accessibilityLiveRegion="polite" style={{ color: c.ink }}>{text.length} / {limit}{text.length > limit ? ` · En fazla ${limit} karakter yazabilirsin.` : ''}</Text>}
        {(edit || !block && !workDiscussion) && button('Vazgeç', cancel)}
      </> : <View style={{ alignItems: 'flex-start' }}><SocialButton palette={c} title={prompt} icon="chatbubble-outline" writing onPress={() => setFocused(true)} disabled={busy || loading || !draftReady}/></View>}
    </>}
  </View>;
  const paragraphContext = block && <View style={{ gap: 7, paddingBottom: 7 }}>
    <View style={{ backgroundColor: c.soft, borderLeftWidth: 3, borderColor: c.accent, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
      <Text numberOfLines={2} style={{ color: c.ink, lineHeight: 20 }}>“{block.text.length > 160 ? `${block.text.slice(0, 160)}…` : block.text}”</Text>
    </View>
    {total !== undefined && <Text style={{ color: c.muted }}>{total} yorum</Text>}
  </View>;
  const empty = total === 0 && !loading && !loadError ? <Text style={{ color: c.muted }}>Henüz yorum yok.</Text> : null;
  const footer = <>{loading && <Text style={{ color: c.muted }}>Yorumlar yükleniyor…</Text>}{!!loadError && <><Text accessibilityRole="alert" style={{ color: c.ink }}>Yorumlar yüklenemedi. {loadError}</Text>{button('Tekrar dene', () => void load(page || 1, page > 1))}</>}
        {page > 0 && page < pages && !loadError && <View style={{ alignItems: 'flex-start' }}>
          <SocialButton palette={c} title="Daha fazla yorum" icon="chevron-down-outline" disabled={busy || loading} onPress={() => void load(page + 1, true)}/>
        </View>}</>;
  const renderRow = ({ item, root, nested }: typeof rows[number]) => <View key={item._id} style={{ gap: 3, paddingTop: 5, paddingBottom: 8, marginLeft: nested ? 16 : 0,
    paddingLeft: nested ? 10 : 0, borderLeftWidth: nested ? 2 : 0, borderTopWidth: nested ? 0 : StyleSheet.hairlineWidth, borderColor: c.line,
    backgroundColor: item._id === focusId ? c.soft : undefined }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <CommentAuthor item={item} nested={nested} colors={c} onProfile={onProfile}
            edited={item.isEdited || !!(inline && item.createdAt && item.updatedAt && item.updatedAt !== item.createdAt)}/>
          {!item.isDeleted && <ReaderIconButton palette={c} icon="ellipsis-horizontal" label="Yorum menüsü" disabled={busy || loading} onPress={() => { if (!userId) onLogin(); else if (edit) setNotice('Önce açık düzenlemeyi kaydet veya iptal et.'); else setMenu(item); }}/>}
        </View>
        <View style={{ marginLeft: nested ? 37 : 43 }}>
        {detached && <Text style={{ color: c.muted, fontStyle: 'italic' }}>{item.paragraphText || 'Bu eski yorumun paragrafı doğrulanamıyor.'}</Text>}
        <Text selectable accessibilityLabel={item.isDeleted ? 'Bu yorum kaldırıldı' : undefined} style={{ color: c.ink, fontSize: 16, lineHeight: 25, flexShrink: 1 }}>{item.isDeleted ? 'Bu yorum kaldırıldı.' : item.content}</Text>
        {item.previousPassage && <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: !!expandedPassages[item._id] }} onPress={() => setExpandedPassages(values => ({ ...values, [item._id]: !values[item._id] }))} style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
            <Text style={{ color: c.accent }}>Önceki sürüme yazıldı</Text>
          </Pressable>
          {expandedPassages[item._id] && <Text style={{ color: c.muted, fontStyle: 'italic' }}>{item.paragraphText}</Text>}
        </>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 7 }}>
          {!item.isDeleted && <>
            {!inline && <SocialButton palette={c} minimal title={item.likeCount ? String(item.likeCount) : ''} label={item.isLiked ? 'Yorum beğenisini geri al' : 'Yorumu beğen'} icon={item.isLiked ? 'heart' : 'heart-outline'} selected={!!item.isLiked} disabled={busy || loading} onPress={() => toggleLike(item)}/>}
            {!detached && !root.isDeleted && <SocialButton palette={c} title="Yanıtla" icon="arrow-undo-outline" disabled={busy || loading || (!!userId && !draftReady)} onPress={() => {
              if (!userId) { onLogin(); return; }
              if (edit) { setNotice('Önce açık düzenlemeyi kaydet veya iptal et.'); return; }
              setReply({ id: inline ? item._id : root._id, name: item.author?.kullaniciAdi || 'Okuyucu' }); setFocused(true);
            }}/>}
          </>}
          {!nested && !!item.replies?.length && <SocialButton palette={c} title={`${item.replies.length} yanıt`}
            label={expanded[item._id] ? 'Yanıtları gizle' : `${item.replies.length} yanıtı göster`}
            icon={expanded[item._id] ? 'chevron-up-outline' : 'chevron-down-outline'} expanded={!!expanded[item._id]} disabled={busy || loading}
            onPress={() => setExpanded(v => ({ ...v, [item._id]: !v[item._id] }))}/>}
        </View>
        </View>
      </View>;
  return <View style={{ flex: workDiscussion ? undefined : 1, gap: block ? 7 : 10 }}>
    {!block && !workDiscussion && <><Text style={{ color: c.ink }}>{workTitle} · {chapterTitle}</Text>
      <Text style={{ color: c.muted }}>{total === undefined ? 'Yorum sayısı yükleniyor…' : `${total} ${inline ? 'yorum' : 'ana yorum'}`}</Text></>}
    {detached && <Text style={{ color: c.muted }}>Önceki sürümdeki paragraf yorumları.</Text>}
    {!!(draftError || notice) && <Text accessibilityLiveRegion="polite" style={{ color: c.ink }}>{draftError?.message || notice}</Text>}
    {!!error && <><Text accessibilityRole="alert" style={{ color: c.ink }}>{error}</Text>{authError && button('Yeniden giriş yap', onLogin)}</>}
    {workDiscussion ? <>{composer}{rows.map(renderRow)}{empty}{footer}</> : <>
      <FlatList data={rows} keyExtractor={row => row.item._id} removeClippedSubviews={false} keyboardShouldPersistTaps="handled" refreshing={loading}
        onRefresh={() => void load()} contentContainerStyle={{ paddingBottom: 12 }} ListHeaderComponent={paragraphContext || undefined}
        ListEmptyComponent={empty} ListFooterComponent={footer} renderItem={({ item }) => renderRow(item)}/>
      {composer}
    </>}
  </View>;
}
