import { formatLiveRemaining } from './liveWriting.js';
import type { createLiveWritingSession } from './liveWritingClient';

export type WritingSession = ReturnType<typeof createLiveWritingSession>;
export type WritingSnapshot = ReturnType<WritingSession['snapshot']>;

export const leaveWritingMessage = 'Ortak süre işlemeye devam eder. Döndüğünde kalan süre içinde yazabilirsin. Ayrılmak için taslağını cihazına kaydetmeyi deneyeceğiz.';
export const confirmWritingMessage = 'Metnini teslim etmek üzeresin. Teslimden sonra etkinlik metnini değiştiremezsin.';

export function writingStatus(state: WritingSnapshot) {
  const { room, remote, connection, remaining, recoverySaved, serverSavedAt, localCurrent, text } = state;
  const receipt = remote?.submission;
  const paused = room?.status === 'writing_paused';
  const requestStatus = (state.error as { status?:number } | null)?.status;
  const evaluating = !!room && ['reviewing', 'review_paused', 'review_complete', 'results_review', 'results_published', 'completed'].includes(room.status);
  const cancelled = room?.status === 'cancelled' || room?.status === 'postponed';
  let message = '';
  if (connection === 'denied' || remote?.withdrawnAt) message = 'Bu yazma oturumuna erişimin sona erdi.';
  else if (cancelled) message = room?.status === 'cancelled' ? 'Etkinlik iptal edildi.' : 'Etkinlik ertelendi.';
  else if (receipt?.eligible) message = receipt.kind === 'automatic' ? 'Son doğrulanmış taslağın otomatik teslim edildi.' : 'Metnin teslim edildi.';
  else if (evaluating || room?.finalizedAt) message = 'Geçerli teslim oluşmadı.';
  else if (paused) message = 'Yazmaya ara verildi. Ortak süre duraklatıldı.';
  else if (room?.status === 'submission') message = 'Yazma sona erdi. Teknik tolerans yalnızca zamanında doğrulanan taslak için geçerli.';
  else if (room?.status === 'writing' && remaining === 0) message = 'Ortak süre doldu. Teslim durumu doğrulanıyor.';
  else if (room?.status === 'gathering') message = 'Ortak yazma başlangıcı bekleniyor.';
  else if (state.conflict || state.writerRequired) message = 'Yazma oturumu başka cihazda veya sekmede açık. Devralmadan önce taslağını seçebilirsin.';

  return {
    clock: formatLiveRemaining(remaining), message, receipt, evaluating, paused,
    reviewOpened: room?.status === 'reviewing',
    differentReceipt: Boolean(receipt && receipt.text !== text),
    lastMinute: room?.status === 'writing' && remaining !== null && remaining > 0 && remaining <= 60_000,
    connection: { connecting:'Oturum doğrulanıyor', online:'Sunucuya bağlı', offline:'İnternet bağlantısı bekleniyor', denied:'Oturuma erişilemiyor' }[connection],
    device: state.storageError ? 'Cihaz kaydı başarısız. Metnini kopyalayabilirsin.'
      : localCurrent && text.trim() ? 'Cihazına kaydedildi' : state.dirty ? 'Cihaza kaydediliyor' : '',
    sync: state.submitting ? 'Teslim doğrulanıyor…' : state.syncing ? 'Sunucuya kaydediliyor…'
      : recoverySaved ? 'Kişisel kurtarma metni saklandı' : serverSavedAt ? 'Sunucuyla eşitlendi'
        : text.trim() && state.dirty ? (requestStatus === 429 ? 'Sunucu yoğun. Kayıt yeniden denenecek.'
          : state.error && connection === 'online' ? 'Sunucu kaydı doğrulanamadı' : 'Bu sürüm sunucuda doğrulanmadı') : '',
    limit: room ? state.words > room.maxWords ? 'Kelime sınırı aşıldı. Bu metni kişisel taslak olarak saklayabilirsin.'
      : room.maxWords - state.words <= Math.ceil(room.maxWords * 0.1) ? 'Kelime sınırına yaklaştın.' : '' : '',
  };
}

export function watchWritingScreen(session: WritingSession, update: (snapshot: WritingSnapshot) => void) {
  let pending: ReturnType<typeof setTimeout> | undefined;
  let previous: WritingSnapshot | undefined;
  const read = () => {
    clearTimeout(pending);
    pending = undefined;
    const next = session.snapshot();
    if (previous && (Object.keys(next) as (keyof WritingSnapshot)[]).every(key => key === 'remaining'
      ? formatLiveRemaining(next.remaining) === formatLiveRemaining(previous!.remaining) : next[key] === previous![key])) return;
    update(previous = next);
  };
  const unsubscribe = session.subscribe(() => { pending ??= setTimeout(read, 300); });
  const clock = setInterval(read, 500);
  read();
  return () => { unsubscribe(); clearInterval(clock); clearTimeout(pending); };
}
