import { useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Text, View, type ScrollView } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { createResultLoader, resultRefreshMs, resultWaitingCopy, type ReadyPersonalResult,
  type ResultLoad } from '../../../shared/liveWritingPersonalResult';
import { workshopMobilePath } from '../../../shared/liveWritingLobby';
import { activeAccountId } from '../../src/api';
import { livePersonalResult } from '../../src/liveWriting';
import { useSession } from '../../src/session';
import { MemberGate } from '../../src/components/MemberGate';
import { ResultIdentity, ResultManuscript, ResultStatistics, ResultFeedback, ResultScores,
  ResultBetaFeedback, ResultPanel, ResultHeading } from '../../src/components/LiveWritingResult';
import { Button, TextAction, useUI } from '../../src/ui';
import { ContestCelebration, ContestProfilePreferences, ContestPublication } from '../../src/components/LiveWritingContestResult';
import LiveWritingResultAppearance from '../../src/components/LiveWritingResultAppearance';
import LiveWritingExport from '../../src/components/LiveWritingExport';

export default function WorkshopResultScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useSession().user?._id;
  return id ? <MemberGate title="Kişisel sonuç" returnTo={`/workshop-result/${encodeURIComponent(id)}`}>
    {account && <PersonalResult key={`${account}:${id}`} account={account} id={id}/>}
  </MemberGate> : null;
}

function PersonalResult({ account, id }: { account: string; id: string }) {
  const { styles } = useUI();
  const [load, setLoad] = useState<ResultLoad>({ loading: true });
  const focused = useRef(false);
  const scrollRef = useRef<ScrollView>(null);
  const feedbackOffset = useRef(0);
  const api = useMemo(() => livePersonalResult(id), [id]);
  const allowed = useCallback(() => focused.current && activeAccountId() === account &&
    !['background', 'inactive'].includes(AppState.currentState), [account]);
  const loader = useMemo(() => createResultLoader(api.read, id, allowed, setLoad), [api, id, allowed]);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    const wake = () => { if (allowed()) void loader.refresh(); else loader.clear(); };
    wake();
    const app = AppState.addEventListener('change', wake);
    const timer = setInterval(wake, resultRefreshMs);
    return () => { focused.current = false; app.remove(); clearInterval(timer); loader.clear(); };
  }, [allowed, loader]));
  const result = 'result' in load ? load.result : null;
  const waiting = result && result.state !== 'ready' ? resultWaitingCopy(result) : null;
  const refresh = () => void loader.refresh(true);
  const readFeedback = () => {
    scrollRef.current?.scrollTo({ y: Math.max(0, feedbackOffset.current - 8), animated: false });
    AccessibilityInfo.announceForAccessibility('Okurlarından');
  };
  const back = <TextAction title={result?.event.organizationKind === 'contest' ? '‹ Yarışmaya dön' : '‹ Buluşmaya dön'}
    onPress={() => router.replace(workshopMobilePath(id))}/>;
  return <LiveWritingResultAppearance account={account} event={result?.state === 'ready' ? result.event : null}
    scrollRef={scrollRef} navigation={back} identity={result && <ResultIdentity result={result} readFeedback={readFeedback}/>}>
    {themeId => <>
      {'loading' in load && <Text accessibilityLiveRegion="polite" style={styles.muted}>Kişisel sonuç doğrulanıyor…</Text>}
      {'error' in load && <ResultPanel><ResultHeading>Kişisel sonuç</ResultHeading>
        <Text accessibilityRole="alert" style={styles.text}>{load.error}</Text>
        <Button secondary title="Yeniden dene" onPress={refresh}/>
      </ResultPanel>}
      {waiting && result && <ResultPanel>
        <ResultHeading>{waiting[0]}</ResultHeading><Text style={styles.text}>{waiting[1]}</Text>
        {result.state === 'without_results' && <Button secondary title="Çalışmamı ve geri bildirimleri aç"
          onPress={() => router.push({ pathname:'/workshop-archive/[id]', params:{ id } })}/>}
        {result.hasRecovery && <Button secondary title="Kişisel kurtarma kopyalarını aç"
          onPress={() => router.push({ pathname: '/workshop-write/[id]', params: { id } })}/>}
        {['reviewing', 'preparing', 'awaiting_approval'].includes(result.state) &&
          <Button secondary title="Durumu yenile" onPress={refresh}/>}
      </ResultPanel>}
      {result?.state === 'ready' && <ResultContent key={result.version} result={result} api={api} allowed={allowed} refresh={refresh}
        setFeedbackOffset={offset => { feedbackOffset.current = offset; }}/>}
      <LiveWritingExport result={result?.state === 'ready' ? result : undefined} pageThemeId={themeId} api={api} allowed={allowed} refresh={refresh}/>
      {result?.state === 'ready' && <>
        {result.competition && <>
          <ContestPublication competition={result.competition} id={id} api={api} allowed={allowed} refresh={refresh}/>
          <ContestProfilePreferences result={result} api={api} allowed={allowed} refresh={refresh}/>
        </>}
        {result.event.beta && <ResultBetaFeedback result={result} api={api} allowed={allowed}/>}
      </>}
      </>}
    </LiveWritingResultAppearance>;
}

function ResultContent({ result, api, allowed, refresh, setFeedbackOffset }: {
  result: ReadyPersonalResult; setFeedbackOffset: (offset: number) => void;
    api: ReturnType<typeof livePersonalResult>; allowed: () => boolean; refresh: () => void;
}) {
    return <>
      <ContestCelebration competition={result.competition}/>
      <ResultManuscript result={result} api={api} allowed={allowed}
        openNote={note => router.push({ pathname: '/notes', params: { note } })}/>
      <View onLayout={event => setFeedbackOffset(event.nativeEvent.layout.y)}>
        <ResultFeedback result={result} api={api} allowed={allowed} refresh={refresh}/>
      </View>
      <ResultStatistics result={result}/>
      <ResultScores result={result}/>
  </>;
}
