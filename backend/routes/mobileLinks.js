import { Router } from 'express';
const router = Router();
const mobilePackage = 'com.acbatolyesi.mobile';
const missing = res => res.status(503).json({ message: 'Mobile app link association is not configured.' });
const escapeHtml = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

function webResetUrl() {
  try {
    const site = new URL(process.env.SITE_URL || process.env.CLIENT_URL);
    if (site.username || site.password || !['http:', 'https:'].includes(site.protocol) ||
        (process.env.NODE_ENV === 'production' && site.protocol !== 'https:')) return '/sifre-sifirla';
    return new URL('/sifre-sifirla', site.origin).href;
  } catch { return '/sifre-sifirla'; }
}
router.get('/.well-known/apple-app-site-association', (_req, res) => {
  const team = process.env.MOBILE_APPLE_TEAM_ID;
  if (!/^[A-Z0-9]{10}$/.test(team || '')) return missing(res);
  res.json({ applinks: { apps: [], details: [{ appID: `${team}.${mobilePackage}`, paths: ['/mobile-link/*'] }] } });
});
router.get('/.well-known/assetlinks.json', (_req, res) => {
  const fingerprints = [...new Set((process.env.MOBILE_ANDROID_CERT_SHA256 || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean))];
  if (!fingerprints.length || fingerprints.some(s => !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(s))) return missing(res);
  res.json([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: mobilePackage, sha256_cert_fingerprints: fingerprints } }]);
});
router.get('/mobile-link/:action', (req, res) => {
  if (!['verify', 'reset'].includes(req.params.action)) return res.status(404).send('Bağlantı bulunamadı.');
  const reset = req.params.action === 'reset';
  const token = req.query.token;
  const query = !reset && typeof token === 'string' && token.length <= 320 ? `?${new URLSearchParams({ token })}` : '';
  const link = `acbatolyesi://mobile-link/${req.params.action}${query}`;
  const browser = reset ? `<p><a href="${escapeHtml(webResetUrl())}">Web sitesinde şifreyi sıfırla</a></p>` : '';
  res.set('Cache-Control', 'no-store'); res.set('Referrer-Policy', 'no-referrer');
  res.type('html').send(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ACB Atölyesi — Hesap bağlantısı</title><body><main><h1>${reset ? 'Şifreni sıfırla' : 'E-postanı doğrula'}</h1><p><a href="${escapeHtml(link)}">ACB Atölyesi uygulamasını aç</a></p>${browser}${reset ? '<p>E-postandaki altı haneli kodu şifre sıfırlama ekranına gir.</p>' : ''}</main></body></html>`);
});
export default router;
