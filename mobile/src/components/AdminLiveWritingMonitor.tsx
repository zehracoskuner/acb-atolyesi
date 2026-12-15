import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { AppState, Text, View } from 'react-native';
import { formatLiveRemaining, isCurrentLiveSample, liveActionLabels, liveRemaining, liveServerClock, liveStatLabels, liveWritingStages, pollLiveWriting,
  type LiveActionName, type LiveAdminRoom } from '../../../shared/liveWriting.js';
import { liveEventDate } from '../../../shared/liveWritingAdmin';
import { ApiError, api } from '../api';
import { Button, ErrorBox, Field, SectionHeading, TextAction, fonts, useUI } from '../ui';
import { AdminRefresh, useAdminAction } from './AdminShared';
import { mobileLiveEventsPath } from './AdminLiveWritingForms';

const dateLabels = { writingStartedAt: 'Gerçek başlangıç', writingEndsAt: 'Yazma bitişi', submissionEndsAt: 'Teslim toleransı bitişi',
  pausedAt: 'Duraklatıldı', finalizedAt: 'Teslimler kesinleşti', lastDraftAt: 'Son sunucu taslak kaydı' } as const;

export default function AdminLiveWritingMonitor({ id, statusLabels, changed, eventStatus, automatic = false, showOptions = true, showSummary = true, openOptions }: {
  id: string; statusLabels: Record<string, string>; changed: () => void; eventStatus: string;
  automatic?: boolean; showOptions?: boolean; showSummary?: boolean; openOptions: () => void;
}) {
  const { styles, colors } = useUI();
  const path = `${mobileLiveEventsPath}/${id}/live`;
  const [sample, setSample] = useState<{ value: LiveAdminRoom; clock: () => number }>();
  const [remaining, setRemaining] = useState<number | null>(null);
  const [networkError, setNetworkError] = useState<unknown>();
  const [action, setAction] = useState<LiveActionName>();
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [showStats, setShowStats] = useState(false);
  const save = useAdminAction();
  const announce = useAdminAction();
  const [announcement, setAnnouncement] = useState('');
  const [sentTo, setSentTo] = useState<number>();
  const announcementId = useRef<string>(undefined);
  const refresh = useRef<() => Promise<void>>(undefined);
  const previous = useRef<LiveAdminRoom>(undefined);
  const lastStatus = useRef(eventStatus);
  const changedRef = useRef(changed);
  useEffect(() => { changedRef.current = changed; }, [changed]);
  const receive = useCallback((value: LiveAdminRoom) => {
    if (!isCurrentLiveSample(value, previous.current)) return;
    if (value.status !== lastStatus.current) {
      lastStatus.current = value.status;
      changedRef.current();
    }
    previous.current = value;
    setSample({ value, clock: liveServerClock(value.serverTime) });
    setNetworkError(undefined);
  }, []);

  useFocusEffect(useCallback(() => {
    const poll = pollLiveWriting(() => api<LiveAdminRoom>(path), receive, setNetworkError, value =>
      !value || (value.enabled && (value.status === 'approved' || liveWritingStages.includes(value.status) ||
        (automatic && value.status === 'reviewing'))));
    refresh.current = poll.refresh;
    const app = AppState.addEventListener('change', state => { if (state === 'active') void poll.refresh(); else poll.pause(); });
    void poll.refresh();
    return () => { poll.pause(); app.remove(); refresh.current = undefined; };
  }, [automatic, path, receive]));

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

  if (!showOptions) {
    if (!showSummary || !room?.enabled) return null;
    const manualStart = room.mode === 'manual' && room.actions.includes('start');
    if (!liveWritingStages.includes(room.status) && !manualStart && !room.canAnnounceToLobby) return null;
    return <View style={styles.row}>
      <Text style={styles.muted}>{room.canAnnounceToLobby ? `${room.stats.inWaitingRoom ?? 0} kişi bekleme odasında` : `${room.stats.roomEntered} kişi odaya girdi`}
        {remaining != null && ` · Kalan süre ${formatLiveRemaining(remaining)}`}</Text>
      <Button secondary title={manualStart ? 'Etkinliği başlat' : room.canAnnounceToLobby ? 'Bekleme odası' : 'Canlı oturum'} onPress={() => {
        if (manualStart) { setAction('start'); setReason(''); }
        openOptions();
      }}/>
    </View>;
  }

  return <View style={styles.card}>
    <SectionHeading title={room ? statusLabels[room.status] ?? 'Canlı oturum' : 'Canlı takip'}
      detail={room && (room.mode === 'manual' ? 'Manuel başlangıç' : 'Otomatik başlangıç')}/>
    {!!networkError && <AdminRefresh onPress={() => void refresh.current?.()}/>}
    <ErrorBox error={networkError}/>
    {room && <>
      {room.canAnnounceToLobby && <View style={styles.card}>
        <Text style={styles.text}>{room.stats.inWaitingRoom ?? 0} kişi bekleme odasında</Text>
        {room.lobbyAnnouncement && <Text style={styles.muted}>Son duyuru · {room.lobbyAnnouncement.message}</Text>}
        <Field label="Bekleme odasına duyuru" value={announcement} maxLength={600} multiline editable={!announce.busy}
          onChangeText={text => { setAnnouncement(text); setSentTo(undefined); announcementId.current = undefined; }}/>
        <Button title="Duyuruyu gönder" busy={announce.busy} disabled={!announcement.trim()} onPress={() => void announce.run(async () => {
          announcementId.current ??= randomUUID();
          const { count } = await api<{count:number}>(`${mobileLiveEventsPath}/${id}/lobby-announcement`, 'POST', {
            message:announcement, requestId:announcementId.current,
          });
          setAnnouncement(''); setSentTo(count); announcementId.current = undefined;
          void refresh.current?.();
        })}/>
        {sentTo !== undefined && <Text accessibilityLiveRegion="polite" style={styles.muted}>{sentTo ? `Duyuru odaya eklendi. ${sentTo} kişiye bildirim gitti.` : 'Duyuru odaya eklendi.'}</Text>}
        <ErrorBox error={announce.error}/>
      </View>}
      {!room.enabled && <Text style={styles.muted}>Bu ortamda canlı yazı erişimi kapalı.</Text>}
      <Text style={styles.muted}>{room.stats.roomEntered} kişi odaya girdi{remaining != null && ` · Kalan süre ${formatLiveRemaining(remaining)}`}</Text>
      {!action && <View style={styles.row}>{room.actions.map(key => <Button key={key} secondary disabled={save.busy || Boolean(networkError)}
        title={key === 'start_mode' ? (room.mode === 'manual' ? 'Otomatik başlangıca geç' : 'Manuel başlangıca geç') : liveActionLabels[key]}
        onPress={() => { setAction(key); setReason(''); }}/>)}</View>}
      {action && <>
        <SectionHeading title={liveActionLabels[action]}/>
        {action === 'extend' && <Field label="Ek süre (dakika)" keyboardType="number-pad" value={minutes} onChangeText={setMinutes}/>}
        {!automatic && <Field label="İşlem gerekçesi" value={reason} multiline maxLength={500} onChangeText={setReason} editable={!save.busy}/>}
        <ErrorBox error={save.error}/>
        <View style={styles.row}>
          <Button title="Vazgeç" secondary disabled={save.busy} onPress={() => setAction(undefined)}/>
          <Button title="Onayla" busy={save.busy} disabled={(!automatic && !reason.trim()) || !room.actions.includes(action) ||
            (action === 'extend' && (!Number.isInteger(extra) || extra < 1 || extra + room.extendedMinutes > 180))}
            onPress={() => void save.run(apply)}/>
        </View>
      </>}
      {!action && <TextAction title={showStats ? 'Canlı verileri gizle' : 'Canlı verileri gör'} onPress={() => setShowStats(!showStats)}/>}
      {!action && showStats && <>
        <Text style={styles.muted}>Başlangıç · {liveEventDate(room.startsAt, room.timeZone)}</Text>
        {room.finalizedAt && <Text style={styles.text}>Teslimler kapandı</Text>}
        {room.rankingDisabled && <Text style={styles.text}>Puanlama kapalı</Text>}
        <View style={[styles.row, { alignItems: 'stretch' }]}>{[
          ['Yazma süresi', `${room.writingMinutes} dk${room.extendedMinutes ? ` + ${room.extendedMinutes} dk` : ''}`],
          ...(Object.keys(liveStatLabels) as (keyof typeof liveStatLabels)[]).map(key => [liveStatLabels[key], room.stats[key]]),
        ].map(([label, value]) => <View key={label} style={{ flexBasis: '44%', flexGrow: 1, backgroundColor: colors.soft, padding: 10, borderRadius: 8 }}>
          <Text style={[styles.text, { fontFamily: fonts.semibold }]}>{value}</Text><Text style={styles.muted}>{label}</Text>
        </View>)}</View>
        {(Object.keys(dateLabels) as (keyof typeof dateLabels)[]).map(key => {
          const value = room[key];
          return value ? <Text style={styles.muted} key={key}>{dateLabels[key]} · {liveEventDate(value, room.timeZone)}</Text> : null;
        })}
      </>}
    </>}
  </View>;
}
