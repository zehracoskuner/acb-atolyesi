import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { archiveResultLabel, personalResultMobilePath, resultArchivePage, resultDate,
  type ResultArchivePage } from '../../../shared/liveWritingPersonalResult';
import { api } from '../api';
import { useSession } from '../session';
import { Button, ErrorBox, TextAction, useAction, useUI } from '../ui';

export default function LiveWritingArchiveLinks({ organization = 'all', title = 'Atölye Çalışmalarım' }: {
  organization?: 'all' | 'contest'; title?: string;
} = {}) {
  const account = useSession().user?._id;
  return account ? <ArchiveLinks key={`${account}:${organization}`} organization={organization} title={title}/> : null;
}

function ArchiveLinks({ organization, title }: { organization: 'all' | 'contest'; title: string }) {
  const { styles } = useUI();
  const [archive, setArchive] = useState<ResultArchivePage>();
  const [open, setOpen] = useState(false);
  const action = useAction();
  useEffect(() => {
    let active = true;
    void resultArchivePage(api, 1, organization).then(page => { if (active) setArchive(page); }).catch(() => {});
    return () => { active = false; };
  }, [organization]);
  if (!archive?.items.length) return null;
  return <View style={styles.card}>
    <TextAction title={title} onPress={() => setOpen(!open)}/>
    {open && <>
      {archive.items.map(event => <View key={event.id}>
        <TextAction title={archiveResultLabel(event)} onPress={() => router.push(personalResultMobilePath(event.id))}/>
        <Text style={styles.muted}>{resultDate(event.startsAt, event.timeZone)}</Text>
      </View>)}
      {archive.nextPage && <Button secondary title="Daha eski çalışmalar" busy={action.busy} onPress={() => void action.run(async () => {
        const page = await resultArchivePage(api, archive.nextPage ?? 1, organization);
        setArchive({ items: [...archive.items, ...page.items], nextPage: page.nextPage });
      })}/>}
      <ErrorBox error={action.error}/>
    </>}
  </View>;
}
