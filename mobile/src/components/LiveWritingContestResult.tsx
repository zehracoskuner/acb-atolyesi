import { useState } from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { competitionAwardStatus, placementTitle, type CompetitionResult, type PersonalResultApi,
  type ReadyPersonalResult } from '../../../shared/liveWritingPersonalResult';
import type { LiveWritingAchievement, LiveWritingAchievementPreferences } from '../../../shared/liveWritingPrivacy.js';
import { officialMobilePath } from '../../../shared/liveWritingPublication';
import { ContestTrophy, ResultCheck, ResultHeading, ResultPanel } from './LiveWritingResult';
import Disclosure from './ResultDisclosure';
import { Button, fonts, useUI } from '../ui';

type Actions = { api: PersonalResultApi; allowed: () => boolean; refresh: () => void };

export function ContestCelebration({ competition }: { competition?: CompetitionResult }) {
  const { styles, colors } = useUI();
  if (!competition?.awards.length) return null;
  const trophies = competition.awards.filter(row => 'trophy' in row);
  const criteria = competition.awards.filter(row => 'criterion' in row);
  return <ResultPanel><ResultHeading>Yarışmadaki başarıların</ResultHeading>
    {trophies.map(row => <ContestTrophy key={row.id} trophy={row.trophy} title={row.title}/>)}
    {trophies.length > 0 && !!placementTitle(competition) && <Text style={styles.muted}>{placementTitle(competition)}</Text>}
    {criteria.map(row => <View key={row.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Ionicons name="ribbon-outline" size={18} color={colors.accent} accessible={false}/>
      <Text style={[styles.text, { flex: 1 }]}>{row.title}</Text>
    </View>)}
  </ResultPanel>;
}

export function ContestPublication({ competition, id, api, allowed, refresh }: Actions & { competition: CompetitionResult; id: string }) {
  const { styles } = useUI();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function withdraw() {
    if (busy || !allowed()) return;
    setBusy(true); setError('');
    try { await api.withdrawPublication(); if (allowed()) refresh(); }
    catch (failure) { if (allowed()) setError(failure instanceof Error ? failure.message : 'Yayım izni güncellenemedi.'); }
    finally { setBusy(false); }
  }
  return <ResultPanel><ResultHeading>Yarışma sonucu</ResultHeading>
    <Text style={styles.text}>{competitionAwardStatus[competition.awardState]}</Text>
    {competition.publicPublished && <Button secondary title="Resmî yarışma sonuçlarını aç" onPress={() => router.push(officialMobilePath(id))}/>}
    {competition.awardsChanged && <Text style={styles.muted}>Önceki sürümdeki bazı başarılar güncel sonuçta geçerliliğini yitirdi.</Text>}
    <Disclosure title="Resmî yayım">
      <Text style={styles.text}>{competition.publicPublished ? 'Herkese açık yarışma sonuçları yayımlandı.' : 'Güncel resmî sonuç yayımı bekleniyor.'}</Text>
      <Text style={styles.muted}>{competition.publicationAllowed ? 'Metnin için resmî yayım iznin açık.' : 'Metnin için resmî yayım iznin kapalı.'}</Text>
      {competition.publicationAllowed && <Button secondary title="Resmî metin yayım iznimi geri çek" busy={busy} onPress={() => void withdraw()}/>}
      {!!error && <Text accessibilityRole="alert" style={styles.muted}>{error}</Text>}
    </Disclosure>
  </ResultPanel>;
}

export function ContestProfilePreferences({ result, api, allowed, refresh }: Actions & { result: ReadyPersonalResult }) {
  const { styles, colors } = useUI();
  const { competition } = result;
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!competition?.awards.length || competition.maxPinned == null) return null;
  const textAward = competition.awards.find(award => award.preferences.shareText) ?? competition.awards.find(award => 'trophy' in award) ?? competition.awards[0]!;
  const sharingText = competition.awards.some(award => award.preferences.shareText);
  async function update(award: LiveWritingAchievement, key: keyof LiveWritingAchievementPreferences, next = !award.preferences[key]) {
    if (busy || !allowed()) return;
    setBusy(true); setMessage('');
    try {
      await api.updateAward(award.id, result.version, { [key]: next }, acknowledged);
      if (allowed()) { setMessage('Profil tercihin kaydedildi.'); refresh(); }
    } catch (error) {
      if (allowed()) {
        setMessage(error instanceof Error ? error.message : 'Profil tercihi kaydedilemedi.');
        if ([404, 409].includes((error as { status: number }).status)) refresh();
      }
    } finally { setBusy(false); }
  }
  return <ResultPanel><Disclosure title="Profilinde neler görünsün?">
    <Text style={styles.muted}>{competition.anonymous ? competition.identityLinkNotice : 'Buradaki tercihler profilindeki görünürlüğü yönetir.'}</Text>
    <ResultCheck label="Profilde yayımlamayı onaylıyorum" selected={acknowledged} disabled={busy} onPress={() => setAcknowledged(!acknowledged)}/>
    <ResultCheck label="Yarışmada yazdığım metin profilimde görünsün" selected={sharingText}
      disabled={busy || (!acknowledged && !sharingText)} onPress={() => void update(textAward, 'shareText', !sharingText)}/>
    {competition.awards.map(award => <View key={award.id} style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
      <Text accessibilityRole="header" style={[styles.text, { fontFamily: fonts.semibold }]}>{award.title}</Text>
      {([
        ['showAward', 'trophy' in award ? 'Kupam profilimde görünsün' : 'Başarım profilimde görünsün', !acknowledged],
        ['pinned', 'trophy' in award ? 'Kupamı profilimde öne çıkar' : 'Başarımı profilimde öne çıkar', !award.preferences.showAward],
      ] as const).map(([key, label, cannotEnable]) => <ResultCheck key={key} label={label} selected={award.preferences[key]}
        disabled={busy || (cannotEnable && !award.preferences[key])} onPress={() => void update(award, key)}/>)}
    </View>)}
    <Text style={styles.muted}>Profilinde en fazla {competition.maxPinned} görünür başarıyı öne çıkarabilirsin.</Text>
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.text}>{message}</Text>}
  </Disclosure></ResultPanel>;
}
