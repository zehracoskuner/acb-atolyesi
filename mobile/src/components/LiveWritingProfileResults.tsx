import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { personalResultMobilePath, resultDate, resultValue, trophyLabel } from '../../../shared/liveWritingPersonalResult';
import { profileTextMobilePath, workshopProfileApi, type PublishedTextSummary, type WorkshopPage,
  type WorkshopProfileAward } from '../../../shared/liveWritingPublication';
import { Button, TextAction, useUI } from '../ui';
import { useWorkshopView } from '../useWorkshopView';
import { WorkshopAwardIcon } from './LiveWritingPublic';
import Disclosure from './ResultDisclosure';

export default function LiveWritingProfileResults({ id, owner }: { id: string; owner: boolean }) {
  const { styles } = useUI();
  const [expanded, setExpanded] = useState(false);
  const [awardPage, setAwardPage] = useState(1);
  const [textPage, setTextPage] = useState(1);
  const awards = useWorkshopView<WorkshopPage<WorkshopProfileAward>>(workshopProfileApi(id, 'awards', awardPage));
  const texts = useWorkshopView<WorkshopPage<PublishedTextSummary>>(workshopProfileApi(id, 'texts', textPage));
  const rows = awards.data?.items ?? [];
  const manuscripts = texts.data?.items ?? [];
  return <>
    {owner && <TextAction title="Atölye Çalışmalarım" onPress={() => router.push({ pathname: '/notes', params: { atolye: '1' } })}/>}
    {!!(rows.length || manuscripts.length || awardPage > 1 || textPage > 1) && <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>Kalem Ustaları</Text>
      {(rows.length > 0 || awardPage > 1) && <>
        <Text accessibilityRole="header" style={styles.text}>Başarılar</Text>
        {(expanded ? rows : rows.slice(0, 3)).map(row => <View key={`${row.event.id}:${row.title}`}
          style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
          <View style={{ paddingTop: 13 }}><WorkshopAwardIcon trophy={row.trophy}/></View>
          <View style={{ flex: 1 }}><Disclosure title={row.title}>
            <Text style={styles.muted}>{row.trophy && `${trophyLabel[row.trophy]} · `}Oturum {row.event.sessionNumber ?? 1} · {resultDate(row.event.startsAt, row.event.timeZone)}</Text>
            {owner && <TextAction title="Kişisel sonucu ve tercihleri aç" onPress={() => router.push(personalResultMobilePath(row.event.id))}/>}
          </Disclosure></View>
        </View>)}
        {!expanded && (rows.length > 3 || !!awards.data?.nextPage) && <Button secondary title="Tüm başarıları gör" onPress={() => setExpanded(true)}/>}
        {awardPage > 1 && <Button secondary title="Önceki başarılar" onPress={() => setAwardPage(awardPage - 1)}/>}
        {!!(expanded && awards.data?.nextPage) && <Button secondary title="Daha eski başarılar" onPress={() => setAwardPage(awardPage + 1)}/>}
      </>}
      {(manuscripts.length > 0 || textPage > 1) && <>
        <Text accessibilityRole="header" style={styles.text}>Yarışma metinleri</Text>
        {manuscripts.map(row => <View key={row.event.id} style={{ gap: 6 }}>
          <Text style={styles.text}>{row.event.title}</Text>
          <Text style={styles.muted}>{resultDate(row.event.startsAt, row.event.timeZone)}{row.words != null && ` · ${resultValue(row.words)} kelime`}</Text>
          <Text style={styles.prose}>{row.excerpt}{row.hasMore ? '…' : ''}</Text>
          <TextAction title="Metni oku" onPress={() => router.push(profileTextMobilePath(id, row.event.id))}/>
        </View>)}
        {textPage > 1 && <Button secondary title="Önceki metinler" onPress={() => setTextPage(textPage - 1)}/>}
        {!!texts.data?.nextPage && <Button secondary title="Daha eski metinler" onPress={() => setTextPage(textPage + 1)}/>}
      </>}
    </View>}
  </>;
}
