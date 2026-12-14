import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { api } from '../api';
import { Button, ErrorBox, Field, SectionHeading, useUI } from '../ui';
import { useAdminAction } from './AdminShared';
import { mobileLiveEventsPath, type LiveEvent } from './AdminLiveWritingForms';
import Disclosure from './ResultDisclosure';
import { groupWorkshopRows, officialMobilePath } from '../../../shared/liveWritingPublication';

type Preview = { revision:number; version:number; items:{ rank?:number; group?:number; author?:{username:string}|null;
  publishedEntry?:{text?:string; message?:string}|null }[] };

export default function AdminLiveWritingResultPolicy({ item, reload }: { item:LiveEvent; reload:() => void }) {
  const { styles } = useUI();
  const path = `${mobileLiveEventsPath}/${item._id}`;
  const contest = item.organizationKind === 'contest';
  const awardable = contest && !item.contestWithoutTrophy && (item.trophyEnabled || item.criterionAwardsEnabled);
  const version = item.reviewResultVersion;
  const approved = !!version && item.awardApproval?.version === version;
  const published = !!version && item.resultsPublication?.version === version;
  const officiallyPublished = published && item.leaderboardPublication?.version === version;
  const [preview, setPreview] = useState<Preview>();
  const [reason, setReason] = useState('');
  const action = useAdminAction();
  const texts = preview?.items.filter(row => row.publishedEntry) ?? [];
  return <View style={styles.card}>
    <SectionHeading title="Puanlama ve ödüller"/>
    <Text style={styles.text}>{item.type === 'scored' ? 'Dört ölçütlü puanlama' : 'Yazılı geri bildirim'} · {item.contestPolicy ? 'Oturum birinciliği' : contest && item.rankingEnabled ? 'Grup sıralaması açık' : 'Sıralama kapalı'}</Text>
    <Text style={styles.text}>{awardable ? `${item.contestPolicy ? 'Birincilik kupası' : `Kupalar ${item.trophyEnabled ? 'açık' : 'kapalı'} · Ölçüt başarıları ${item.criterionAwardsEnabled ? 'açık' : 'kapalı'}`} · ${approved ? 'Güncel ödüller onaylandı' : 'Yönetici onayı gerekir'}` : 'Yarışma ödülleri kapalı.'}</Text>
    {contest && <Text style={styles.muted}>
      {version ? `Sonuç sürümü ${version}` : 'Sonuç hesaplaması bekleniyor'} · {published ? 'Kişisel sonuç yayında' : 'Kişisel yayım bekleniyor'} ·
      {published && item.leaderboardPublication?.version === version ? ' Resmî sonuç yayında' : ' Resmî yayım bekleniyor'}
    </Text>}
    <Text style={styles.muted}>Yapıcı değerlendirme onayı sürüm {item.constructiveNoticeVersion} · İki alan toplam {Math.min(500, Number(item.settings.feedbackLimit))} karakter</Text>
    {awardable && !approved && !!item.reviewsFinalizedAt && item.resultExtrasEnabled && <>
      <Field label="Ödül onayı gerekçesi" value={reason} maxLength={500} onChangeText={setReason}/>
      <Button title="Hesaplanan ödülleri onayla" busy={action.busy} disabled={!reason.trim()} onPress={() => void action.run(async () => {
        await api(`${path}/achievements`, 'POST', { revision: item.revision, reason }); reload();
      })}/>
    </>}
    {(published || (item.contestPolicy && !!item.reviewsFinalizedAt)) && item.resultExtrasEnabled && (contest || item.beta === false) && <>
      <SectionHeading title="Resmî yayım"/>
      {officiallyPublished && <>
        <Text style={styles.text}>Güncel sürüm yayımlandı.</Text>
        {contest && <Button secondary title="Resmî sonuçları aç" onPress={() => router.push(officialMobilePath(item._id))}/>}
      </>}
        <Button secondary title={officiallyPublished ? 'Güncel yayım izinlerini incele' : 'İzinli yayımı önizle'} busy={action.busy}
          onPress={() => void action.run(async () => setPreview(await api<Preview>(`${path}/leaderboard`)))}/>
        {preview && preview.version === version && <>
          {groupWorkshopRows(texts).map(([group, rows]) => <View key={group ?? 'texts'}>
            {group != null && <SectionHeading title={item.contestPolicy ? 'Birincilik' : `Grup ${group}`}/>}
            {rows.map((row, index) => <Disclosure key={index} title={`${row.rank ? `${row.rank}. sıra · ` : ''}${row.publishedEntry?.text
              ? row.author?.username ?? 'Anonim yazar' : 'Yayım izni kapalı'}`}>
              <Text style={styles.text}>{row.publishedEntry?.text ?? row.publishedEntry?.message}</Text>
            </Disclosure>)}
          </View>)}
          {published && !officiallyPublished && <Button title="Resmî yayımı onayla" busy={action.busy} disabled={!item.contestWithoutTrophy && !texts.length} onPress={() => void action.run(async () => {
            await api(`${path}/leaderboard`, 'POST', { revision: preview.revision }); reload();
          })}/>}
        </>}
    </>}
    <ErrorBox error={action.error}/>
  </View>;
}
