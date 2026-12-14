import { PORTRAIT_MAX_INPUT_BYTES } from '../../shared/characterPortrait.js';
import { clearCommunity, communityEpoch, communityRevision, receiveCommunity } from './communityStore';
export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
}
const base = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
let token: string | null = null;
let expired: (() => void) | undefined;
let membership: (() => void) | undefined;
let accountId: string | null = null;
export function setAccountId(value: string | null) { if (accountId !== value) { accountId = value; clearCommunity(); } }
export function activeAccountId() { return accountId; }
export function configureSession(value: string | null, onExpired?: () => void, onMembership?: () => void) {
  token = value; expired = onExpired; membership = onMembership;
}
export async function api<T>(path: string, method = 'GET', body?: unknown, timeout = 20000): Promise<T> {
  if (!base) throw new ApiError(0, 'API adresi ayarlanmamış. mobile/.env dosyasını yapılandırın.');
  if (!/^https?:\/\/[^\s]+\/api$/.test(base)) throw new ApiError(0, 'API adresi /api ile bitmeli.');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ApiError(0, 'Sunucu zamanında yanıt vermedi. Tekrar dene.'));
      controller.abort();
    }, timeout);
  });
  const requestToken = token;
  const requestAccount = accountId;
  const requestEpoch = communityEpoch(), requestRevision = communityRevision();
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
  try {
    // React Native's fetch polyfill appends a query parameter for cache:
    // 'no-store'. Native requests rely on the API's Cache-Control response.
    const response = await Promise.race([deadline, fetch(`${base}${path}`, { method, signal: controller.signal, credentials: 'omit',
      ...(typeof document !== 'undefined' && typeof document.createElement === 'function' ? { cache: 'no-store' as const } : {}),
      headers: { Accept: 'application/json', ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}),
        ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {}) },
      ...(body ? { body: multipart ? body : JSON.stringify(body) } : {}) })]);
    const payload = await Promise.race([deadline, response.json().catch(() => {
      if (response.ok && ![204, 205].includes(response.status)) throw new ApiError(502, 'Sunucu kaydı doğrulanamadı. Tekrar dene.');
      return null;
    })]);
    const data = payload && typeof payload === 'object' ? payload : {};
    if (!response.ok) {
      if (response.status === 401 && payload && requestToken && token === requestToken && accountId === requestAccount && !path.startsWith('/auth/login')) expired?.();
      if (token === requestToken && accountId === requestAccount && ['PROFILE_INCOMPLETE', 'TERMS_ACCEPTANCE_REQUIRED'].includes(data.code)) membership?.();
      throw new ApiError(response.status, data.message || data.error || `İstek tamamlanamadı (${response.status}).`, data);
    }
    if (requestToken !== token || requestAccount !== accountId) throw new ApiError(409, 'Oturum değişti. İşlemi yeniden aç.');
    if (requestEpoch === communityEpoch() && (method !== 'GET' || requestRevision === communityRevision())) receiveCommunity(path, method, data);
    return (payload ?? {}) as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.');
  } finally { clearTimeout(timer); }
}

export async function moderationImage(caseId: string, signal: AbortSignal): Promise<string> {
  if (!base || !/^https?:\/\/[^\s]+\/api$/.test(base) || !token) throw new ApiError(401, 'Giriş yapman gerekiyor.');
  const requestToken = token;
  const response = await fetch(`${base}/moderation/cases/${encodeURIComponent(caseId)}/evidence`, {
    credentials: 'omit', redirect: 'error', signal, headers: { Authorization: `Bearer ${requestToken}` },
  });
  if (!response.ok) {
    if (response.status === 401 && token === requestToken) expired?.();
    throw new ApiError(response.status, 'Görsel kanıt açılamadı.');
  }
  const image = await response.blob();
  if (!/^image\/(jpeg|png|gif|webp)$/i.test(image.type) || image.size > 5 * 1024 * 1024) {
    throw new ApiError(400, 'Görsel kanıt açılamadı.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Görsel kanıt açılamadı.'));
    reader.onload = () => {
      if (typeof reader.result !== 'string' || token !== requestToken || signal.aborted) return reject(new Error('Görsel kanıt açılamadı.'));
      resolve(reader.result);
    };
    reader.readAsDataURL(image);
  });
}
export function message(error: unknown) { return error instanceof Error ? error.message : 'İşlem tamamlanamadı.'; }

export async function downloadAdminArchive(path: string, signal: AbortSignal) {
  if (!base || !/^https?:\/\/[^\s]+\/api$/.test(base) || !token) throw new ApiError(401, 'Yönetici oturumu gerekiyor.');
  const requestToken = token, requestAccount = accountId;
  const checkSession = () => {
    if (signal.aborted || requestToken !== token || requestAccount !== accountId) throw new Error('Oturum değişti veya indirme iptal edildi.');
  };
  const headers = { Authorization: `Bearer ${requestToken}`, Accept: 'application/zip' };
  const getFilename = (disposition?: string | null) => disposition?.match(/filename="([a-z0-9_.-]+\.zip)"/i)?.[1] ?? 'Birlikte_Yaziyoruz.zip';
  const url = `${base}${path}`;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const response = await fetch(url, { signal, headers, credentials: 'omit', redirect: 'error', cache: 'no-store' });
    if (!response.ok) {
      if (response.status === 401 && requestToken === token) expired?.();
      const data = await response.json().catch(() => ({}));
      throw new ApiError(response.status, data.message ?? 'Arşiv indirilemedi.');
    }
    if (!response.headers.get('Content-Type')?.startsWith('application/zip')) throw new Error('Geçersiz arşiv yanıtı.');
    const blob = await response.blob();
    checkSession();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl; link.download = getFilename(response.headers.get('Content-Disposition'));
    document.body.appendChild(link);
    try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(objectUrl), 30000); }
    return;
  }
  const [fs, sharing, crypto] = await Promise.all([import('expo-file-system/legacy'), import('expo-sharing'), import('expo-crypto')]);
  if (!fs.cacheDirectory || !await sharing.isAvailableAsync()) throw new Error('Bu cihazda ZIP dosyası kaydedilemiyor.');
  checkSession();
  const directory = `${fs.cacheDirectory}live-writing-archive-${crypto.randomUUID()}/`;
  const temp = directory + 'archive.part';
  await fs.makeDirectoryAsync(directory);
  const download = fs.createDownloadResumable(url, temp, { headers, sessionType: fs.FileSystemSessionType.FOREGROUND });
  const cancel = () => { void download.cancelAsync().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    checkSession();
    const response = await download.downloadAsync();
    checkSession();
    if (!response || response.status !== 200) {
      if (response?.status === 401) expired?.();
      const payload = response && await fs.readAsStringAsync(temp).then(text => JSON.parse(text)).catch(() => null);
      throw new ApiError(response?.status ?? 0, payload?.message ?? 'Arşiv indirilemedi.');
    }
    const header = (key: string) => Object.entries(response.headers).find(([name]) => name.toLowerCase() === key)?.[1];
    if (!header('content-type')?.startsWith('application/zip')) throw new Error('Geçersiz arşiv yanıtı.');
    const destination = directory + getFilename(header('content-disposition'));
    await fs.moveAsync({ from: temp, to: destination });
    checkSession();
    await sharing.shareAsync(destination, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Etkinlik arşivini kaydet veya paylaş' });
  } finally {
    signal.removeEventListener('abort', cancel);
    await fs.deleteAsync(directory, { idempotent: true }).catch(() => {});
  }
}

export function characterPortraitSource(url: string): { privateUrl: string } | { uri: string } | null {
  const absolute = /^https?:\/\/[^/?#\s]+([/?#][^\s]*)?$/i.exec(url);
  const path = absolute ? absolute[1] ?? '' : url;
  // Resolve stored absolute API URLs back to the configured API. Credentials
  // must never be sent to the origin carried in a stored portrait URL.
  if (/^\/api\/characters\/[a-f\d]{24}\/portrait\/[a-f\d]{24}$/i.test(path)) return { privateUrl: path };
  if (/^\/api\/characters\//i.test(path)) return null;
  if (url.startsWith('/api/') && base) return { uri: base.replace(/\/api$/, '') + url };
  if (!absolute) return null;
  return { uri: url.replace(/^http:\/\/res\.cloudinary\.com\//i, 'https://res.cloudinary.com/') };
}

export async function characterPortrait(url: string, signal: AbortSignal): Promise<string> {
  const source = characterPortraitSource(url);
  if (!source || !('privateUrl' in source)) throw new ApiError(400, 'Karakter fotoğrafının adresi geçersiz.');
  if (!base || !/^https?:\/\/[^\s]+\/api$/.test(base) || !token) throw new ApiError(401, 'Giriş yapman gerekiyor.');
  const requestToken = token, requestAccount = accountId;
  const response = await fetch(`${base}${source.privateUrl.slice('/api'.length)}`, {
    credentials: 'omit', redirect: 'error', signal,
    headers: { Authorization: `Bearer ${requestToken}`, Accept: 'image/webp' },
  });
  if (!response.ok || response.redirected) throw new ApiError(response.status, 'Karakter fotoğrafı açılamadı.');
  const type = response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
  const image = await response.blob();
  if (type !== 'image/webp' || !image.size || image.size > PORTRAIT_MAX_INPUT_BYTES) {
    throw new ApiError(400, 'Karakter fotoğrafı açılamadı.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const unavailable = () => reject(new Error('Karakter fotoğrafı açılamadı.'));
    reader.onerror = unavailable;
    reader.onload = () => {
      if (typeof reader.result !== 'string' || token !== requestToken || accountId !== requestAccount || signal.aborted) return unavailable();
      resolve(reader.result);
    };
    // The Android networking module can return a native Blob with an empty
    // type even when the HTTP response declares image/webp.
    reader.readAsDataURL(image.type === type ? image : image.slice(0, image.size, type));
  });
}
