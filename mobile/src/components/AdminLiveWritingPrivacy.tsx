import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  liveWritingShowcaseLabels, liveWritingVisibilityLabels, type LiveWritingAdminPrivacyPage,
} from '../../../shared/liveWritingPrivacy.js';
import { Button, SectionHeading, useUI } from '../ui';
import { useResource } from '../useResource';
import { AdminEntry, AdminLoadState } from './AdminShared';
import { mobileLiveEventsPath, type LiveEvent } from './AdminLiveWritingForms';

export default function AdminLiveWritingPrivacy({ item }: { item: LiveEvent }) {
  const { styles } = useUI();
  const [page, setPage] = useState<number | null>(null);
  const path = `${mobileLiveEventsPath}/${item._id}`;
  const records = useResource<LiveWritingAdminPrivacyPage>(page === null ? null : `${path}/privacy-records?page=${page}`);
  const criteria = new Map(item.scoring?.criteria.map(({ id, label }) => [id, label]));

  return <View style={styles.card}>
    <SectionHeading title="Metin ve değerlendirme kayıtları"/>
    <View style={styles.row}>
      <Button secondary title={page === null ? 'Kayıtları incele' : 'Kayıtları kapat'} onPress={() => setPage(page === null ? 1 : null)}/>
    </View>
    {page !== null && <>
      <AdminLoadState {...records} empty={records.data?.items.length === 0 ? 'Katılım kaydı bulunmuyor.' : undefined}/>
      {records.data?.items.map(row => <AdminEntry key={row.owner.id} title={row.owner.username ?? row.owner.id} detail={`Hesap kimliği ${row.owner.id}`}>
        <Text style={styles.text}>Sonuçlarda metin · {liveWritingVisibilityLabels[row.visibility.text]}</Text>
        <Text style={styles.text}>Geri bildirim · {liveWritingVisibilityLabels[row.visibility.feedback]}</Text>
        <Text style={styles.text}>Etkinlik seçkisi · {liveWritingShowcaseLabels[row.showcase]}</Text>
        {!!row.submission && <><Text style={styles.muted}>{row.submission.group ? `Grup ${row.submission.group} · ` : ''}{row.submission.code}</Text>
          <Text style={styles.text}>{row.submission.text}</Text></>}
        {row.reviews.map(review => <View key={review.reviewer.id} style={styles.card}>
          <Text style={styles.text}>Değerlendiren · {review.reviewer.username ?? review.reviewer.id}</Text>
          <Text style={styles.muted}>Hesap kimliği {review.reviewer.id}</Text>
          <Text style={styles.text}>Geri bildirim görünürlüğü · {liveWritingVisibilityLabels[review.visibility]}</Text>
          {review.scores.map(score => <Text key={score.criterion} style={styles.text}>{criteria.get(score.criterion) ?? score.criterion} · {score.score}</Text>)}
          {!!review.feedback && <Text style={styles.text}>{review.feedback}</Text>}
        </View>)}
      </AdminEntry>)}
      <View style={styles.row}>
        <Button secondary title="Önceki" disabled={records.loading || page <= 1} onPress={() => setPage(page - 1)}/>
        <Button secondary title="Sonraki" disabled={records.loading || !records.data?.nextPage} onPress={() => setPage(records.data?.nextPage ?? page)}/>
      </View>
    </>}
  </View>;
}
