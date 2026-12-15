import { useCallback, useEffect, useRef, useState } from 'react';
import { adminGet, adminPatch, adminPost } from '../lib/api';
import { formatLiveRemaining, isCurrentLiveSample, liveActionLabels, liveAdminPath, liveRemaining, liveServerClock, liveStatLabels, liveWritingStages, pollLiveWriting } from '../../../shared/liveWriting.js';
import { liveEventDate } from '../../../shared/liveWritingAdmin';

export default function AdminLiveWritingMonitor({ id, statusLabels, changed, eventStatus, automatic = false, showOptions = true, openOptions }) {
  const path = `${liveAdminPath}/${id}/live`;
  const [sample, setSample] = useState(null);
  const [remaining, setRemaining] = useState(null);
  const [networkError, setNetworkError] = useState(null);
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [sendingAnnouncement, setSendingAnnouncement] = useState(false);
  const [announcementError, setAnnouncementError] = useState(null);
  const [sentTo, setSentTo] = useState(null);
  const announcementId = useRef(null);
  const refresh = useRef(null);
  const previous = useRef(null);
  const lastStatus = useRef(eventStatus);
  const saving = useRef(false);

  const receive = useCallback(value => {
    if (!isCurrentLiveSample(value, previous.current)) return;
    if (value.status !== lastStatus.current) {
      lastStatus.current = value.status;
      changed();
    }
    previous.current = value;
    setSample({ value, clock: liveServerClock(value.serverTime) });
    setNetworkError(null);
  }, [changed]);

  useEffect(() => {
    const poll = pollLiveWriting(() => adminGet(path, { timeoutMs: 15_000 }), receive, setNetworkError, value =>
      !value || (value.enabled && (value.status === 'approved' || liveWritingStages.includes(value.status) ||
        (automatic && value.status === 'reviewing'))));
    refresh.current = poll.refresh;
    const visibility = () => { if (document.hidden) poll.pause(); else void poll.refresh(); };
    document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => { poll.pause(); document.removeEventListener('visibilitychange', visibility); refresh.current = null; };
  }, [automatic, path, receive]);

  useEffect(() => {
    if (!sample) return;
    const tick = () => setRemaining(liveRemaining(sample.value, sample.clock()));
    tick();
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, [sample]);

  const room = sample?.value;
  async function announce(event) {
    event.preventDefault();
    if (sendingAnnouncement || !announcement.trim()) return;
    announcementId.current ??= crypto.randomUUID();
    setSendingAnnouncement(true);
    setAnnouncementError(null);
    try {
      const { count } = await adminPost(`${liveAdminPath}/${id}/lobby-announcement`, { message:announcement, requestId:announcementId.current });
      setSentTo(count);
      setAnnouncement('');
      announcementId.current = null;
      void refresh.current?.();
    } catch (failure) { setAnnouncementError(failure); }
    finally { setSendingAnnouncement(false); }
  }
  async function apply(event) {
    event.preventDefault();
    if (saving.current || !room.actions.includes(action)) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      receive(await adminPatch(path, { action, revision: room.revision, reason,
        ...(action === 'extend' && { minutes: Number(minutes) }),
        ...(action === 'start_mode' && { startMode: room.mode === 'manual' ? 'automatic' : 'manual' }),
      }, { timeoutMs: 15_000 }));
      setAction(null);
      changed();
    } catch (failure) {
      setError(failure);
      if (failure.status === 409) void refresh.current?.();
    } finally { saving.current = false; setBusy(false); }
  }

  if (!showOptions) {
    if (!room?.enabled) return null;
    const manualStart = room.mode === 'manual' && room.actions.includes('start');
    const live = liveWritingStages.includes(room.status);
    if (!live && !manualStart && !room.canAnnounceToLobby) return null;
    return <div className="adm-live-brief" aria-label="Canlı oturum">
      <span>{room.canAnnounceToLobby ? `${room.stats.inWaitingRoom ?? 0} kişi bekleme odasında` : `${room.stats.roomEntered} kişi odaya girdi`}</span>
      {remaining != null && <span>Kalan süre {formatLiveRemaining(remaining)}</span>}
      <button type="button" className={`adm-btn${manualStart ? ' adm-btn--approve' : ''}`} onClick={() => {
        if (manualStart) { setAction('start'); setReason(''); setError(null); }
        openOptions();
      }}>
        {manualStart ? 'Etkinliği başlat' : room.canAnnounceToLobby ? 'Bekleme odası' : 'Canlı oturum'}
      </button>
    </div>;
  }

  return <section className="adm-live-card" aria-label="Canlı takip">
    <header className="adm-live-heading">
      <div><h2>Canlı takip</h2>{room && <p className="adm-live-meta">{statusLabels[room.status]} · {room.mode === 'manual' ? 'Manuel başlangıç' : 'Otomatik başlangıç'}</p>}</div>
      <button className="adm-btn" onClick={() => void refresh.current?.()}>Yenile</button>
    </header>
    {networkError && <p className="adm-live-error" role="alert">{networkError.message}</p>}
    {!room && !networkError && <div role="status">Canlı durum yükleniyor…</div>}
    {room && <>
      {room.canAnnounceToLobby && <form className="adm-live-confirm" onSubmit={announce}>
        <strong>{room.stats.inWaitingRoom ?? 0} kişi bekleme odasında</strong>
        {room.lobbyAnnouncement && <p>Son duyuru · {room.lobbyAnnouncement.message}</p>}
        <label>Bekleme odasına duyuru<textarea rows={2} maxLength={600} value={announcement} disabled={sendingAnnouncement}
          onChange={event => { setAnnouncement(event.target.value); setSentTo(null); announcementId.current = null; }}/></label>
        <button type="submit" className="adm-btn" disabled={sendingAnnouncement || !announcement.trim()}>Duyuruyu gönder</button>
        {announcementError && <p className="adm-live-error" role="alert">{announcementError.message}</p>}
        {sentTo !== null && <p role="status">{sentTo ? `Duyuru odaya eklendi. ${sentTo} kişiye bildirim gitti.` : 'Duyuru odaya eklendi.'}</p>}
      </form>}
      {!room.enabled && <p className="adm-live-meta">Bu ortamda canlı yazı erişimi kapalı.</p>}
      {room.finalizedAt && <p className="adm-live-state">Teslim havuzu kesinleşti</p>}
      {room.rankingDisabled && <p className="adm-live-state">Puanlamasız etkinlik</p>}
      <p className="adm-live-meta">Ortak başlangıç · {liveEventDate(room.startsAt, room.timeZone)} · {room.exerciseRevealed ? 'Egzersiz açıklandı' : 'Egzersiz bekliyor'}</p>
      <dl className="adm-live-grid adm-live-grid--four adm-live-metrics">
        <div><dt>Yazma süresi</dt><dd>{room.writingMinutes} dk{room.extendedMinutes ? ` + ${room.extendedMinutes} dk` : ''}</dd></div>
        <div><dt>{room.status === 'submission' ? 'Teslim toleransında kalan' : 'Kalan ortak süre'}</dt><dd>{formatLiveRemaining(remaining)}</dd></div>
        {Object.entries(liveStatLabels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{room.stats[key]}</dd></div>)}
      </dl>
      <dl className="adm-live-grid adm-live-grid--four">
        {Object.entries({ writingStartedAt: 'Gerçek başlangıç', writingEndsAt: 'Yazma bitişi', submissionEndsAt: 'Teslim toleransı bitişi', pausedAt: 'Duraklatıldı', finalizedAt: 'Teslimler kesinleşti', lastDraftAt: 'Son sunucu taslak kaydı' })
          .filter(([key]) => room[key]).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{liveEventDate(room[key], room.timeZone)}</dd></div>)}
      </dl>
      <div className="adm-btn-row">{room.actions.map(key => <button className={`adm-btn${key === 'cancel' ? ' adm-btn--reject' : ''}`} key={key} disabled={busy || Boolean(networkError)}
        onClick={() => { setAction(key); setReason(''); setError(null); }}>
        {key === 'start_mode' ? (room.mode === 'manual' ? 'Otomatik başlangıca geç' : 'Manuel başlangıca geç') : liveActionLabels[key]}
      </button>)}</div>
      {action && <form className="adm-live-confirm" onSubmit={apply}>
        <strong>{liveActionLabels[action]}</strong>
        {action === 'extend' && <label>Ek süre (dakika)<input value={minutes} type="number" min={1} max={180 - room.extendedMinutes} required onChange={event => setMinutes(event.target.value)} /></label>}
        {!automatic && <label>İşlem gerekçesi<textarea rows={2} maxLength={500} required value={reason} onChange={event => setReason(event.target.value)} /></label>}
        {error && <p className="adm-live-error" role="alert">{error.message}</p>}
        <div className="adm-btn-row">
          <button type="button" className="adm-btn" disabled={busy} onClick={() => setAction(null)}>Vazgeç</button>
          <button type="submit" className={`adm-btn ${action === 'cancel' ? 'adm-btn--reject' : 'adm-btn--approve'}`} disabled={busy || (!automatic && !reason.trim()) || !room.actions.includes(action)}>Onayla</button>
        </div>
      </form>}
    </>}
  </section>;
}
