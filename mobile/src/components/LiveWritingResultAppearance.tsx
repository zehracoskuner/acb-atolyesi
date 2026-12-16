import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AccessibilityInfo, AppState, Image, Platform, Pressable, StyleSheet, Switch, Text, View, type ScrollView } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { defaultResultAppearance, plainResultTheme, resolveResultTheme, resultAppearance, resultCoverFrame, resultMotionAllowed,
  resultTheme, resultThemes, type ResultAppearance, type ResultTheme } from '../../../shared/liveWritingResultThemes.js';
import type { ResultEvent } from '../../../shared/liveWritingPersonalResult';
import { activeAccountId } from '../api';
import { liveResultAppearance } from '../liveWriting';
import { resultThemeAssets } from '../resultThemeAssets.generated';
import { Button, TextAction, useUI } from '../ui';
import { ResultLayout } from './LiveWritingResult';
import ResultSheet from './ResultSheet';
import ResultThemePreview from './ResultThemePreview';
import ResultThemeMotion, { supportsResultMotion } from './ResultThemeMotion';

const selectable = resultThemes.filter(({ id }) => id === plainResultTheme || resultThemeAssets[id]?.mobile?.still != null);

export default function LiveWritingResultAppearance({ account, event, navigation, identity, scrollRef, children }: {
  account: string; event: ResultEvent | null; navigation: ReactNode; identity: ReactNode; scrollRef: RefObject<ScrollView | null>;
  children: (themeId: string) => ReactNode;
}) {
  const { colors } = useUI();
  const [appearance, setAppearance] = useState(defaultResultAppearance);
  const [themeOpen, setThemeOpen] = useState(false);
  const [verified, setVerified] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const enabled = !!event && selectable.length > 1;
  const options = selectable.filter(theme => !failed.includes(theme.id));
  const isCurrent = (ticket: number) => request.current === ticket && activeAccountId() === account;

  useEffect(() => {
    if (!enabled) return;
    const ticket = ++request.current;
    let active = true;
    void liveResultAppearance.read().then(value => {
      if (active && request.current === ticket && activeAccountId() === account) {
        setAppearance(resultAppearance(value));
        setVerified(true);
      }
    }, () => {});
    return () => { active = false; };
  }, [account, enabled]);

  async function update(changes: Partial<ResultAppearance>) {
    const ticket = ++request.current;
    setBusy(true);
    setError('');
    try {
      const value = await liveResultAppearance.update(changes);
      if (isCurrent(ticket)) { setAppearance(resultAppearance(value)); setVerified(true); }
    } catch {
      if (isCurrent(ticket)) setError('Görünüm tercihi kaydedilemedi. Tekrar deneyebilirsin.');
    } finally {
      if (activeAccountId() === account) setBusy(false);
    }
  }

  const id = enabled ? resolveResultTheme(appearance, event.resultThemeId, key => options.some(theme => theme.id === key)) : plainResultTheme;
  const theme = resultTheme(id);
  const assets = resultThemeAssets[id]?.mobile;
  const stillReady = assets?.still != null && loaded === assets.still;
  const background = assets?.still != null && theme?.focal && <Backdrop key={id} still={assets.still} motionAsset={assets.motion}
    focal={theme.focal.mobile} ready={stillReady} motion={verified && appearance.motion} onLoad={() => setLoaded(assets.still)}
    onError={() => { setLoaded(undefined); setFailed(current => [...current, id]); }}/>;
  const themeAvailable = enabled && options.length > 1;
  const actionStyle = { paddingHorizontal: 9, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface };
  const toolbar = <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
    <View style={actionStyle}>{navigation}</View>
    {themeAvailable && <View style={actionStyle}><TextAction title="Sonuç teması" onPress={() => setThemeOpen(true)}/></View>}
  </View>;
  return <ResultLayout background={background} themed={stillReady} scrim={theme?.scrim} navigation={toolbar} identity={identity} scrollRef={scrollRef}>
    {themeAvailable && themeOpen && <ResultSheet title="Sonuç teması" visible onClose={() => setThemeOpen(false)}>
      <Picker appearance={appearance} options={options} eventTheme={event.resultThemeId}
        motionAvailable={supportsResultMotion && assets?.motion != null} update={update} busy={busy} error={error}/>
    </ResultSheet>}
    {children(id)}
  </ResultLayout>;
}

function Picker({ appearance, options, eventTheme, motionAvailable, update, busy, error }: {
  appearance: ResultAppearance; options: ResultTheme[]; eventTheme?: string; motionAvailable: boolean;
  update: (changes: Partial<ResultAppearance>) => Promise<void>; busy: boolean; error: string;
}) {
  const { colors, styles } = useUI();
  const [draft, setDraft] = useState<string>();
  const saved = appearance.themeId ?? '';
  const visibleSaved = options.some(theme => theme.id === saved) ? saved : '';
  const selected = draft === '' || options.some(theme => theme.id === draft) ? draft ?? '' : visibleSaved;
  const preview = selected || (options.some(theme => theme.id === eventTheme) ? eventTheme! : plainResultTheme);
  return <>
    <View accessibilityRole="radiogroup" accessibilityLabel="Arka plan">
      {[{ id: '', name: 'Etkinlik varsayılanı' }, ...options].map(theme =>
        <ResultThemeOption key={theme.id} title={theme.name} selected={selected === theme.id} disabled={busy}
          onPress={() => setDraft(theme.id)}/>)}
    </View>
    <ResultThemePreview id={preview}/>
    <Button secondary title="Temayı uygula" disabled={busy || selected === saved} onPress={() => void update({ themeId: selected || null })}/>
    {motionAvailable && <View style={{ minHeight: 44, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      <Text style={[styles.text, { flexShrink: 1 }]}>Arka plan animasyonu</Text>
      <Switch accessibilityLabel="Arka plan animasyonu" disabled={busy} value={appearance.motion} thumbColor={colors.surface}
        onValueChange={motion => void update({ motion })}/>
    </View>}
    {!!error && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
  </>;
}

export function ResultThemeOption({ title, selected, disabled, onPress }: {
  title: string; selected: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { colors, styles } = useUI();
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }}
    disabled={disabled} onPress={onPress} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10,
      borderWidth: 1, borderColor: selected ? colors.accent : colors.border, borderRadius: 6, marginBottom: 4,
      backgroundColor: selected ? colors.selectedSurface : colors.surface }}>
    <Text style={styles.text}>{title}</Text>
  </Pressable>;
}

function Backdrop({ still, motionAsset, focal, ready, motion, onLoad, onError }: {
  still: number; motionAsset?: number; focal: [number, number]; ready: boolean; motion: boolean;
  onLoad: () => void; onError: () => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [source, setSource] = useState({ width: 0, height: 0 });
  const [active, setActive] = useState(false);
  const [reduced, setReduced] = useState(Platform.OS !== 'web');
  const hasMotion = supportsResultMotion && motionAsset != null;
  useFocusEffect(useCallback(() => {
    if (!hasMotion) return;
    const sync = () => setActive(!['background', 'inactive'].includes(AppState.currentState));
    sync();
    const subscription = AppState.addEventListener('change', sync);
    return () => { subscription.remove(); setActive(false); };
  }, [hasMotion]));
  useEffect(() => {
    if (!hasMotion || Platform.OS === 'web') return;
    let listening = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', value => { changed = true; setReduced(value); });
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (listening && !changed) setReduced(value); }, () => {});
    return () => { listening = false; subscription.remove(); };
  }, [hasMotion]);
  const frame = resultCoverFrame(size.width, size.height, source.width, source.height, focal);
  const play = resultMotionAllowed({ stillReady: ready, hasMotion, motion, active, reduced });
  return <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} onLayout={event => setSize(event.nativeEvent.layout)}>
    <Image source={still} resizeMode="cover" accessibilityIgnoresInvertColors
      style={[{ position: 'absolute' }, frame ?? { width: '100%', height: '100%' }, { opacity: ready ? 1 : 0 }]}
      onLoad={event => { if (event.nativeEvent.source) setSource(event.nativeEvent.source); onLoad(); }} onError={onError}/>
    {play && motionAsset != null && <ResultThemeMotion asset={motionAsset} focal={focal}/>}
  </View>;
}
