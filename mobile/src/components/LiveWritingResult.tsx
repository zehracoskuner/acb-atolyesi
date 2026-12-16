import { useRef, useState, type PropsWithChildren, type ReactNode, type RefObject } from 'react';
import { Clipboard, Platform, Pressable, StyleSheet, Text, View, type ScrollView, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Polygon, Text as SvgText } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { Button, Chip, Field, TextAction, fonts, useUI } from '../ui';
import { meetupBetaChoices, meetupBetaQuestions, type MeetupBetaAnswers } from '../../../shared/liveWritingOrganization.js';
import { FocusedScrollView, KeyboardViewport } from './KeyboardViewport';
import Disclosure from './ResultDisclosure';
import { reviewReportReasons } from '../../../shared/liveWritingEvaluationScreen';
import {
  feedbackGroups, feedbackIn, limitedFeedbackNote, limitedScoreNote, radarAxes, radarLevels, radarPoint, radarShape,
  competitionNumber, placementTitle, readerScoreNote, resultCompactStats, resultDate, resultGreeting, resultName, resultNumber, resultScoreMax,
  resultValue, strengthNote, trophyLabel,
  type PersonalResult, type PersonalResultApi, type ReadyPersonalResult, type ResultFeedback as Feedback,
} from '../../../shared/liveWritingPersonalResult';
import type { LiveWritingDevelopment } from '../../../shared/liveWritingPrivacy.js';

type ResultActions = { result: ReadyPersonalResult; api: PersonalResultApi; allowed: () => boolean };

export function ResultLayout({ children, background, themed, scrim, navigation, identity, scrollRef }: PropsWithChildren<{
  background?: ReactNode; themed?: boolean; scrim?: { light: number; dark: number }; navigation?: ReactNode; identity?: ReactNode;
  scrollRef?: RefObject<ScrollView | null>;
}>) {
  const { colors, dark } = useUI();
  const { top } = useSafeAreaInsets();
  return <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'bottom', 'left', 'right']}>
    <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {background}
    </View>
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, {
      backgroundColor: colors.background, opacity: themed ? (dark ? scrim?.dark : scrim?.light) ?? .46 : 1,
    }]}/>
    <KeyboardViewport androidWindowTop={top}>
      <FocusedScrollView scrollRef={scrollRef} keyboardShouldPersistTaps="handled" keyboardRevealInset={16} contentContainerStyle={{
        width: '100%', maxWidth: 620, alignSelf: 'center', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 26, gap: 12,
      }}>
        {navigation}
        {themed && identity ? <ResultPanel>{identity}</ResultPanel> : identity}
        {children}
      </FocusedScrollView>
    </KeyboardViewport>
  </SafeAreaView>;
}

export function ResultPanel({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const { colors } = useUI();
  return <View style={[{ padding: 16, gap: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface }, style]}>{children}</View>;
}
export function ResultHeading({ children }: PropsWithChildren) {
  const { styles } = useUI();
  return <Text accessibilityRole="header" style={styles.heading}>{children}</Text>;
}
function Notice({ children }: PropsWithChildren) {
  const { colors, styles } = useUI();
  return <View style={{ padding: 10, borderLeftWidth: 2, borderLeftColor: colors.accent, backgroundColor: colors.selectedSurface }}>
    <Text accessibilityLiveRegion="polite" style={styles.text}>{children}</Text>
  </View>;
}

export function ResultIdentity({ result, readFeedback }: { result: PersonalResult; readFeedback: () => void }) {
  const { styles, colors } = useUI();
  const { event } = result;
  const contest = event.organizationKind === 'contest';
  const series = resultName(event);
  return <View style={{ paddingVertical: 10, gap: 8, borderBottomWidth: 1, borderColor: colors.border }}>
    <Text style={styles.muted}>{(contest || event.name !== series) && `${series} · `}{contest ? competitionNumber(event) : resultNumber(event)}{event.beta && ' · Beta'}</Text>
    <Text accessibilityRole="header" style={[styles.title, { fontSize: 25, lineHeight: 32 }]}>{contest ? resultGreeting(result) : event.name}</Text>
    <Text style={styles.muted}>{contest && event.name !== series && `${event.name} · `}
      {resultDate(event.startsAt, event.timeZone)}{event.sessionNumber && event.sessionNumber > 1 ? ` · Oturum ${event.sessionNumber}` : ''}
    </Text>
    {result.state === 'ready' && <>
      <Text style={styles.text}>{resultCompactStats(result)}</Text>
      {!!result.feedback.length && <TextAction title="Yorumları oku" icon="arrow-down-outline" onPress={readFeedback}/>}
    </>}
    {result.state === 'ready' && result.updated && <Notice>
      Kişisel sonucun güncellendi. Yönetici, değerlendirme kayıtlarını yeniden inceleyip bu sürümü yayımladı.
    </Notice>}
  </View>;
}

export function ResultStatistics({ result }: { result: ReadyPersonalResult }) {
  const { styles } = useUI();
  return <ResultPanel>
    <Disclosure title="Okuma, değerlendirme ve egzersiz">
      <Text style={styles.text}>{resultValue(result.activity.read)} metin okudun, {resultValue(result.activity.feedbackGiven)} yazılı geri bildirim verdin.</Text>
      {result.activity.lateReceived > 0 && <Text style={styles.muted}>{resultValue(result.activity.lateReceived)} geç yorum aldın. Geç yorumlar puan hesabının dışındadır.</Text>}
      {result.exercise && <><Text style={styles.text}>{result.exercise.title}</Text>
        <Text style={styles.prose}>{result.exercise.prompt}</Text>
        {!!result.exercise.constraints && <Text style={styles.muted}>{result.exercise.constraints}</Text>}
      </>}
    </Disclosure>
  </ResultPanel>;
}

export function ResultManuscript({ result, api, allowed, openNote }: ResultActions & { openNote: (id: string) => void }) {
  const { styles } = useUI();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function copy() {
    try {
      if (Platform.OS === 'web') await navigator.clipboard.writeText(result.text);
      else Clipboard.setString(result.text);
      setNotice('Orijinal metin kopyalandı.');
    } catch { setNotice('Metni seçip cihazının kopyalama komutunu kullanabilirsin.'); }
  }
  async function note() {
    if (pending.current || !allowed()) return;
    pending.current = true; setBusy(true);
    try { const receipt = await api.note(); if (allowed()) openNote(receipt.noteId); }
    catch { setNotice('Çalışma kopyası açılamadı. Yeniden deneyebilirsin.'); }
    finally { pending.current = false; setBusy(false); }
  }
  return <ResultPanel style={{ paddingHorizontal: 12 }}><ResultHeading>Teslim ettiğin metin</ResultHeading>
    <Text selectable style={styles.prose}>{result.text}</Text>
    <Button secondary title="Metni kopyala" icon="copy-outline" onPress={() => void copy()}/>
    <Text style={styles.muted}>Bir sonraki taslağı Not Defteri’nde düzenleyebilirsin.</Text>
    <Button title="Metnim üzerinde çalışmaya devam et" icon="create-outline" busy={busy} onPress={() => void note()}/>
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.muted}>{notice}</Text>}
  </ResultPanel>;
}

function Report({ row, api, allowed, refresh }: { row: Feedback; api: PersonalResultApi; allowed: () => boolean; refresh: () => void }) {
  const { styles } = useUI();
  const [reason, setReason] = useState<keyof typeof reviewReportReasons>();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  async function submit() {
    if (!reason || busy || !allowed()) return;
    setBusy(true); setError('');
    try { await api.report(row, reason); if (allowed()) { setSent(true); refresh(); } }
    catch { if (allowed()) { setError('Bildirim kaydedilemedi. Güncel yorumları kontrol edip tekrar dene.'); refresh(); } }
    finally { setBusy(false); }
  }
  return sent || row.reported ? <Text accessibilityLiveRegion="polite" style={styles.muted}>Yorum bildirildi</Text> :
    <Disclosure title="Yorumu bildir">
      <Text style={styles.muted}>Bildirim nedeni</Text>
      {(Object.keys(reviewReportReasons) as (keyof typeof reviewReportReasons)[]).map(key =>
        <ResultCheck key={key} label={reviewReportReasons[key]} selected={key === reason} disabled={busy} onPress={() => setReason(key)} radio/>)}
      <Button secondary title="Yönetime bildir" disabled={!reason} busy={busy} onPress={() => void submit()}/>
      {!!error && <Text accessibilityRole="alert" style={styles.muted}>{error}</Text>}
    </Disclosure>;
}

export function ResultFeedback({ result, api, allowed, refresh }: ResultActions & { refresh: () => void }) {
  const { styles, colors } = useUI();
  return <ResultPanel><ResultHeading>Okurlarından</ResultHeading>
    {!result.feedback.length && <Text style={styles.muted}>Bu {result.competition ? 'yarışmada' : 'buluşmada'} görüntülenebilir bir yazılı yorum bulunmuyor.</Text>}
    {feedbackGroups.map(group => {
      const rows = feedbackIn(result, group.id);
      return rows.length ? <View key={group.id} style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={[styles.text, { fontFamily: fonts.semibold }]}>{group.label}</Text>
        {rows.map(row => <View key={`${row.id}:${row.kind}`} style={{ borderLeftWidth: 2, borderLeftColor: colors.border,
          backgroundColor: colors.background, paddingHorizontal: 12, paddingTop: 9, gap: 5 }}>
          <Text style={styles.muted}>{row.reviewer?.username ?? 'Anonim okur'}{row.kind === 'late' && ' · Geç geri bildirim'}</Text>
          {row.text.length > 280 ? <Disclosure title="Uzun yorumu oku"><Text selectable style={styles.text}>{row.text}</Text></Disclosure> :
            <Text selectable style={styles.text}>{row.text}</Text>}
          <Report row={row} api={api} allowed={allowed} refresh={refresh}/>
        </View>)}
      </View> : null;
    })}
  </ResultPanel>;
}

const labelPositions = { exercise_fit: [142, 15], originality: [223, 108], style: [142, 201], reader_impact: [61, 108] } as const;
export function ResultRadar({ radar, color }: { radar: LiveWritingDevelopment['radar']; color?: string }) {
  const { styles, colors } = useUI();
  const axes = radarAxes(radar);
  const accent = color ?? colors.accent;
  if (axes.length !== 4) return null;
  return <View style={{ gap: 6 }}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden
      style={{ width: '100%', maxWidth: 284, alignSelf: 'center' }}>
      <Svg viewBox="0 0 284 210" width="100%" height={200}>
        {radarLevels.map(level => <Polygon key={level} fill="none" stroke={colors.border} points={radarShape(axes.map(() => level))}/>)}
        {axes.map((axis, index) => {
          const [x, y] = radarPoint(index, 5);
          return <Line key={axis.id} x1={142} y1={104} x2={x} y2={y} stroke={colors.border}/>;
        })}
        <Polygon points={radarShape(axes.map(axis => axis.score))} stroke={accent} strokeWidth={2} fill={accent} fillOpacity={.18}/>
        {axes.map((axis, index) => {
          const [labelX, labelY] = labelPositions[axis.id];
          return <SvgText key={axis.id} x={labelX} y={labelY} textAnchor={index === 1 ? 'start' : index === 3 ? 'end' : 'middle'}
            fontFamily={fonts.body} fontSize={13} fill={colors.textPrimary}>{axis.short}</SvgText>;
        })}
        {axes.map((axis, index) => {
          const [x, y] = radarPoint(index, axis.score);
          return <Circle key={axis.id} cx={x} cy={y} r={3} fill={accent}/>;
        })}
        {radarLevels.map(level => <SvgText key={level} x={149} y={radarPoint(0, level)[1] + 3}
          fontFamily={fonts.body} fontSize={10} fill={colors.textSecondary}>{level}</SvgText>)}
      </Svg>
    </View>
    {axes.map(axis => <Text key={axis.id} style={styles.text}>{axis.label} · {resultValue(axis.score)} / 5</Text>)}
  </View>;
}

export function ResultScores({ result }: { result: ReadyPersonalResult }) {
  const { styles } = useUI();
  if (!result.development.scored) return <><Text style={styles.muted}>Bu buluşmada puanlama yapılmadı.</Text>
    {result.development.insufficient && <Notice>{limitedFeedbackNote(result.evaluation.reviewCount)}</Notice>}</>;
  const { reviewCount, averageScore } = result.evaluation;
  const strength = strengthNote(result);
  const placement = result.competition && placementTitle(result.competition);
  return <ResultPanel>
    {result.development.insufficient && <Notice>{limitedScoreNote(reviewCount)}</Notice>}
    <Disclosure title="Ayrıntılı değerlendirmem">
      {averageScore != null && <Text style={styles.text}>{resultValue(averageScore)} / {result.evaluation.scoreMax ?? resultScoreMax} · {resultValue(reviewCount)} geçerli değerlendirme</Text>}
      {!!placement && <Text style={styles.text}>{placement}</Text>}
      <ResultRadar radar={result.development.radar}/>
      {!!strength && <Text style={styles.text}>{strength}</Text>}
      <Text style={styles.muted}>{readerScoreNote(result.event)}</Text>
    </Disclosure>
  </ResultPanel>;
}

export function ResultCheck({ label, selected, disabled, radio, onPress }: {
  label: string; selected: boolean; disabled: boolean; radio?: boolean; onPress: () => void;
}) {
  const { colors, styles } = useUI();
  return <Pressable accessibilityRole={radio ? 'radio' : 'checkbox'} aria-checked={selected} accessibilityState={{ checked: selected, disabled }}
    disabled={disabled} onPress={onPress} style={{ minHeight: 44, gap: 9, flexDirection: 'row', alignItems: 'center' }}>
    <Text aria-hidden style={{ fontSize: 19, color: colors.accent }}>{selected ? '✓' : '○'}</Text>
    <Text style={[styles.text, { flexShrink: 1 }]}>{label}</Text>
  </Pressable>;
}

export function ContestTrophy({ trophy, title }: { trophy: keyof typeof trophyLabel; title: string }) {
  const { colors, styles } = useUI();
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, backgroundColor: colors.surfaceSecondary, borderRadius: 8 }}>
    <Ionicons name="trophy-outline" size={25} color={trophy === 'silver' ? colors.textSecondary : colors.accent} accessible={false}/>
    <View style={{ flex: 1 }}><Text style={[styles.text, { fontFamily: fonts.semibold }]}>{title}</Text>
      <Text style={styles.muted}>{trophyLabel[trophy]}</Text></View>
  </View>;
}

export function ResultBetaFeedback({ result, api, allowed }: ResultActions) {
  const { styles } = useUI();
  const [message, setMessage] = useState('');
  const [answers, setAnswers] = useState<MeetupBetaAnswers>({});
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (busy || (!message.trim() && !Object.keys(answers).length) || !allowed()) return;
    setBusy(true); setStatus('');
    try { await api.betaFeedback(message, result.event, answers); setStatus('Beta yanıtların atölye ekibine iletildi.'); }
    catch { setStatus('Mesaj iletilemedi. Yeniden deneyebilirsin.'); }
    finally { setBusy(false); }
  }
  return <ResultPanel><Disclosure title="Beta deneyimini anlat">
    {(Object.keys(meetupBetaQuestions) as (keyof MeetupBetaAnswers)[]).map(key => <View key={key}>
      <Text style={styles.text}>{meetupBetaQuestions[key]}</Text>
      <View style={styles.row}>{(Object.keys(meetupBetaChoices) as (keyof typeof meetupBetaChoices)[]).map(value =>
        <Chip key={value} title={meetupBetaChoices[value]} selected={answers[key] === value} onPress={() => {
          if (busy) return;
          const next = { ...answers };
          if (next[key] === value) delete next[key];
          else next[key] = value;
          setAnswers(next);
        }}/>)}</View>
    </View>)}
    <Field label="Teknik sorun veya ek önerin var mı?" multiline value={message} maxLength={500}
      editable={!busy} onChangeText={setMessage}/>
    <Button secondary title="Atölye ekibine gönder" disabled={!message.trim() && !Object.keys(answers).length} busy={busy} onPress={() => void submit()}/>
    {!!status && <Text accessibilityLiveRegion="polite" style={styles.muted}>{status}</Text>}
  </Disclosure></ResultPanel>;
}
