import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { WORLD_ARCHIVE_ENABLED } from '../../src/writingFeatures';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../../src/api';
import { ArchiveEditor, useArchiveForm } from '../../src/components/ArchiveEditor';
import { MemberGate } from '../../src/components/MemberGate';
import { NoteArchive } from '../../src/components/NoteArchive';
import { archiveRows, ArchiveHeading, RecordArchive } from '../../src/components/RecordArchive';
import { useSync } from '../../src/sync';
import type { World } from '../../src/types';
import { useResource } from '../../src/useResource';
import { confirmDelete, Empty, ErrorBox, Loading, Page, Segments, TextAction, useAction, useUI } from '../../src/ui';

type Category = keyof Pick<World, 'locations' | 'timeline' | 'rules' | 'notes'>;
const categories = {
  locations: {
    label: 'Mekân', action: 'Yeni mekân', first: 'İlk mekânını oluştur', edit: 'Mekânı düzenle',
    empty: 'Henüz mekân yok.',
    description: 'Hikâyenin geçtiği şehirleri, ülkeleri, yapıları ve önemli yerleri kaydet.',
  },
  timeline: {
    label: 'Zaman', action: 'Yeni olay', first: 'İlk olayını ekle', edit: 'Olayı düzenle',
    empty: 'Henüz zaman kaydı yok.',
    description: 'Evreninin tarihini ve önemli olayları düzenle.',
  },
  rules: {
    label: 'Kurallar', action: 'Yeni kural', first: 'İlk kuralını oluştur', edit: 'Kuralı düzenle',
    empty: 'Henüz kural yok.',
    description: 'Evrenindeki büyü sistemini, toplumsal kuralları ve diğer sınırları belirle.',
  },
  notes: {
    label: 'Dünya notları', action: 'Yeni dünya notu', first: 'İlk dünya notunu oluştur', edit: 'Dünya notunu düzenle',
    empty: 'Henüz dünya notu yok.',
    description: 'Evrenine ilişkin serbest fikirlerini sakla.',
  },
};
const tabs = Object.entries(categories).map(([value, { label }]) => ({ value, label }));

function WorldArchive({ workId }: { workId: string }) {
  const { styles } = useUI();
  const { online } = useSync();
  const action = useAction();
  const [category, setCategory] = useState<Category>('locations');
  const endpoint = '/world/' + workId;
  const resource = useResource<{ world: World }>(endpoint);
  const editor = useArchiveForm({ kind: 'world', workId, category }, resource.reload);
  const draft = editor.engine?.draft;
  const group = categories[category];
  const entries = resource.data?.world[category];
  const { localRows, savedRows } = archiveRows(
    entries?.map(entry => ({ id: entry._id, title: entry.name, text: [entry.description, entry.notes].filter(Boolean).join('\n\n'), updatedAt: entry.updatedAt })),
    editor.drafts.filter(item => item.category === category),
    item => ({ title: item.data.name, text: [item.data.description, item.data.notes].filter(Boolean).join('\n\n') }),
  );
  const disabled = editor.busy || action.busy || !!draft;
  const empty = online && !resource.loading && !resource.error && entries?.length === 0 && localRows.length === 0;
  const open = (recordId?: string, localId?: string) => action.run(() => editor.start(recordId, localId));
  const remove = (id: string) => confirmDelete('Bu kaydı ve cihaz kopyasını sil?', () => action.run(async () => {
    await api(endpoint + '/entries/' + id, 'DELETE');
    resource.setData(data => data && { world: { ...data.world, [category]: data.world[category].filter(entry => entry._id !== id) } });
    await editor.forget(id);
    await resource.reload();
  }));
  return <Page contentStyle={{ maxWidth: 720, gap: 12 }}>
    <ArchiveHeading title="Dünya" action={empty ? undefined : group.action} create={() => open()} disabled={disabled}/>
    <Segments options={tabs} value={category} onChange={value => { if (!disabled) setCategory(value as Category); }}/>
    {!draft && <ErrorBox error={action.error || editor.error}/>}
    {resource.loading && !entries && online && <Loading/>}
    <ErrorBox error={resource.error} retry={resource.reload}/>
    {!online && !resource.error && <Text accessibilityLiveRegion="polite" style={styles.muted}>Çevrimdışısın. Cihaz taslaklarını açabilirsin.</Text>}
    {empty && <View style={{ gap: 4 }}>
      <Empty title={group.empty} description={group.description}/>
      <View style={{ alignItems: 'flex-start' }}>
        <TextAction title={group.first} icon="add-outline" disabled={disabled} onPress={() => open()}/>
      </View>
    </View>}
    <RecordArchive key={category} saved={savedRows} drafts={localRows} disabled={disabled} open={open} remove={remove}/>
    <ArchiveEditor editor={editor} title={draft?.recordId ? group.edit : group.action}/>
  </Page>;
}

export default function Tools() {
  const { workId, kind } = useLocalSearchParams<{ workId: string; kind?: 'notes' | 'world' }>();
  const selected = kind === 'notes' ? 'notes' : 'world';
  if (selected === 'world' && !WORLD_ARCHIVE_ENABLED) {
    return <Redirect href={{ pathname: '/studio/[id]', params: { id: workId } }}/>;
  }
  return <>
    <Stack.Screen options={{ title: '' }}/>
    <MemberGate title={selected === 'notes' ? 'Eser notları' : 'Dünya'}
      returnTo={{ pathname: '/tools/[workId]', params: { workId, kind: selected } }}>
      {selected === 'notes'
        ? <NoteArchive key={workId} scope={{ kind: 'notes', workId }}/>
        : <WorldArchive key={workId} workId={workId}/>}
    </MemberGate>
  </>;
}
