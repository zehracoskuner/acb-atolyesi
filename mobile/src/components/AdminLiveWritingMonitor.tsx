import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { AppState, Text, View } from 'react-native';
import { formatLiveRemaining, isCurrentLiveSample, liveActionLabels, liveRemaining, liveServerClock, liveStatLabels, liveWritingStages, pollLiveWriting,
  type LiveActionName, type LiveAdminRoom } from '../../../shared/liveWriting.js';
import { liveEventDate } from '../../../shared/liveWritingAdmin';
import { ApiError, api } from '../api';
import { Button, ErrorBox, Field, SectionHeading, fonts, useUI } from '../ui';
import { AdminRefresh, useAdminAction } from './AdminShared';
import { mobileLiveEventsPath } from './AdminLiveWritingForms';

const dateLabels = { writingStartedAt: 'Gerçek başlangıç', writingEndsAt: 'Yazma bitişi', submissionEndsAt: 'Teslim toleransı bitişi',
  pausedAt: 'Duraklatıldı', finalizedAt: 'Teslimler kesinleşti', lastDraftAt: 'Son sunucu taslak kaydı' } as const;

export default function AdminLiveWritingMonitor({ id, statusLabels, changed, onPoolReady }: {
  id: string; statusLabels: Record<string, string>; changed: () => void; onPoolReady?: () => void;
}) {
  const { styles, colors } = useUI();
  const path = `${mobileLiveEventsPath}/${id}/live`;
  const [sample, setSample] = useState<{ value: LiveAdminRoom; clock: () => number }>();
  const [remaining, setRemaining] = useState<number | null>(null);
  const [networkError, setNetworkError] = useState<unknown>();
  const [action, setAction] = useState<LiveActionName>();
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  const save = useAdminAction();
  const refresh = useRef<() => Promise<void>>(undefined);
  const previous = useRef<LiveAdminRoom>(undefined);
  const receive = useCallback((value: LiveAdminRoom) => {
    if (!isCurrentLiveSample(value, previous.current)) return;
    if (value.finalizedAt && !previous.current?.finalizedAt) onPoolReady?.();
    previous.current = value;
    setSample({ value, clock: liveServerClock(value.serverTime) });
    setNetworkError(undefined);
  }, [onPoolReady]);

  useFocusEffect(useCallback(() => {
    const poll = pollLiveWriting(() => api<LiveAdminRoom>(path), receive, setNetworkError, value =>
      !value || (value.enabled && !value.finalizedAt && (value.status === 'approved' || liveWritingStages.includes(value.status))));
    refresh.current = poll.refresh;
    const app = AppState.addEventListener('change', state => { if (state === 'active') void poll.refresh(); else poll.pause(); });
    void poll.refresh();
    return () => { poll.pause(); app.remove(); refresh.current = undefined; };
  }, [path, receive]));

  useEffect(() => {
    if (!sample) return;
    const tick = () => setRemaining(liveRemaining(sample.value, sample.clock()));
    tick();
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, [sample]);

  const room = sample?.value;
  const extra = Number(minutes);
  async function apply() {
    if (!action || !room?.actions.includes(action)) return;
    try {
      receive(await api<LiveAdminRoom>(path, 'PATCH', { action, revision: room.revision, reason,
        ...(action === 'extend' && { minutes: extra }),
        ...(action === 'start_mode' && { startMode: room.mode === 'manual' ? 'automatic' : 'manual' }),
      }));
      setAction(undefined);
      changed();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) void refresh.current?.();
      throw error;
    }
  }

  return <View style={styles.card}>
    <SectionHeading title="Canlı takip" detail={room && `${statusLabels[room.status]} · ${room.mode === 'manual' ? 'Manuel başlangıç' : 'Otomatik başlangıç'}`}/>
    <AdminRefresh onPress={() => void refresh.current?.()} busy={!room && !networkError}/>
    <ErrorBox error={networkError}/>
    {room && <>
      {!room.enabled && <Text style={styles.muted}>Bu ortamda canlı yazı erişimi kapalı.</Text>}
      {room.finalizedAt && <Text style={styles.text}>Teslim havuzu kesinleşti</Text>}
      {room.rankingDisabled && <Text style={styles.text}>Puanlamasız etkinlik</Text>}
      <Text style={styles.muted}>Ortak başlangıç · {liveEventDate(room.startsAt, room.timeZone)} · {room.exerciseRevealed ? 'Egzersiz açıklandı' : 'Egzersiz bekliyor'}</Text>
      <View style={[styles.row, { alignItems: 'stretch' }]}>{[
        ['Yazma süresi', `${room.writingMinutes} dk${room.extendedMinutes ? ` + ${room.extendedMinutes} dk` : ''}`],
        [room.status === 'submission' ? 'Teslim toleransında kalan' : 'Kalan ortak süre', formatLiveRemaining(remaining)],
        ...(Object.keys(liveStatLabels) as (keyof typeof liveStatLabels)[]).map(key => [liveStatLabels[key], room.stats[key]]),
      ].map(([label, value]) => <View key={label} style={{ flexBasis: '44%', flexGrow: 1, backgroundColor: colors.soft, padding: 10, borderRadius: 8 }}>
        <Text style={[styles.text, { fontFamily: fonts.semibold }]}>{value}</Text><Text style={styles.muted}>{label}</Text>
      </View>)}</View>
      {(Object.keys(dateLabels) as (keyof typeof dateLabels)[]).map(key => {
        const value = room[key];
        return value ? <Text style={styles.muted} key={key}>{dateLabels[key]} · {liveEventDate(value, room.timeZone)}</Text> : null;
      })}
      <View style={styles.row}>{room.actions.map(key => <Button key={key} secondary disabled={save.busy || Boolean(networkError)}
        title={key === 'start_mode' ? (room.mode === 'manual' ? 'Otomatik başlangıca geç' : 'Manuel başlangıca geç') : liveActionLabels[key]}
        onPress={() => { setAction(key); setReason(''); }}/>)}</View>
      {action && <>
        <SectionHeading title={liveActionLabels[action]}/>
        {action === 'extend' && <Field label="Ek süre (dakika)" keyboardType="number-pad" value={minutes} onChangeText={setMinutes}/>}
        <Field label="İşlem gerekçesi" value={reason} multiline maxLength={500} onChangeText={setReason} editable={!save.busy}/>
        <ErrorBox error={save.error}/>
        <View style={styles.row}>
          <Button title="Vazgeç" secondary disabled={save.busy} onPress={() => setAction(undefined)}/>
          <Button title="Onayla" busy={save.busy} disabled={!reason.trim() || !room.actions.includes(action) ||
            (action === 'extend' && (!Number.isInteger(extra) || extra < 1 || extra + room.extendedMinutes > 180))}
            onPress={() => void save.run(apply)}/>
        </View>
      </>}
    </>}
  </View>;
}
