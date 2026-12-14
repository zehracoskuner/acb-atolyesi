import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useResource } from '../useResource';
import { useExploreData } from '../useExploreData';
import { useSession } from '../session';
import { api, ApiError } from '../api';
import type { Work, FeedItem } from '../types';
import { Empty, ErrorBox, fonts, Loading, TextAction, useAction, useUI, confirmDelete } from '../ui';
import { profileColumns, workState } from '../profile';
import { BookCover } from './BookCover';
import { JournalCard } from './CommunityCards';
import { JournalComposer } from './JournalComposer';
import { SocialButton } from './SocialButton';
type ReadingList = { _id: string; name: string; description?: string; isPrivate?: boolean; works?: { work: Work | null }[] };
type Quote = { _id: string; text?: string; work?: string; workTitle?: string; authorName?: string; genre?: string; tags?: string[]; createdAt?: string;
  chapterTitle?: string; sourceStatus?: 'verified' | 'matched' | 'unavailable' | 'unverified';
  source?: { chapter: string; contentVersion: string; start: { paragraphId: string } } };
export function ResourceState({ resource, empty }: { resource: { loading: boolean; error: unknown; reload: () => void }; empty?: string }) {
  const restricted = resource.error instanceof ApiError && [401, 403].includes(resource.error.status);
  return <>{resource.loading && <Loading/>}{restricted ? <Empty title="Erişim kısıtlı" description={(resource.error as Error).message}/> : <ErrorBox error={resource.error} retry={resource.reload}/>} {!resource.loading && !resource.error && empty && <Empty title={empty}/>}</>;
}
export function ProfileLogs({ logs, ownerId }: { logs: ReturnType<typeof useExploreData<FeedItem>>; ownerId?: string }) {
  const { colors, styles } = useUI();
  const pin = useAction();
  const pinnedId = logs.items.find(item => item.isPinned && item.visibility === 'public')?._id;
  const empty = logs.pages > 0 && !logs.items.length ? (ownerId ? undefined : 'Bu günlük henüz boş.') : undefined;
  return <View>
    {ownerId && <JournalComposer userId={ownerId} inline/>}
    <ErrorBox error={pin.error}/>
    {logs.items.map(log => <View key={log._id} style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line }}>
      {pinnedId === log._id && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 8, paddingLeft: 14 }}>
        <Ionicons name="pin-outline" size={15} color={colors.accent}/><Text style={styles.muted}>Sabitlenen günlük</Text>
      </View>}
      <JournalCard item={{ ...log, type: 'log' }} compact community profile pin={ownerId && log.visibility === 'public' ? {
        label: pinnedId === log._id ? 'Sabitlemeyi kaldır' : pinnedId ? 'Önceki sabitlemenin yerine sabitle' : 'Günlüğü sabitle',
        disabled: pin.busy,
        activate: () => pin.run(async () => { await api(`/logs/${log._id}/pin`, 'PUT', { pinned: pinnedId !== log._id }); await logs.reload(); }),
      } : undefined}/>
    </View>)}
    <ResourceState resource={logs} empty={empty}/>
  </View>;
}
function ProfileBook({ work, owner, draft }: { work: Work; owner: boolean; draft: boolean }) {
  const { colors, styles } = useUI(); const [menu, setMenu] = useState(false); const [width, setWidth] = useState(120);
  const genre = (work.genres || work.universe?.genres || []).join(' · ');
  const metrics = [
    work.chapterCount !== undefined && !draft ? `${work.chapterCount} yayımlanan bölüm` : '',
    owner && typeof work.totalWords === 'number' ? `${work.totalWords.toLocaleString('tr-TR')} kelime` : '',
  ].filter(Boolean).join(' · ');
  return <View style={{ gap: 2, paddingBottom: 14 }} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${work.title}, ${draft ? 'atölyeyi aç' : 'eseri aç'}`} onPress={() => router.push(draft ? `/studio/${work._id}` : `/work/${work._id}`)} style={{ alignItems: 'flex-start', gap: 4 }}>
      <BookCover work={work} width={Math.min(118, width)} aspectRatio={2 / 3}/>
      <Text style={[styles.text, { fontFamily: fonts.semibold, marginTop: 3 }]}>{work.title}</Text>
      {!!genre && <Text numberOfLines={2} style={styles.muted}>{genre}</Text>}
      {owner && <Text style={[styles.muted, { color: colors.accent }]}>{workState(work)}</Text>}
      {!!metrics && <Text style={styles.muted}>{metrics}</Text>}
    </Pressable>
    {draft && <>{!!work.updatedAt && <Text style={styles.muted}>Düzenlendi · {new Date(work.updatedAt).toLocaleDateString('tr-TR')}</Text>}<TextAction title="Yazmaya devam et" icon="create-outline" onPress={() => router.push(`/studio/${work._id}`)}/></>}
    {owner && !draft && <><TextAction title="Eser işlemleri" icon="ellipsis-horizontal" onPress={() => setMenu(!menu)}/>{menu && <TextAction title="Atölyede yönet" onPress={() => router.push(`/studio/${work._id}`)}/>}</>}
  </View>;
}
export function ProfileWorks({ works, owner, draft }: { works: ReturnType<typeof useResource<{ items: Work[] }>>; owner: boolean; draft: boolean }) {
  const { width, fontScale } = useWindowDimensions(); const columns = profileColumns(width, fontScale);
  const items = works.data?.items.filter(w => draft ? owner && w.status !== 'published' : w.status === 'published' && (owner || !w.isAnonymous));
  return <><ResourceState resource={works} empty={items?.length === 0 ? draft ? 'Henüz taslak yok.' : 'Henüz yayımlanmış eser yok.' : undefined}/>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: '4%' }}>{items?.map(work => <View key={work._id} style={{ width: columns === 1 ? '100%' : columns === 2 ? '48%' : '30%' }}><ProfileBook work={work} owner={owner} draft={draft}/></View>)}</View>
  </>;
}
export function ProfileLists({ target, owner }: { target: string; owner: boolean }) {
  const { styles, colors } = useUI(); const lists = useResource<{ items: ReadingList[] }>(owner ? '/reading-lists' : `/reading-lists/user/${target}`);
  const { fontScale } = useWindowDimensions();
  const items = lists.data?.items.filter(list => owner || list.isPrivate === false);
  return <>{owner && <TextAction title="Listeleri düzenle" icon="list-outline" onPress={() => router.push('/lists')}/>}<ResourceState resource={lists} empty={items?.length === 0 ? 'Henüz okuma listesi yok.' : undefined}/>
    <View>{items?.map(list => {
      const works = list.works?.flatMap(entry => entry.work ? [entry.work] : []) || [];
      const visibility = list.isPrivate ? 'Yalnızca sen' : 'Herkese açık';
      const count = works.length ? `${works.length} eser` : 'Liste boş';
      return <Pressable key={list._id} accessibilityRole="button" accessibilityLabel={`${list.name}, listeyi aç`} accessibilityHint={`${visibility}. ${count}.`}
        onPress={() => router.push({ pathname: '/lists', params: { ...(owner ? {} : { userId: target }), listId: list._id } })}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line, opacity: pressed ? .65 : 1 })}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.text, { fontFamily: fonts.semibold }]}>{list.name}</Text>
          <View style={[styles.row, { columnGap: 5, rowGap: 0 }]}>
            <Ionicons name={list.isPrivate ? 'lock-closed-outline' : 'globe-outline'} color={colors.muted} size={13}/>
            <Text style={styles.muted}>{visibility} · {count}</Text>
          </View>
          {!!list.description && <Text numberOfLines={2} style={styles.muted}>{list.description}</Text>}
        </View>
        {works.length > 0 && <View style={{ flexDirection: 'row', gap: 4 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {works.slice(0, fontScale > 1.3 ? 1 : 2).map(work => <BookCover key={work._id} work={work} width={29} aspectRatio={2 / 3}/>)}
        </View>}
      </Pressable>;
    })}</View>
  </>;
}
export function ProfileQuotes({ target, owner }: { target: string; owner: boolean }) {
  const { styles, colors } = useUI();
  const account = useSession().user?._id;
  const action = useAction();
  const quotes = useExploreData<Quote>(owner ? '/quotes/my' : `/quotes/user/${target}`, 0, account);
  return <>
    <ResourceState resource={quotes} empty={quotes.pages > 0 && !quotes.items.length ? 'Henüz alıntı yok.' : undefined}/>
    <ErrorBox error={action.error}/>
    {quotes.items.map(quote => {
      const date = quote.createdAt && new Date(quote.createdAt);
      const time = date && Number.isFinite(+date) ? date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const genre = quote.genre && quote.genre !== 'belirtilmemiş' ? quote.genre : undefined;
      const tags = Array.from(new Set(quote.tags?.map(tag => tag.trim()).filter(Boolean)));
      const workTitle = quote.workTitle || (quote.sourceStatus === 'unverified' ? 'Kaynağı doğrulanmamış eski alıntı' : 'Alıntının kaynağına erişilemiyor');
      return <View key={quote._id} style={{ paddingVertical: 12, gap: 6, borderColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth }}>
        <View style={{ borderLeftWidth: 2, borderColor: colors.accent, paddingLeft: 14, gap: 6 }}>
          {!!quote.text && <Text selectable style={[styles.prose, { fontFamily: fonts.italic, fontSize: 17, lineHeight: 28 }]}>“{quote.text}”</Text>}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <View style={[styles.row, { flex: 1, columnGap: 8, rowGap: 0 }]}>
              {quote.work ? <TextAction title={workTitle} onPress={() => {
                if (quote.source) router.push({ pathname: '/read/[workId]/[chapterId]', params: { workId: quote.work!, chapterId: quote.source.chapter,
                  mode: 'source', passage: quote.source.start.paragraphId, matchVersion: quote.source.contentVersion } });
                else router.push(`/work/${quote.work}`);
              }}/> : <Text style={[styles.muted, { fontFamily: fonts.medium, color: colors.ink }]}>{workTitle}</Text>}
              {!!quote.authorName && <Text style={[styles.muted, { flexShrink: 1 }]}>· {quote.authorName}</Text>}
            </View>
            {owner && <SocialButton title="" label="Alıntıyı sil" icon="trash-outline" minimal disabled={action.busy} onPress={() => confirmDelete('Alıntı silinsin mi?', () => action.run(async () => {
              await api(`/quotes/${quote._id}`, 'DELETE');
              await quotes.reload();
            }))}/>}
          </View>
        </View>
        {(quote.chapterTitle || genre || tags.length > 0 || time) && <View style={[styles.row, { paddingLeft: 16, columnGap: 10, rowGap: 0 }]}>
          {!!quote.chapterTitle && <Text style={[styles.muted, { fontSize: 12 }]}>{quote.chapterTitle}</Text>}
          {!!genre && <Text style={[styles.muted, { color: colors.accent, fontSize: 12 }]}>{genre}</Text>}
          {tags.map(tag => <Text key={tag} style={[styles.muted, { fontSize: 12 }]}>#{tag}</Text>)}
          {!!time && <Text style={[styles.muted, { fontSize: 12 }]}>{time}</Text>}
        </View>}
      </View>;
    })}
    {quotes.hasMore && !quotes.error && <TextAction title="Daha fazla alıntı" icon="chevron-down-outline" disabled={quotes.loading} onPress={quotes.more}/>}
  </>;
}
