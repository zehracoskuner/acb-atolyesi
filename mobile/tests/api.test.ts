import { afterEach, describe, expect, it, vi } from 'vitest';
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });
describe('native API session isolation', () => {
  async function client() { vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://api.example.test/api'); vi.resetModules(); return import('../src/api'); }
  it('sends Bearer credentials while disabling ambient browser cookies', async () => {
    const m = await client(); m.configureSession('secure-token'); const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ items: [] }) } as Response);
    await m.api('/feed'); expect(fetch).toHaveBeenCalledWith('https://api.example.test/api/feed', expect.objectContaining({ credentials: 'omit', headers: expect.objectContaining({ Authorization: 'Bearer secure-token' }) }));
    expect(fetch.mock.calls[0]?.[1]).not.toHaveProperty('cache');
  });
  it('cannot expire a new account when an old request returns unauthorized', async () => {
    const m = await client(); const oldExpired = vi.fn(); const newExpired = vi.fn(); let resolve!: (r: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(r => { resolve = r; })); m.configureSession('old', oldExpired); const request = m.api('/auth/me');
    m.configureSession('new', newExpired); resolve({ ok: false, status: 401, json: async () => ({ message: 'expired' }) } as Response);
    await expect(request).rejects.toMatchObject({ status: 401 }); expect(oldExpired).not.toHaveBeenCalled(); expect(newExpired).not.toHaveBeenCalled();
  });
  it('expires the matching session and exposes connection failures as retryable errors', async () => {
    const m = await client(); const expired = vi.fn(); m.configureSession('old', expired);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 401, json: async () => ({ message: 'expired' }) } as Response);
    await expect(m.api('/feed')).rejects.toMatchObject({ status: 401 }); expect(expired).toHaveBeenCalledOnce();
    fetch.mockRejectedValue(new TypeError('network offline')); await expect(m.api('/feed')).rejects.toMatchObject({ status: 0 });
  });
  it('does not put a late successful journal request into another account cache', async () => {
    const m = await client(); const store = await import('../src/communityStore');
    m.configureSession('old'); m.setAccountId('old');
    let resolve!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(done => { resolve = done; }));
    const pending = m.api('/logs', 'POST', { content: 'private journal', visibility: 'private' });
    m.configureSession('new'); m.setAccountId('new');
    resolve({ ok: true, json: async () => ({ item: { _id: 'secret', type: 'log', visibility: 'private' } }) } as Response);
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(store.getLog('secret')).toBeUndefined();
  });
  it.each([403, 404, 500])('keeps %s distinct from session expiry or an empty result', async status => {
    const m = await client(); const expired = vi.fn(); m.configureSession('token', expired);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ message: 'İstek tamamlanamadı.' }), { status }));
    await expect(m.api('/notes')).rejects.toMatchObject({ status, message: 'İstek tamamlanamadı.' });
    expect(expired).not.toHaveBeenCalled();
  });
  it('aborts a timed-out request and keeps its session available for retry', async () => {
    const m = await client(); const expired = vi.fn(); m.configureSession('token', expired);
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')), { once: true });
    }));
    await expect(m.api('/notes', 'GET', undefined, 5)).rejects.toMatchObject({ status: 0 });
    expect(expired).not.toHaveBeenCalled();
  });
  it('returns a timeout even when the native transport never settles', async () => {
    const m = await client();
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));
    await expect(m.api('/feed?scope=mixed', 'GET', undefined, 5)).rejects.toMatchObject({ status: 0, message: expect.stringContaining('zamanında') });
  });
  it('keeps the session after an HTML 401 from a proxy', async () => {
    const m = await client(); const expired = vi.fn(); m.configureSession('token', expired);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>Sign in</html>', { status: 401 }));
    await expect(m.api('/notes')).rejects.toMatchObject({ status: 401 });
    expect(expired).not.toHaveBeenCalled();
  });
  it('does not acknowledge a write that returns an HTML success page', async () => {
    const m = await client();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>Giriş</html>', { status: 200 }));
    await expect(m.api('/notes/old', 'DELETE')).rejects.toMatchObject({ status: 502 });
  });
  it('does not overwrite a confirmed journal like with a stale feed response', async () => {
    const m = await client(); const store = await import('../src/communityStore');
    m.setAccountId('viewer'); m.configureSession('token');
    store.ingestLog({ _id: 'entry', type: 'log', createdAt: '2026-10-29', likedByMe: false, likeCount: 0 });
    let resolve!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(done => { resolve = done; }));
    const pending = m.api('/feed?scope=mixed');
    store.receiveCommunity('/logs/entry/like', 'POST', { likedByMe: true, likeCount: 1 });
    resolve({ ok: true, json: async () => ({ items: [{ _id: 'entry', type: 'log', likedByMe: false, likeCount: 0 }] }) } as Response);
    await pending; expect(store.getLog('entry')).toMatchObject({ likedByMe: true, likeCount: 1 });
  });
  it('uses authenticated requests only for exact private portrait paths and discards photos after account switches', async () => {
    const m = await client();
    const privatePath = '/api/characters/650000000000000000000011/portrait/650000000000000000000012';
    const publicPath = 'https://cdn.example.test/photo.webp';
    const controller = new AbortController();
    m.setAccountId('old'); m.configureSession('old-token');
    expect(m.characterPortraitSource(publicPath)).toEqual({ uri: publicPath });
    expect(m.characterPortraitSource(privatePath + '?outside=1')).toBeNull();
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(done => { resolve = done; }));
    await expect(m.characterPortrait(publicPath, controller.signal)).rejects.toMatchObject({ status: 400 });
    expect(fetch).not.toHaveBeenCalled();
    const request = m.characterPortrait(privatePath, controller.signal);
    expect(fetch).toHaveBeenCalledWith('https://api.example.test' + privatePath, expect.objectContaining({
      credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer old-token', Accept: 'image/webp' },
    }));
    vi.stubGlobal('FileReader', class {
      onload?: () => void;
      result = 'data:image/webp;base64,QA==';
      readAsDataURL() { this.onload?.(); }
    });
    m.setAccountId('switched');
    resolve(new Response('sample', { headers: { 'Content-Type': 'image/webp' } }));
    await expect(request).rejects.toThrow('Karakter fotoğrafı açılamadı.');
  });
  it('uses the response header when Android returns an untyped portrait blob', async () => {
    const m = await client();
    m.setAccountId('owner'); m.configureSession('token');
    const path = '/api/characters/650000000000000000000011/portrait/650000000000000000000012';
    const raw = new Blob(['test-bytes']);
    const response = { ok: true, headers: new Headers({ 'Content-Type': 'Image/WebP; charset=binary' }), blob: async () => raw };
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response as Response);
    vi.stubGlobal('FileReader', class {
      onload?: () => void;
      result = 'data:image/webp;base64,QA==';
      readAsDataURL(blob: Blob) {
        expect(blob.type).toBe('image/webp');
        expect(blob.size).toBe(raw.size);
        this.onload?.();
      }
    });
    const signal = new AbortController().signal;
    await expect(m.characterPortrait('https://previous.acb.test' + path, signal)).resolves.toMatch(/^data:image\/webp/);
    expect(fetch).toHaveBeenCalledWith('https://api.example.test' + path, expect.anything());
    expect(m.characterPortraitSource('http://res.cloudinary.com/acb/image/upload/v1/ada.jpg')).toEqual({ uri: 'https://res.cloudinary.com/acb/image/upload/v1/ada.jpg' });
  });
});
