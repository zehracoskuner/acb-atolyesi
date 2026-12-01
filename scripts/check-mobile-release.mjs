import { readFile } from 'node:fs/promises';

const expectedRelease = process.argv[2];
if (!/^[0-9a-f]{40}$/i.test(expectedRelease ?? '')) {
  console.error('Kullanım: node scripts/check-mobile-release.mjs <Railway’e gönderilen 40 haneli commit SHA>');
  process.exit(1);
}
const eas = JSON.parse(await readFile(new URL('../mobile/eas.json', import.meta.url), 'utf8'));
const api = new URL(eas.build.production.env.EXPO_PUBLIC_API_URL);
if (api.protocol !== 'https:' || api.pathname !== '/api' || api.search || api.hash) {
  throw new Error('Üretim mobil API adresi HTTPS kullanmalı ve /api ile bitmeli.');
}

const checks = [
  ['/ready', (response, body) => body?.ready === true && response.headers.get('X-ACB-Release') === expectedRelease.toLowerCase()],
  ['/mobile/config', (_response, body) => typeof body?.termsVersion === 'string'],
  ['/public/characters-online?activeOnly=1', (_response, body) => Array.isArray(body?.items) && typeof body.hasMore === 'boolean'],
  ['/public/characters-online/logs?activeOnly=1&page=1', (_response, body) =>
    Array.isArray(body?.items) && typeof body.hasMore === 'boolean' && body.items.every(item => item.fictionalCharacter?.name)],
];
for (const [route, check] of checks) {
  try {
    const response = await fetch(api.href + route, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    const body = await response.json().catch(() => null);
    const passed = response.ok && check(response, body);
    const release = route === '/ready' ? ` · sürüm ${response.headers.get('X-ACB-Release') ?? 'yok'}` : '';
    console.log(`${passed ? 'OK' : 'HATA'} ${route} · HTTP ${response.status}${release}`);
    if (!passed) process.exitCode = 1;
  } catch (error) {
    console.error(`HATA ${route} · ${error.message}`);
    process.exitCode = 1;
  }
}
