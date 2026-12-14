import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { archiveResultLabel, resultDate, resultValue } from '../../../shared/liveWritingPersonalResult';
import { workshopArchiveFilters, workshopWorksApi, workshopWorkMobilePath, type WorkshopOrganizationFilter,
  type WorkshopPage, type WorkshopWork } from '../../../shared/liveWritingPublication';
import { Button, Chip, TextAction, useUI } from '../ui';
import { useWorkshopView } from '../useWorkshopView';

export default function LiveWritingWorks({ initiallyOpen = false }: { initiallyOpen?: boolean }) {
  const { styles, colors } = useUI();
  const [open, setOpen] = useState(initiallyOpen);
  const [filter, setFilter] = useState<WorkshopOrganizationFilter>('all');
  const [page, setPage] = useState(1);
  const view = useWorkshopView<WorkshopPage<WorkshopWork>>(open ? workshopWorksApi(filter, page) : null);
  return <View style={styles.card}>
    <TextAction title="Atölye Çalışmalarım" onPress={() => setOpen(!open)}/>
    {open && <>
      <View style={styles.row}>{workshopArchiveFilters.map(option => <Chip key={option.id} title={option.title} selected={filter === option.id}
        onPress={() => { setPage(1); setFilter(option.id); }}/>)}</View>
      {view.error ? <>
        <Text accessibilityRole="alert" style={styles.muted}>Arşiv açılamadı.</Text><Button secondary title="Yeniden dene" onPress={view.reload}/>
      </> : !view.data ? <Text accessibilityLiveRegion="polite" style={styles.muted}>Çalışmalar doğrulanıyor…</Text> :
        view.data.items.length === 0 ? <Text style={styles.muted}>Bu görünümde henüz çalışma yok.</Text> :
          view.data.items.map(item => <View key={item.id} style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
            <TextAction title={`${archiveResultLabel(item)}${item.beta ? ' · Beta' : ''}`} onPress={() => router.push(workshopWorkMobilePath(item.id))}/>
            <Text style={styles.muted}>{resultDate(item.startsAt, item.timeZone)}{item.words != null && ` · ${resultValue(item.words)} kelime`} · {
              item.result === 'ready' ? 'Kişisel sonuç hazır' : item.result === 'recovery' ? 'Kişisel kurtarma metni' : 'Sonuç bekleniyor'}</Text>
            {!!item.noteId && <TextAction title="Çalışma kopyasını aç" onPress={() => router.push({ pathname: '/notes', params: { note: item.noteId } })}/>}
          </View>)}
      {page > 1 && <Button secondary title="Önceki sayfa" onPress={() => setPage(page - 1)}/>}
      {!!view.data?.nextPage && <Button secondary title="Daha eski çalışmalar" onPress={() => setPage(page + 1)}/>}
    </>}
  </View>;
}
