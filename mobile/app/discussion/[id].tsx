import { useLocalSearchParams, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../../src/api';
import { useCommentDraft } from '../../src/commentDraft';
import { forgetLog } from '../../src/communityStore';
import { threadLogComments } from '../../src/discussionThreads';
import { CommentAuthor } from '../../src/components/CommentAuthor';
import { joinAtelier } from '../../src/components/MemberGate';
import { useSession } from '../../src/session';
import { useResource } from '../../src/useResource';
import { useExploreData } from '../../src/useExploreData';
import type { Comment, FeedItem } from '../../src/types';
import { JournalCard } from '../../src/components/CommunityCards';
import { SocialButton } from '../../src/components/SocialButton';
import { recordDiscussion } from '../../src/recentDiscussions';
import { Avatar, Button, Empty, ErrorBox, Field, IconButton, Loading, Page, TextAction, useAction, confirmDelete, useUI } from '../../src/ui';

function DiscussionContent() {
  const { colors, styles } = useUI();
  const { id, kind = 'work' } = useLocalSearchParams<{ id: string; kind?: string }>();
  const { user } = useSession();
  const action = useAction(), sendAction = useAction();
  const [composing, setComposing] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [commentMenu, setCommentMenu] = useState<string>();
  const { draft, update, ready, error } = useCommentDraft(`discussion.draft.v1:${user?._id}:${kind}:${id}`, !!user);
  const reply = draft.reply?.id;
  const text = reply ? draft.replies[reply] || '' : draft.root;
  const limit = kind === 'log' ? 500 : 2000;
  const setText = (value: string) => update(current => reply ? { ...current, replies: { ...current.replies, [reply]: value } } : { ...current, root: value });
  const endpoint = kind === 'log' ? `/logs/${id}/comments` : `/comments/${kind === 'chapter' ? 'chapter' : 'work'}/${id}`;
  const join = () => joinAtelier({ pathname: '/discussion/[id]', params: { id, kind } });
  const resource = useExploreData<Comment>(endpoint, 0, user?._id);
  const log = useResource<{ item: FeedItem }>(kind === 'log' ? `/logs/${id}/detail` : null);
  const unavailable = [log.error, resource.error].some(error => error instanceof ApiError && [403, 404, 410].includes(error.status));
  const hasDiscussion = resource.pages > 0;
  useEffect(() => {
    if (unavailable && kind === 'log') forgetLog(id);
    if (user && hasDiscussion && !unavailable) recordDiscussion(user._id, kind === 'log' ? 'log' : kind === 'chapter' ? 'chapter' : 'work', id);
  }, [user, id, kind, hasDiscussion, unavailable]);
  if (unavailable) return <Page><Empty title="Bu sohbet artık açılamıyor."/></Page>;
  const busy = action.busy || sendAction.busy;
  const closeComposer = () => { setComposing(false); Keyboard.dismiss(); };
  const send = () => sendAction.run(async () => {
    await api(endpoint, 'POST', { content: text.trim(), ...(reply ? { parentId: reply } : {}) });
    update(d => reply ? { ...d, reply: undefined, replies: { ...d.replies, [reply]: '' } } : { ...d, root: '' });
    if (reply) setExpanded(current => ({ ...current, [reply]: true }));
    closeComposer();
    await resource.reload();
  });
  const renderComment = (comment: Comment, nested = false) => {
    const author = comment.author?.kullaniciAdi || 'Okur';
    const canDelete = !!user && comment.author?._id === user._id;
    const canReport = kind !== 'log' && comment.author?._id !== user?._id;
    const showMenu = commentMenu === comment._id;
    const replies = comment.replies || [];
    const showingReplies = !!expanded[comment._id];
    return <View key={comment._id} style={[layout.comment, { borderColor: colors.line }, nested && layout.reply]}>
      <View style={layout.commentHeader}>
        <CommentAuthor item={comment} nested={nested} colors={colors} edited={comment.isEdited} onProfile={authorId => router.push(`/profile/${authorId}`)}/>
        {!comment.isDeleted && (canDelete || canReport) && <IconButton icon="ellipsis-horizontal" label={`${author} · Yorum seçenekleri`}
          active={showMenu} expanded={showMenu} onPress={() => setCommentMenu(current => current === comment._id ? undefined : comment._id)}/>}
      </View>
      <View style={{ paddingLeft: nested ? 37 : 43 }}>
        <Text selectable style={styles.text}>{comment.isDeleted ? 'Yorum kaldırıldı.' : comment.content}</Text>
        <View style={[styles.row, layout.commentActions]}>
          {!comment.isDeleted && kind !== 'log' && <SocialButton minimal title={comment.likeCount ? String(comment.likeCount) : ''} label={comment.isLiked ? 'Yorum beğenisini geri al' : 'Yorumu beğen'} icon={comment.isLiked ? 'heart' : 'heart-outline'} selected={!!comment.isLiked} disabled={busy} onPress={() => {
            if (!user) { join(); return; }
            action.run(async () => { await api(`/comments/${comment._id}/like`, 'POST', { liked: !comment.isLiked }); await resource.reload(); });
          }}/>}
          {!nested && !comment.isDeleted && <SocialButton minimal title="Yanıtla" icon="arrow-undo-outline" disabled={busy || (!!user && !ready)} onPress={() => {
            if (!user) { join(); return; }
            update(d => ({ ...d, reply: { id: comment._id, name: comment.author?.kullaniciAdi || '' } }));
            setComposing(true);
          }}/>}
          {!nested && replies.length > 0 && <SocialButton minimal title={`${replies.length} yanıt`} label={showingReplies ? 'Yanıtları gizle' : `${replies.length} yanıtı göster`}
            icon={showingReplies ? 'chevron-up-outline' : 'chevron-down-outline'} expanded={showingReplies}
            onPress={() => setExpanded(current => ({ ...current, [comment._id]: !current[comment._id] }))}/>}
        </View>
      </View>
      {!comment.isDeleted && showMenu && <View style={styles.row}>
        {canDelete && <TextAction title="Yorumu sil" icon="trash-outline" disabled={busy} onPress={() => confirmDelete('Yorum silinsin mi?', () => action.run(async () => {
          await api(kind === 'log' ? `/logs/${id}/comments/${comment._id}` : `/comments/${comment._id}`, 'DELETE');
          setCommentMenu(undefined);
          await resource.reload();
        }))}/>}
        {canReport && <TextAction title="Yorumu bildir" icon="flag-outline" disabled={busy} onPress={() => {
          setCommentMenu(undefined);
          router.push({ pathname: '/report', params: { targetId: comment._id, targetType: 'comment' } });
        }}/>}
      </View>}
      {showingReplies && replies.length > 0 && <View style={{ borderLeftWidth: 2, borderColor: colors.line, marginLeft: 17, paddingLeft: 9 }}>
        {replies.map(child => renderComment(child, true))}
      </View>}
    </View>;
  };
  const comments = kind === 'log' ? threadLogComments(resource.items) : resource.items;
  return <Page scroll={false}>
    <ScrollView style={layout.scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={layout.content}>
      {kind === 'log' && <>
        {log.loading && !log.data && <Loading/>}
        <ErrorBox error={log.error} retry={log.reload}/>
        {log.data?.item?._id === id && !log.error && <JournalCard item={{ ...log.data.item, type: 'log' }} compact community inDiscussion cardStyle={layout.post}/>}
      </>}
      <View style={layout.comments} testID="discussion-comments">
        <Text style={styles.heading} accessibilityRole="header">Yorumlar</Text>
        <ErrorBox error={action.error}/>
        {resource.loading && !hasDiscussion && <Loading/>}
        <ErrorBox error={resource.error} retry={resource.reload}/>
        {hasDiscussion && !comments.length && <Text style={styles.muted}>Henüz yorum yok.</Text>}
        {comments.map(comment => renderComment(comment))}
        {resource.hasMore && !resource.error && <TextAction title="Daha fazla yorum" icon="chevron-down-outline" disabled={resource.loading || busy} onPress={resource.more}/>}
      </View>
    </ScrollView>
    <View style={[layout.footer, { backgroundColor: colors.paper, borderColor: colors.line }]}>
      <View style={layout.composer} testID="discussion-composer">
        {!user ? <View style={layout.prompt}><SocialButton title="Yorum yapmak için giriş yap" icon="chatbubble-outline" writing onPress={join}/></View> : composing ? <>
          {reply && <Text style={styles.muted}>{draft.reply?.name ? `@${draft.reply.name} kullanıcısına yanıt` : 'Yoruma yanıt'}</Text>}
          <Field key={reply || 'root'} label={reply ? 'Yanıtın' : 'Yorumun'} multiline value={text} onChangeText={setText} editable={ready && !busy} autoFocus style={layout.input}/>
          {text.length >= limit - 100 && <Text accessibilityLiveRegion="polite" style={styles.muted}>{text.length} / {limit}</Text>}
          <ErrorBox error={sendAction.error}/>
          <View style={[styles.row, layout.composerActions]}>
            <TextAction title="Yazıyı kapat" disabled={sendAction.busy} onPress={closeComposer}/>
            {reply && <TextAction title="Yeni yorum yaz" disabled={busy} onPress={() => update(d => ({ ...d, reply: undefined }))}/>}
            <Button title="Gönder" icon="send-outline" busy={sendAction.busy} disabled={!ready || busy || !text.trim() || text.length > limit} onPress={send}/>
          </View>
        </> : <View style={[styles.row, { gap: 9 }]}><Avatar name={user.kullaniciAdi} uri={user.avatarUrl} size={30}/><SocialButton title={text ? 'Yorum taslağına dön' : reply ? 'Yanıt yaz…' : 'Yorum yaz…'} icon="chatbubble-outline" writing disabled={!ready || busy} onPress={() => setComposing(true)}/></View>}
        <ErrorBox error={error}/>
      </View>
    </View>
  </Page>;
}

const layout = StyleSheet.create({
  scroll: { flex: 1 },
  content: { width: '100%', maxWidth: 700, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, gap: 16 },
  post: { paddingTop: 0 },
  comments: { gap: 8 },
  comment: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 7, paddingBottom: 9, gap: 1 },
  commentHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  reply: { borderTopWidth: 0, paddingVertical: 2 },
  commentActions: { columnGap: 2, rowGap: 0 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
  composer: { width: '100%', maxWidth: 700, alignSelf: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 6 },
  input: { minHeight: 80, maxHeight: 124 },
  composerActions: { justifyContent: 'flex-end' },
  prompt: { alignItems: 'flex-start' },
});

export default function Discussion() {
  const { user } = useSession(); const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  return <DiscussionContent key={`${user?._id || 'guest'}:${kind}:${id}`}/>;
}
