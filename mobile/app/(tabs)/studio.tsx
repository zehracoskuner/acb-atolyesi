import { MemberGate } from '../../src/components/MemberGate';
import { TabPage } from '../../src/components/TabHeaderActions';
import { router } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useState, useCallback, useRef, useEffect } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { api } from '../../src/api';
import { useResource } from '../../src/useResource';
import { useSession } from '../../src/session';
import { useSync } from '../../src/sync';
import { cacheStudioIndex, readDeviceStudio, studioContinuation, type StudioChapter } from '../../src/studioStorage';
import { LocalDraftShelf } from '../../src/components/LocalDraftShelf';
import type { Work } from '../../src/types';
import { BookCover } from '../../src/components/BookCover';
import { WorkStatus } from '../../src/components/WorkMasthead';
import { Button, Empty, ErrorBox, Field, fonts, Loading, MenuRow, SectionHeading, TextAction, useAction, useUI } from '../../src/ui';

function WorkShelf({ works }: { works: Work[] }) {
  const { colors, styles } = useUI();
  const { width, fontScale } = useWindowDimensions();
  const usable = Math.min(width, 730) - 40;
  const adjusted = usable / Math.max(1, fontScale);
  const columns = adjusted >= 600 ? 3 : adjusted >= 268 ? 2 : 1;
  const tileWidth = Math.floor((usable - 12 * (columns - 1)) / columns);
  return <View style={{ gap: 8 }}>
    <SectionHeading title="Çalışmalarım"/>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 12 }}>
      {works.map(work => <Pressable key={work._id} accessibilityRole="button" accessibilityLabel={`${work.title}, atölyeyi aç`}
        onPress={() => router.push(`/studio/${work._id}`)}
        style={({ pressed }) => ({ width: tileWidth, gap: 6, opacity: pressed ? .67 : 1 })}>
        <BookCover work={work} width={Math.min(114, tileWidth)}/>
        <Text style={[styles.text, { color: colors.ink, fontFamily: fonts.semibold }]} numberOfLines={2}>{work.title}</Text>
        <WorkStatus status={work.status}/>
      </Pressable>)}
    </View>
  </View>;
}
function StudioContent() {
  const { styles } = useUI();
  const resource = useResource<{ items: Work[]; latestChapter?: StudioChapter | null }>('/works?studio=1'); const action = useAction(); const { user } = useSession(); const sync = useSync();
  const [creating, setCreating] = useState(false); const [title, setTitle] = useState(''); const [description, setDescription] = useState('');
  const [device, setDevice] = useState<(Awaited<ReturnType<typeof readDeviceStudio>> & { userId: string }) | null>(null);
  const [localError, setLocalError] = useState<unknown>(null); const [localLoading, setLocalLoading] = useState(false); const generation = useRef(0);
  const userId = user?._id;
  const focused = useIsFocused();
  const cancelLocalLoad = useCallback(() => { generation.current++; }, []);
  const reloadLocal = useCallback(async () => {
    const request = ++generation.current;
    if (!userId) return;
    setLocalLoading(true); setLocalError(null);
    try {
      // Read chapters first, independently of the API and its timeout.
      const saved = await readDeviceStudio(userId);
      if (request !== generation.current) return;
      setDevice({ ...saved, userId }); setLocalError(saved.indexError);
      if (resource.data) {
        await cacheStudioIndex(userId, resource.data.items);
        const updated = await readDeviceStudio(userId);
        if (request === generation.current) { setDevice({ ...updated, userId }); setLocalError(updated.indexError); }
      }
    } catch (error) { if (request === generation.current) setLocalError(error); }
    finally { if (request === generation.current) setLocalLoading(false); }
  }, [userId, resource.data]);
  useEffect(() => {
    if (!focused) return;
    void reloadLocal();
    return cancelLocalLoad;
  }, [focused, reloadLocal, cancelLocalLoad, sync.tick]);
  const local = device?.userId === userId ? device : null;
  const fallback = !sync.online || !!resource.error && !resource.data;
  const latest = !fallback && resource.data ? studioContinuation(resource.data.items, local?.drafts || [], resource.data.latestChapter) : null;
  return <TabPage title="Yaz" contentStyle={{ maxWidth: 730, gap: 14 }}>
    <View style={styles.row}>
      <Button icon={creating ? 'close-outline' : 'add-outline'} title={creating ? 'Vazgeç' : 'Yeni eser'} disabled={!sync.online} onPress={() => setCreating(!creating)}/>
      <TextAction title="Not defteri" icon="journal-outline" onPress={() => router.push('/notes')}/>
    </View>
    {latest && <MenuRow title="Yazmaya devam et" detail={`${latest.workTitle} · ${latest.title}`} icon="create-outline"
      onPress={() => router.push({ pathname: '/write/[id]', params: { id: latest.chapterId, workId: latest.workId } })}/>}
    {creating && <View style={{ gap: 12 }}>
      <Field label="Eser adı" value={title} onChangeText={setTitle}/>
      <Field label="Kısa açıklama" multiline value={description} onChangeText={setDescription}/>
      <Button title="Eser oluştur" busy={action.busy} disabled={!title.trim() || !sync.online} onPress={() => action.run(async () => {
        const { item } = await api<{ item: Work }>('/works', 'POST', { title, description });
        setCreating(false); setTitle(''); setDescription(''); router.push(`/studio/${item._id}`);
      })}/>
    </View>}
    <ErrorBox error={action.error}/>
    <ErrorBox error={localError} retry={reloadLocal}/>
    <ErrorBox error={sync.error} retry={sync.sync}/>
    {fallback && local && <LocalDraftShelf drafts={local.drafts} works={local.works} issues={sync.issues}/>}
    {fallback && local?.drafts.length === 0 && <Empty title="Kayıtlı bölüm yok."/>}
    {((fallback && localLoading && !local) || (sync.online && resource.loading && !resource.data)) && <Loading/>}
    {sync.online && <ErrorBox error={resource.error} retry={resource.reload}/>}
    {sync.online && !!resource.data?.items.length && <WorkShelf works={resource.data.items}/>}
    {sync.online && resource.data?.items.length === 0 && !local?.drafts.length && <Empty title="Henüz eser yok."/>}
  </TabPage>;
}

export default function Studio() { return <MemberGate tab title="Yaz" returnTo="/studio"><StudioContent/></MemberGate>; }
