import { useState } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { placementLabel, resultDate, trophyLabel } from '../../../shared/liveWritingPersonalResult';
import { officialMobilePath, officialResultsApi, officialTextApi, profileTextApi, workshopProseParagraphs,
  type OfficialResults, type PublishedWorkshopText as PublicText } from '../../../shared/liveWritingPublication';
import { Button, Chip, Page, useUI } from '../ui';
import { readerThemes, resolveReaderPalette, type ReaderTheme } from '../readerModel';
import { useWorkshopView } from '../useWorkshopView';
import { ResultHeading, ResultPanel } from './LiveWritingResult';

export function WorkshopReadState({ error, reload }: { error?: unknown; reload: () => void }) {
  const { styles } = useUI();
  return <ResultPanel>
    <Text accessibilityRole={error ? 'alert' : undefined} accessibilityLiveRegion="polite" style={styles.text}>{
      !error ? 'İçerik doğrulanıyor…' : (error as { status?: number }).status === 404 ? 'Bu içerik şu anda erişilebilir değil.' : 'İçerik doğrulanamadı.'}</Text>
    {!!error && <Button secondary title="Yeniden dene" onPress={reload}/>}
  </ResultPanel>;
}

export function WorkshopManuscript({ title, text }: { title?: string; text: string }) {
  const { styles } = useUI();
  return <ResultPanel>{title && <ResultHeading>{title}</ResultHeading>}
    {workshopProseParagraphs(text).map((part, index) => <Text key={index} selectable style={styles.prose}>{part}</Text>)}
  </ResultPanel>;
}

export function WorkshopAwardIcon({ trophy }: { trophy?: keyof typeof trophyLabel }) {
  const { colors } = useUI();
  return <Ionicons name={trophy ? 'trophy-outline' : 'ribbon-outline'} size={17}
    color={trophy === 'silver' ? colors.textSecondary : colors.accent} accessible={false}/>;
}

export default function LiveWritingPublic() {
  const { id, ref, profile } = useLocalSearchParams<{ id: string; ref?: string; profile?: string }>();
  if (!id) return null;
  return profile || ref ? <PublishedText key={`${id}:${profile ?? ref}`} id={id} profile={profile} reference={ref}/>
    : <OfficialBoard key={id} id={id}/>;
}

function PublishedText({ id, profile, reference }: { id: string; profile?: string; reference?: string }) {
  const { styles, dark } = useUI();
  const [theme, setTheme] = useState<ReaderTheme>();
  const currentTheme = theme ?? (dark ? 'night' : 'paper');
  const { colors } = resolveReaderPalette(currentTheme);
  const view = useWorkshopView<PublicText>(profile ? profileTextApi(profile, id) : officialTextApi(id, reference ?? ''));
  const result = view.data;
  return <Page contentStyle={{ maxWidth: 740, gap: 12 }}>
    <Button secondary title={profile ? 'Profile dön' : 'Resmî sonuçlara dön'}
      onPress={() => profile ? router.replace({ pathname: '/profile/[id]', params: { id: profile } }) : router.replace(officialMobilePath(id))}/>
    {!result ? <WorkshopReadState {...view}/> : <>
      <ResultPanel><ResultHeading>{result.event.title}</ResultHeading>
        <Text style={styles.muted}>{resultDate(result.event.startsAt, result.event.timeZone)}</Text>
        {!profile && <Text style={styles.text}>{result.author?.username ?? 'Anonim yazar'}</Text>}
      </ResultPanel>
      <View style={styles.row} accessibilityLabel="Okuma teması">
        {readerThemes.map(option => <Chip key={option.id} title={option.title} selected={currentTheme === option.id} onPress={() => setTheme(option.id)}/>)}
      </View>
      <View style={[styles.card, { backgroundColor: colors.paper, borderColor: colors.line }]}>
        {workshopProseParagraphs(result.text).map((paragraph, index) =>
          <Text key={index} selectable style={[styles.prose, { color: colors.ink }]}>{paragraph}</Text>)}
      </View>
    </>}
  </Page>;
}

function OfficialBoard({ id }: { id: string }) {
  const { styles, colors } = useUI();
  const view = useWorkshopView<OfficialResults>(officialResultsApi(id));
  const result = view.data;
  return <Page contentStyle={{ maxWidth: 740, gap: 12 }}>
    {!result ? <WorkshopReadState {...view}/> : <>
      <ResultPanel><ResultHeading>{result.event.title}</ResultHeading>
        <Text style={styles.muted}>{resultDate(result.event.startsAt, result.event.timeZone)}</Text>
        <Text style={styles.text}>{result.version ? 'Resmî yarışma sonuçları' : 'Bu oturumun resmî sonuçları henüz yayımlanmadı.'}</Text>
        {result.withoutTrophy && <Text style={styles.text}>Bu oturum kupasız tamamlandı.</Text>}
        {(result.sessions.length > 1 || !result.version) && result.sessions.map(session => <Button key={session.id} secondary disabled={id === session.id}
          title={`Oturum ${session.number} · ${resultDate(session.startsAt, session.timeZone)}`} onPress={() => router.replace(officialMobilePath(session.id))}/>)}
      </ResultPanel>
      {result.groups.map(group => <ResultPanel key={group.number}><ResultHeading>{result.event.tournament ? 'Birincilik' : `Grup ${group.number}`}</ResultHeading>
        {group.items.map((row, index) => <View key={row.ref ?? index} style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 8, gap: 5 }}>
          {row.rank != null && <Text style={styles.text}>{placementLabel({ group: group.number, place: row.rank, tied: row.tied, showGroup: false })}</Text>}
          {row.message ? <Text style={styles.muted}>{row.message}</Text> : <>
            <Text style={styles.text}>{row.author?.username ?? 'Anonim yazar'}</Text>
            {row.trophy && <View style={[styles.row, { alignItems: 'center' }]}><WorkshopAwardIcon trophy={row.trophy}/>
              <Text style={[styles.text, { flexShrink: 1 }]}>{trophyLabel[row.trophy]}</Text></View>}
            {row.ref && <Button secondary title="Metni oku" onPress={() => router.push(officialMobilePath(id, row.ref))}/>}
          </>}
        </View>)}
      </ResultPanel>)}
    </>}
  </Page>;
}
