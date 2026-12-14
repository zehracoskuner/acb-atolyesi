import { useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { api, activeAccountId, ApiError } from '../api';
import { communityEpoch, getLog, lockLog, logBusy, subscribeCommunity, unlockLog } from '../communityStore';
import { useSession } from '../session';
import type { FeedItem, Work } from '../types';
import { Avatar, confirmDelete, ErrorBox, fonts, IconButton, TextAction, useAction, useUI } from '../ui';
import { BookCover } from './BookCover';
import { FeedChapterPreview, FeedPost, FeedWorkLink } from './FeedPost';
import { joinAtelier } from './MemberGate';
import { SocialButton } from './SocialButton';

const visibilityNames = { public: 'Herkese açık', followers: 'Takipçilere açık', private: 'Yalnızca sen' };
function AuthorLine({ item, children, compact }: React.PropsWithChildren<{ item: FeedItem; compact?: boolean }>) {
  const { styles, colors } = useUI();
  const { user } = useSession();
  if (user?._id === item.author?._id && user) item = { ...item, author: user };
  const date = new Date(item.createdAt);
  const name = item.fictionalCharacter?.name || item.author?.displayName || item.author?.kullaniciAdi || 'Kaldırılmış kullanıcı';
  const time = Number.isFinite(+date) ? compact
    ? date.toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const metadata = time ? [time] : [];
  if (item.type === 'log' && (!compact || item.visibility === 'followers' || item.visibility === 'private')) metadata.push(visibilityNames[item.visibility || 'public']);
  if (item.publicationDateEstimated) metadata.push('Eski kayıt');
  return <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 4 }}>
    <Pressable accessibilityRole="button" disabled={!item.author?._id} accessibilityLabel={`${name} profilini aç`} onPress={() => item.author?._id && router.push(`/profile/${item.author._id}`)} style={{ flex: 1, minHeight: compact ? 44 : 48, flexDirection: 'row', gap: compact ? 9 : 11, alignItems: 'center' }}>
      <Avatar name={name} uri={item.author?.avatarUrl} size={compact ? 32 : 40}/>
      <View style={{ flex: 1, gap: compact ? 0 : 2 }}>
        <Text style={{ fontFamily: fonts.semibold, color: colors.ink, fontSize: compact ? 14 : 15, lineHeight: compact ? 20 : 22 }}>{name}</Text>
        {!compact && item.author?.displayName && <Text style={styles.muted}>Kurgusal karakter</Text>}
        {!!metadata.length && <Text style={[styles.muted, { fontSize: 12, lineHeight: compact ? 16 : 19 }]}>{metadata.join(' · ')}</Text>}
      </View>
    </Pressable>{children}
  </View>;
}
export function WorkPreview({ work, compact, titleStyle }: { work: Pick<Work, '_id' | 'title'> & { coverImage?: string | null }; compact?: boolean; titleStyle?: StyleProp<TextStyle> }) {
  const { styles, colors } = useUI();
  return <Pressable accessibilityRole="button" accessibilityLabel={`${work.title || 'Eser'} detayını aç`} onPress={() => router.push(`/work/${work._id}`)}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: compact ? 7 : 12, minHeight: compact ? 44 : 64, paddingVertical: 4, opacity: pressed ? .72 : 1 })}>
    {compact ? <Ionicons name="book-outline" size={16} color={colors.muted}/> : <BookCover work={{ ...work, coverImage: work.coverImage ?? undefined }} width={38}/>}
    <Text style={[styles.text, { flex: 1, fontFamily: fonts.medium, fontSize: compact ? 14 : 15, color: colors.accent }, titleStyle]}>{work.title || 'Eser'}</Text>
  </Pressable>;
}
export function JournalCard({ item: source, expanded, onExpanded, preview = false, compact = false, community = false, inDiscussion = false, profile = false, cardStyle, pin }: { item: FeedItem; expanded?: boolean; onExpanded?: (value: boolean) => void; preview?: boolean; compact?: boolean; community?: boolean; inDiscussion?: boolean; profile?: boolean; cardStyle?: StyleProp<ViewStyle>; pin?: { label: string; disabled: boolean; activate: () => void } }) {
  const { styles, colors } = useUI(), { user } = useSession(); const action = useAction();
  const stored = useSyncExternalStore(subscribeCommunity, () => getLog(source._id));
  const busy = useSyncExternalStore(subscribeCommunity, () => logBusy(source._id));
  const item = stored === undefined ? source : stored;
  const [localExpanded, setLocalExpanded] = useState(false);
  const [fullHeight, setFullHeight] = useState(0);
  const [collapsedHeight, setCollapsedHeight] = useState(0);
  const [menu, setMenu] = useState(false);
  const open = expanded ?? localExpanded;
  const canExpand = collapsedHeight > 0 && fullHeight > collapsedHeight + 1;
  if (!item) return null;
  const originWork = item.fictionalCharacter?.work;
  const own = !!user && user._id === item.author?._id;
  const toggle = () => action.run(async () => {
    if (!user) { joinAtelier({ pathname: '/discussion/[id]', params: { id: item._id, kind: 'log' } }); return; }
    if (!lockLog(item._id)) return;
    const epoch = communityEpoch(), desired = !item.likedByMe;
    try {
      const current = await api<{ item: FeedItem }>(`/logs/${item._id}/detail`);
      if (activeAccountId() !== user._id || epoch !== communityEpoch()) return;
      // A lost receipt may already have applied this intent. Reconcile it,
      // rather than inverting the newly fetched state on a retry tap.
      if (current.item.likedByMe !== desired) await api(`/logs/${item._id}/like`, 'POST', { liked: desired });
    } finally { if (epoch === communityEpoch()) unlockLog(item._id); }
  });
  if (preview) return item.visibility !== 'public' ? null : <View style={{ paddingVertical: 14, gap: 10, borderBottomWidth: 1, borderColor: colors.line }}>
    <AuthorLine item={item}/><Text selectable numberOfLines={3} style={[styles.text, { fontSize: 17, lineHeight: 27 }]}>{item.content}</Text>
    <TextAction title="Günlüğü aç" onPress={() => router.push({ pathname: '/discussion/[id]', params: { id: item._id, kind: 'log' } })}/>
  </View>;
  const likeCount = community ? item.likeCount : item.likeCount || 0;
  const likeLabel = item.likedByMe ? 'Beğeniyi kaldır' : 'Beğen';
  const commentCount = item.commentCount;
  let commentsLabel = `Yorumlar${commentCount === undefined ? '' : ` · ${commentCount}`}`;
  if (community) {
    commentsLabel = 'Yorumlar';
    if (commentCount === 0) commentsLabel = 'Yorum yaz';
    if (typeof commentCount === 'number' && commentCount > 0) commentsLabel = `${commentCount} yorum`;
  }
  const bodyText = [styles.text, community ? layout.feedText : { fontSize: 17, lineHeight: 27 }];
  const date = new Date(item.createdAt);
  const profileDetails = [Number.isFinite(+date) ? date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '',
    item.visibility && item.visibility !== 'public' ? visibilityNames[item.visibility] : ''].filter(Boolean).join(' · ');
  const options = <IconButton icon="ellipsis-horizontal" label={community ? 'Paylaşım seçenekleri' : 'Günlük seçenekleri'} active={menu} expanded={menu} onPress={() => setMenu(!menu)}/>;
  const menuContent = menu && (own ? <>
    {profile && pin && item.visibility === 'public' && <TextAction title={pin.label} icon="pin-outline" disabled={pin.disabled} onPress={() => { setMenu(false); pin.activate(); }}/>}
    <TextAction title="Düzenle" onPress={() => { setMenu(false); router.push({ pathname: '/compose', params: { id: item._id } }); }}/>
    <TextAction title="Sil" disabled={action.busy} onPress={() => confirmDelete(community ? 'Paylaşım silinsin mi?' : 'Günlük silinsin mi?', () => action.run(async () => { await api(`/logs/${item._id}`, 'DELETE'); }))}/>
  </> : item.author?._id
    ? <TextAction title="Yazar profilini aç" onPress={() => router.push(`/profile/${item.author!._id}`)}/>
    : <Text style={styles.muted}>Yazar hesabı artık kullanılamıyor.</Text>);
  const excerpt = <>
    <View>
      {!open && <Text aria-hidden accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
        onLayout={({ nativeEvent: { layout } }) => { if (layout.width > 0 && layout.height > 0) setFullHeight(layout.height); }}
        style={[bodyText, layout.measure]}>{item.content}</Text>}
      <Text selectable numberOfLines={open ? undefined : 6}
        onLayout={open ? undefined : ({ nativeEvent: { layout } }) => { if (layout.width > 0 && layout.height > 0) setCollapsedHeight(layout.height); }}
        style={bodyText}>{item.content}</Text>
    </View>
    {(canExpand || open) && <TextAction title={open ? 'Daha az göster' : 'Devamını oku'} onPress={() => { setLocalExpanded(!open); onExpanded?.(!open); }}/>}
  </>;
  const actions = <>
    {!inDiscussion && <SocialButton title={community ? commentCount ? String(commentCount) : '' : commentsLabel} label={commentsLabel} minimal={community} icon="chatbubble-outline" onPress={() => router.push({ pathname: '/discussion/[id]', params: { id: item._id, kind: 'log' } })}/>}
    <SocialButton title={likeCount ? String(likeCount) : community ? '' : item.likedByMe ? 'Beğenildi' : 'Beğen'}
      label={typeof likeCount === 'number' ? `${likeLabel} · ${likeCount} beğeni` : likeLabel}
      icon={item.likedByMe ? 'heart' : 'heart-outline'} selected={!!item.likedByMe} disabled={busy} minimal={community} onPress={toggle}/>
  </>;
  const relatedWork = item.relatedWork?._id && (!compact || item.relatedWork._id !== originWork?._id) ? item.relatedWork : null;
  if (community) return <FeedPost item={item} details={item.visibility && item.visibility !== 'public' ? visibilityNames[item.visibility] : undefined}
    options={options} actions={actions} menu={menuContent}>
    {excerpt}
    {originWork && <FeedWorkLink work={originWork}/>}
    {relatedWork && <FeedWorkLink work={relatedWork}/>}
    <ErrorBox error={action.error}/>
  </FeedPost>;

  return <View style={[{ paddingVertical: compact ? 13 : 20, gap: compact ? 4 : 11, borderBottomWidth: compact ? StyleSheet.hairlineWidth : 1, borderColor: colors.line }, cardStyle]}>
    {profile ? <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'nowrap' }]}>
      <Text style={[styles.muted, { flex: 1, fontSize: 12 }]}>{profileDetails}</Text>{options}
    </View> : <AuthorLine item={item} compact={compact}>{options}</AuthorLine>}
    <View style={{ gap: compact ? 4 : 11 }}>
      {menuContent && <View style={[styles.row, { paddingVertical: 4 }]}>{menuContent}</View>}
      {compact && originWork && <WorkPreview work={originWork} compact/>}
      {excerpt}
      {relatedWork && <WorkPreview work={relatedWork} compact={compact}/>}
      <View style={[styles.row, layout.actions]}>{actions}</View>
      <ErrorBox error={action.error}/>
    </View>
  </View>;
}
export function ChapterAnnouncement({ item, onUnavailable }: { item: FeedItem; onUnavailable: (id: string) => void }) {
  const { styles } = useUI(); const action = useAction(); const { user } = useSession();
  const [menu, setMenu] = useState(false);
  const openChapter = (discussion?: 'comments') => action.run(async () => {
    if (!item.work?._id || !item.chapter?._id) throw new Error('Bu bölüm artık kullanılamıyor.');
    const target = { pathname: '/read/[workId]/[chapterId]' as const, params: { workId: item.work._id, chapterId: item.chapter._id, mode: 'start', ...(discussion && { discussion }) } };
    if (!user) { joinAtelier(target); return; }
    try {
      await api(`/public/works/${item.work._id}/chapters/${item.chapter._id}`);
      if (activeAccountId() === user._id) router.push(target);
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 410].includes(error.status)) { onUnavailable(item._id); return; }
      throw error;
    }
  });
  const { work, chapter } = item;
  const canRead = !!work?._id && !!chapter?._id;
  const options = canRead ? <IconButton icon="ellipsis-horizontal" label="Bölüm seçenekleri" active={menu}
    expanded={menu} onPress={() => setMenu(value => !value)}/> : undefined;
  const report = menu && chapter?._id && <TextAction title="Bölümü şikâyet et" icon="flag-outline" onPress={() => {
    setMenu(false);
    const target = { pathname: '/report' as const, params: { targetType: 'chapter', targetId: chapter._id } };
    if (user) router.push(target);
    else joinAtelier(target);
  }}/>;
  const actions = <>
    {canRead && <SocialButton title="" label="Bölüm yorumları" minimal icon="chatbubble-outline" disabled={action.busy} onPress={() => openChapter('comments')}/>}
    {work?._id && <FeedWorkLink work={work} short/>}
  </>;
  return <FeedPost item={item} options={options} actions={actions} menu={report}>
    {canRead && work && chapter
      ? <FeedChapterPreview work={work} chapter={chapter} busy={action.busy} open={() => openChapter()}/>
      : <Text style={styles.muted}>Bölüm artık açılamıyor.</Text>}
    <ErrorBox error={action.error}/>
  </FeedPost>;
}

const layout = StyleSheet.create({
  feedText: { fontSize: 15, lineHeight: 21 },
  measure: { position: 'absolute', opacity: 0, width: '100%' },
  actions: { columnGap: 5, rowGap: 0 },
});
