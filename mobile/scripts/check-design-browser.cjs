// Visual/layout acceptance checks against the isolated React Native Web QA renderer.
// Fixtures are never included in the native app. Does not replace an Android/iOS device test.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.DESIGN_TEST_URL || 'http://127.0.0.1:5186';
const readerWork = { _id: 'visual-1', title: 'Okuyucu test eseri', status: 'published' };
const readerChapter = { _id: 'visual-chapter', title: 'Okuyucu test bölümü', status: 'published', order: 1,
  revision: 1, contentVersion: 'qa-1', blocks: [{ id: 'qa-paragraph', index: 0, text: 'Okuyucu testi.', html: '<p>Okuyucu testi.</p>' }] };
const routes = [['feed', '/', 'Bir şey paylaş…'], ['explore', '/explore', 'Keşfet'], ['library', '/library', 'Kütüphane'], ['studio', '/studio', 'Çalışmalarım'], ['profile', '/profile', 'deniz_yazar'], ['welcome', '/auth/welcome', 'Keşfet'], ['login', '/auth/login', 'Giriş yap'], ['register', '/auth/register', 'Kayıt ol'], ['complete', '/auth/complete', 'Hesabını tamamla'], ['work', '/work/visual-1', 'Açıklama'], ['studio-work', '/studio/visual-1', 'Yeni bölüm'], ['writer', '/write/visual-chapter', 'Kaydedildi'], ['reader', '/read/visual-1/visual-chapter', readerChapter.title], ['writer-profile', '/profile/other', 'Takip et'], ['notifications', '/notifications', 'Bildirimler']];
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.MOBILE_EDITOR_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
  const out = path.resolve('artifacts/design'); fs.mkdirSync(out, { recursive: true });
  const errors = [];
  try {
    const page = await browser.newPage(); page.on('pageerror', error => errors.push(error.message));
    const responses = new Map([
      ['/api/public/works/visual-1', { item: readerWork }],
      ['/api/public/works/visual-1/chapters', { items: [readerChapter] }],
      ['/api/public/works/visual-1/chapters/visual-chapter', { item: readerChapter }],
      ['/api/inline-comments', { counts: {}, detachedCount: 0 }],
      ['/api/comments/chapter/visual-chapter', { total: 0 }],
      ['/api/chapters/visual-chapter/like/check', { liked: false, likeCount: 0 }],
      ['/api/library/check/visual-1', { inLibrary: false }],
      ['/api/reading-progress', { ok: true }],
      ['/api/feed/top-logs', { items: [{ _id: 'visual-public-log', type: 'log', visibility: 'public', content: 'Bugün yeni bir sayfa açtım.', createdAt: '2026-11-01T12:00:00Z', likeCount: 0, likedByMe: false }], hasMore: false }],
      ['/api/notifications/notice-2/read', { ok: true }],
      ['/api/logs/visual-author', { items: [], hasMore: false }],
      ['/api/logs/other', { items: [], hasMore: false }],
    ]);
    await page.route('https://visual-qa.invalid/**', route => {
      const response = responses.get(new URL(route.request().url()).pathname);
      return response ? route.fulfill({ json: response }) : route.abort();
    });
    if (process.env.MOBILE_MAP_QA === '1') {
      const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      const chars = [{ _id: 'ada', name: 'Ada', x: 180, y: 180 }, { _id: 'ipek', name: 'İpek', x: 3580, y: 3620 }];
      const relations = ['family', 'friend', 'love', 'enemy', 'mentor', 'custom_yazarlik', 'custom_ortaklik', 'custom_kardeslik'].map((type, i) => ({
        _id: 'relation-' + i, from: 'ada', to: 'ipek', type, typeName: type.startsWith('custom_') ? ['Yazarlık', 'Ortaklık', 'Kardeşlik'][i - 5] : undefined,
      }));
      const positionWrites = [];
      await touch.route('https://visual-qa.invalid/api/**', route => {
        const req = route.request(), url = new URL(req.url());
        if (req.method() !== 'GET') positionWrites.push(url.pathname);
        const result = url.pathname === '/api/characters' ? { items: chars } : url.pathname === '/api/relationships' ? { items: relations } : {};
        return route.fulfill({ json: result });
      });
      await touch.goto(base + '/#/characters/visual-1/map');
      const cdp = await touch.context().newCDPSession(touch);
      const world = touch.getByTestId('character-map-world');
      const matrix = () => world.evaluate(el => { const t = new DOMMatrix(getComputedStyle(el).transform); return { scale: t.a, x: t.e, y: t.f }; });
      const waitForScale = (value, direction) => touch.waitForFunction(({ value, direction }) => {
        const node = document.querySelector('[data-testid="character-map-world"]');
        const scale = new DOMMatrix(getComputedStyle(node).transform).a;
        return direction * (scale - value) > .01;
      }, { value, direction });
      const button = name => touch.getByRole('button', { name, exact: true });
      const dispatch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
      const pinch = async (start, end) => {
        await dispatch('touchStart', start);
        for (const step of [.35, .7, 1]) await dispatch('touchMove', start.map(([x, y], i) => [x + (end[i][0] - x) * step, y + (end[i][1] - y) * step]));
        await dispatch('touchEnd', []);
      };
      await button('Yeni karakter ekle').waitFor();
      const initial = await matrix();
      assert.ok(initial.scale >= 1.1, 'large map opens at a readable scale');
      await pinch([[116, 550], [213, 550]], [[65, 550], [265, 550]]);
      await waitForScale(initial.scale, 1);
      const zoomed = await matrix();
      assert.ok(zoomed.scale > initial.scale, 'pinch out makes the map larger');
      await pinch([[65, 550], [265, 550]], [[116, 550], [213, 550]]);
      await waitForScale(zoomed.scale, -1);
      const shrunk = await matrix();
      assert.ok(shrunk.scale < zoomed.scale, 'pinch in makes the map smaller');
      await dispatch('touchStart', [[70, 610]]);
      await dispatch('touchMove', [[100, 625]]);
      await dispatch('touchMove', [[155, 665]]);
      await dispatch('touchEnd', []);
      const moved = await matrix();
      assert.ok(Math.abs(moved.x - shrunk.x) > 20 && Math.abs(moved.y - shrunk.y) > 20, 'one finger pans the camera');
      await button('Haritayı ekrana sığdır').click();
      await waitForScale(moved.scale, -1);
      const overview = await matrix();
      assert.ok(overview.scale < .25);
      await button('Yakınlaştır').click(); await waitForScale(overview.scale, 1);
      assert.ok((await matrix()).scale > overview.scale);
      const closer = await matrix();
      await button('Uzaklaştır').click(); await waitForScale(closer.scale, -1);
      assert.ok(Math.abs((await matrix()).scale - overview.scale) < .005);
      await touch.getByLabel('Karakter ara', { exact: true }).fill('İpek');
      await button('Karakteri haritada bul').click();
      await waitForScale(overview.scale, 1);
      assert.ok((await matrix()).scale >= 1.1);
      const match = await button('İpek').boundingBox();
      assert.ok(match.x > 0 && match.x + match.width < 390);
      const filters = touch.getByLabel('İlişki filtreleri', { exact: true });
      await filters.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      const filter = touch.getByRole('checkbox', { name: 'Kardeşlik', exact: true });
      assert.equal(await filter.getAttribute('aria-checked'), 'true');
      await filter.click();
      assert.equal(await filter.getAttribute('aria-checked'), 'false');
      await touch.screenshot({ path: path.join(out, 'character-map-390.png') });
      await button('İpek').tap();
      await touch.getByRole('heading', { name: 'İpek', exact: true }).waitFor();
      assert.deepEqual(positionWrites, []);
      await touch.close();
      console.log('PASS map: readable initial camera, pinch in/out, pan, fit, buttons, search and character details without position writes');
      return;
    }
    if (process.env.MOBILE_ATELIER_QA === '1') {
      const open = name => page.getByRole('button', { name, exact: true });
      const tab = name => page.getByRole('tab', { name, exact: true });
      const editor = page.getByRole('textbox', { name: 'Egzersiz metni', exact: true });
      const close = () => open('Egzersizi kapat').click();
      const room = () => open('Üç ayrıntıyla bir oda').click();
      await page.route('https://visual-qa.invalid/api/characters?workId=visual-1', route =>
        route.fulfill({ json: { items: [{ _id: 'visual-character', name: 'Ada' }] } }));
      const saved = [];
      const notes = new Map();
      let rejectSave = true;
      await page.route('https://visual-qa.invalid/api/notes', route => route.fulfill({ json: { items: Array.from(notes.values(), ({ recordId, data }) => ({ _id: recordId, ...data })) } }));
      await page.route('https://visual-qa.invalid/api/mobile/tools/personal/*', route => {
        const id = new URL(route.request().url()).pathname.split('/').pop();
        return route.fulfill({ json: { saved: notes.get(id) } });
      });
      await page.route('https://visual-qa.invalid/api/notes/*', route => {
        const id = new URL(route.request().url()).pathname.split('/').pop();
        return route.fulfill({ json: { ok: notes.delete(id) } });
      });
      await page.route('https://visual-qa.invalid/api/mobile/tools/personal', route => {
        const body = route.request().postDataJSON();
        saved.push(body);
        if (rejectSave) {
          rejectSave = false;
          return route.fulfill({ status: 503, json: { message: 'Sunucu geçici olarak kullanılamıyor.' } });
        }
        const recordId = body.recordId || 'note-' + body.draftId;
        const record = { recordId, version: `v${saved.length}`, data: body.data };
        notes.set(recordId, record);
        return route.fulfill({ json: { saved: record } });
      });
      for (const [width, theme] of [[320, 'dark'], [390, 'light']]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`${base}/?theme=${theme}#/atolye`);
        await page.getByRole('heading', { name: 'Yazı egzersizleri', exact: true }).waitFor();
        await page.getByText('Günün egzersizi', { exact: true }).waitFor();
        await page.waitForFunction(mode => localStorage.getItem('acb.appearance') === mode, theme);
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: path.join(out, `atelier-${theme}-${width}.png`) });
      }
      await open('Tüm kategoriler').click();
      await open('Diyalog ve alt metin').click();
      await open('Tüm seviyeler').click();
      await open('İleri').click();
      assert.equal(await open('Üç ayrıntıyla bir oda').count(), 0);
      assert.equal(await open('Cevapsız soru').count(), 0);
      await open('Rastgele egzersiz').click();
      const randomHeading = page.getByRole('heading', { name: /Aynı cümlenin iki sahibi|İsimsiz üç ses/ });
      const first = await randomHeading.textContent();
      await open('Başka görev').click();
      await page.getByRole('heading', { name: first === 'İsimsiz üç ses' ? 'Aynı cümlenin iki sahibi' : 'İsimsiz üç ses', exact: true }).waitFor();
      await close();
      await page.reload();
      await room();
      await editor.waitFor();
      await page.getByText('5:00', { exact: true }).waitFor();
      await open('Süreyi başlat').click();
      await page.getByText(/^4:\d\d$/).waitFor();
      await open('Duraklat').click();
      await open('Sürdür').waitFor();
      await open('Eserden karakter seç').click();
      await open('Şehrin Unuttuğu Sesler').click();
      await open('Ada').click();
      await page.getByText('Ada · Şehrin Unuttuğu Sesler', { exact: true }).waitFor();
      await editor.fill('Pervazda kurumuş bir sardunya, duvarda durmuş bir saat vardı. Kapının arkasındaki paltonun cebinden eski bir vapur bileti sarkıyordu.');
      await page.getByText('Cihazda kayıtlı', { exact: true }).waitFor();
      await page.screenshot({ path: path.join(out, 'atelier-exercise-light-390.png') });
      const text = 'Bir pencere vardı.\n\nÇerçeve <eski> & sessizdi. İğne, ışık, ölçü.';
      await editor.fill(text);
      await page.getByText('9 kelime', { exact: true }).waitFor();
      await page.getByText('Cihazda kayıtlı', { exact: true }).waitFor();
      await close();
      for (const title of ['Asıl konuyu söylemeden', 'Çantanın içindekiler', 'İki ayrı bakış']) {
        await open(title).click();
        await editor.waitFor();
        assert.equal(await editor.inputValue(), '');
        await close();
      }
      assert.equal(saved.length, 0, 'exercise drafts are local');
      await page.reload();
      await tab('Taslaklar').click();
      await room();
      await editor.waitFor();
      assert.equal(await editor.inputValue(), text);
      await page.getByText('Ada · Şehrin Unuttuğu Sesler', { exact: true }).waitFor();
      await open('Sürdür').click();
      await open('Duraklat').waitFor();
      await open('Bitir').click();
      await page.getByText('Egzersiz tamamlandı', { exact: true }).waitFor();
      await close();
      await page.reload();
      await tab('Geçmiş').click();
      await room();
      await open('Yeniden başlat').click();
      await page.getByText('5:00', { exact: true }).waitFor();
      assert.equal(await editor.inputValue(), text);
      await open('Not taslağına aktar').evaluate(button => { button.click(); button.click(); });
      await page.waitForURL(url => url.hash.startsWith('#/notes?local='));
      await page.getByRole('heading', { name: 'Not defteri', exact: true }).waitFor();
      await page.getByText('Bu not yazı egzersizinden oluşturuldu.', { exact: true }).waitFor();
      await page.getByText('Sunucu geçici olarak kullanılamıyor.', { exact: true }).waitFor();
      assert.equal(notes.size, 0);
      const noteEditor = page.frameLocator('iframe[title="Yerel yazı alanı"]').getByRole('textbox', { name: 'Bölüm metni' });
      assert.equal(await noteEditor.innerText(), text);
      await open('Notu kaydet').click();
      await page.getByText('Sunucuya kaydedildi · cihaz kopyası hazır', { exact: true }).waitFor();
      assert.equal(saved.length, 2);
      assert.equal(saved[0].draftId, saved[1].draftId);
      assert.equal(saved[1].data.content, '<p>Bir pencere vardı.<br><br>Çerçeve &lt;eski&gt; &amp; sessizdi. İğne, ışık, ölçü.</p>');
      const updated = ('Düzenlenmiş not. ' + 'Çok uzun bir satır. '.repeat(200)).trimEnd();
      await noteEditor.fill(updated);
      await open('Notu kaydet').click();
      await page.getByText('Sunucuya kaydedildi · cihaz kopyası hazır', { exact: true }).waitFor();
      await page.reload();
      assert.equal(await noteEditor.innerText(), updated);
      const webEdit = 'Webde düzenlenen sürüm, çığ ve öykü.';
      for (const [id, saved] of notes) {
        notes.set(id, { ...saved, version: 'web-edit', data: { ...saved.data, content: `<p>${webEdit}</p>` } });
      }
      await page.goto(`${base}/?theme=light#/atolye`);
      await tab('Geçmiş').click();
      await room();
      assert.equal(await editor.inputValue(), text);
      await editor.fill(text + ' Egzersizin yeni cümlesi.');
      await open('Not taslağına aktar').click();
      assert.equal(await noteEditor.innerText(), webEdit);
      assert.equal(notes.size, 1);
      await open('Düzenlemeyi kapat').click();
      const imported = page.getByTestId('archive-row').filter({ hasText: 'Üç ayrıntıyla bir oda' });
      await imported.getByText('Egzersiz', { exact: true }).waitFor();
      assert.equal(await open('Düzenle').count(), 0);
      assert.equal(await open('Sil').count(), 0);
      await open('Üç ayrıntıyla bir oda, aç').click();
      assert.equal(await noteEditor.innerText(), webEdit);
      await open('Düzenlemeyi kapat').click();
      await open('Üç ayrıntıyla bir oda, seçenekler').click();
      await open('Düzenle').click();
      assert.equal(await noteEditor.innerText(), webEdit);
      await open('Düzenlemeyi kapat').click();
      await open('Üç ayrıntıyla bir oda, seçenekler').click();
      page.once('dialog', dialog => dialog.dismiss());
      await open('Sil').click();
      await open('Üç ayrıntıyla bir oda, aç').waitFor();
      assert.equal(notes.size, 1);
      await open('Üç ayrıntıyla bir oda, seçenekler').click();
      page.once('dialog', dialog => dialog.accept());
      await open('Sil').click();
      await page.getByText('Henüz not yok.', { exact: true }).waitFor();
      assert.equal(notes.size, 0);
      await open('Yeni not').click();
      await page.getByRole('textbox', { name: 'Başlık', exact: true }).fill('Serbest not');
      await noteEditor.fill('Not Defteri’nde yeni metin.');
      await open('Notu kaydet').click();
      await page.getByText('Sunucuya kaydedildi · cihaz kopyası hazır', { exact: true }).waitFor();
      await page.goto(`${base}/?theme=light#/notes`);
      await page.getByText('Serbest not', { exact: true }).waitFor();
      const search = page.getByRole('textbox', { name: 'Notlarda ara', exact: true });
      await search.fill('DEFTERİ');
      await open('Serbest not, aç').waitFor();
      await search.fill('eşleşmeyecek sözcük');
      await page.getByText('Aramana uygun not bulunamadı.', { exact: true }).waitFor();
      await search.fill('');
      await open('Serbest not, aç').click();
      assert.equal(await noteEditor.innerText(), 'Not Defteri’nde yeni metin.');
      await page.goto(`${base}/?theme=light#/atolye`);
      await tab('Geçmiş').click();
      await room();
      await open('Yeni çalışma').click();
      await editor.waitFor();
      assert.equal(await editor.inputValue(), '');
      await open('Süreyi değiştir').click();
      for (const duration of ['5 dk', '10 dk', '15 dk', '20 dk', 'Serbest süre']) await open(duration).waitFor();
      await open('20 dk').click();
      await page.getByText('20:00', { exact: true }).waitFor();
      await open('Süreyi değiştir').click();
      await open('Serbest süre').click();
      assert.equal(await open('Süreyi başlat').count(), 0);
      await editor.fill('İkinci çalışma için serbest metin.');
      await close();
      await page.reload();
      await tab('Taslaklar').click();
      await room();
      assert.equal(await editor.inputValue(), 'İkinci çalışma için serbest metin.');
      await page.getByText('Serbest süre', { exact: true }).waitFor();
      await close();
      await tab('Geçmiş').click();
      await room();
      assert.equal(await editor.inputValue(), text + ' Egzersizin yeni cümlesi.');
      await page.goto(`${base}/?guest=1&theme=dark#/atolye`);
      await open('Egzersize başla').click();
      await page.waitForURL(url => url.hash === '#/auth/login');
      await page.goto(`${base}/?theme=dark#/atolye?exercise=dialogue`);
      await editor.waitFor();
      await page.getByRole('heading', { name: 'Asıl konuyu söylemeden', exact: true }).waitFor();
      await page.clock.install();
      await open('Süreyi başlat').click();
      await open('Egzersizi kapat').click();
      await page.clock.fastForward(5 * 60_000);
      await open('Asıl konuyu söylemeden').click();
      await page.getByText('Süre doldu', { exact: true }).waitFor();
      await close();
      await page.evaluate(() => localStorage.setItem('form-draft:visual-author:legacy-viewpoint', JSON.stringify({
        kind: 'personal', category: 'atelier-viewpoint', localId: 'legacy-viewpoint', userId: 'visual-author',
        editedAt: Date.now(), version: null, dirty: true, data: { title: 'İki ayrı bakış', content: 'Eski egzersiz metni.' },
        exerciseTimer: { phase: 'paused', remainingMs: 401_000 },
      })));
      await page.goto(`${base}/?theme=dark#/atolye?exercise=viewpoint`);
      assert.equal(await editor.inputValue(), 'Eski egzersiz metni.');
      await page.getByText('6:41', { exact: true }).waitFor();
      await open('Sürdür').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(errors, []);
      console.log('PASS daily exercise, category/level filters, random/alternate tasks, timer and free writing, character selection, word count, draft/history recovery, Not Defteri CRUD and idempotent transfer, guest sign-in and exercise route in light/dark');
      return;
    }
    if (process.env.MOBILE_NAVIGATION_QA === '1') {
      const declarations = fs.readFileSync('app/(tabs)/_layout.tsx', 'utf8');
      assert.deepEqual([...declarations.matchAll(/<Tabs\.Screen name="([^"]+)"/g)].map(match => match[1]), ['index', 'explore', 'studio', 'library', 'atolye']);
      for (const [width, theme] of [[320, 'light'], [390, 'dark']]) {
        await page.setViewportSize({ width, height: 780 });
        await page.goto(`${base}/?theme=${theme}#/`);
        const bar = page.getByRole('tablist', { name: 'Alt gezinme' });
        await bar.waitFor();
        assert.deepEqual(await bar.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.getAttribute('aria-label'))), ['Akış', 'Keşfet', 'Yaz', 'Kütüphane', 'Atölye']);
        const profile = page.getByRole('button', { name: 'Profilimi aç', exact: true });
        const notifications = page.getByRole('button', { name: 'Bildirimleri aç', exact: true });
        const back = page.getByRole('button', { name: 'Geri', exact: true });
        const profileBack = page.getByRole('button', { name: 'Geri dön', exact: true });
        const at = path => page.waitForURL(url => url.hash === `#${path}`);
        const newWork = page.getByRole('button', { name: 'Yeni eser', exact: true });
        for (const [label, path] of [['Akış', '/'], ['Keşfet', '/explore'], ['Yaz', '/studio'], ['Kütüphane', '/library'], ['Atölye', '/atolye']]) {
          const tab = bar.getByRole('tab', { name: label, exact: true });
          const selected = bar.getByRole('tab', { name: label, exact: true, selected: true });
          await tab.click();
          await at(path);
          await selected.waitFor();
          if (label === 'Yaz') await newWork.waitFor();
          if (label === 'Atölye') {
            await page.getByRole('heading', { name: 'Yazı egzersizleri', exact: true }).waitFor();
            assert.equal(await newWork.count(), 0);
          }
          await profile.waitFor();
          assert.ok((await notifications.boundingBox()).x < (await profile.boundingBox()).x);
          await profile.click();
          await at('/profile');
          assert.equal(await bar.count(), 0);
          await profileBack.click();
          await at(path);
          await notifications.click();
          await at('/notifications');
          await page.getByRole('heading', { name: 'Bildirimler', exact: true }).waitFor();
          assert.equal(await bar.count(), 0);
          await back.click();
          await at(path);
          await selected.waitFor();
        }
        await bar.getByRole('tab', { name: 'Keşfet', exact: true }).click();
        await page.getByRole('button', { name: 'Akış’a git', exact: true }).click();
        await at('/(tabs)');
        await page.getByRole('heading', { name: 'Akış', exact: true }).waitFor();
        await notifications.click();
        await page.getByRole('button', { name: 'arda_s seni takip etmeye başladı.', exact: true }).click();
        await at('/profile/other2');
        await page.getByRole('button', { name: 'Takip et', exact: true }).waitFor();
        await profileBack.click();
        await at('/notifications');
        await back.click();
        await at('/(tabs)');
        await profile.click();
        await page.getByRole('button', { name: 'Profil menüsü', exact: true }).click();
        await page.getByRole('button', { name: 'Yaz', exact: true }).click();
        await at('/(tabs)/studio');
        await newWork.waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);

        await page.goto(`${base}/?guest=1&theme=${theme}#/auth/welcome`);
        await page.getByRole('button', { name: 'Keşfet', exact: true }).click();
        await at('/explore');
        await page.getByRole('button', { name: 'Akış’a git', exact: true }).click();
        await at('/(tabs)');
        await page.getByRole('heading', { name: 'Akış', exact: true }).waitFor();
        await notifications.click();
        await at('/notifications');
        await page.getByRole('button', { name: 'Giriş yap', exact: true }).waitFor();
        await back.click();
        await at('/(tabs)');
      }
      assert.deepEqual(errors, []);
      console.log('PASS tab order, writing, Atölye exercises, header shortcuts and return to each tab, follow notification destination, guest discovery and Akış in light/dark');
      return;
    }
    routes.push(['profile-edit', '/profile-edit', 'Değişiklikleri kaydet']);
    for (const width of [390, 320, 430, 1024]) {
      await page.setViewportSize({ width, height: width === 320 ? 700 : 844 });
      for (const [name, route, text] of routes) {
        await page.goto(`${base}/#${route}`);
        const content = name === 'reader' ? page.frameLocator('iframe') : page;
        const ready = name === 'feed' ? page.getByRole('button', { name: text, exact: true }) : content.getByText(text, { exact: true }).first();
        await ready.waitFor(); await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(150);
        const overflow = await page.evaluate(() => ({ document: document.documentElement.scrollWidth > innerWidth + 1,
          controls: [...document.querySelectorAll('[role=button], input, textarea, [role=tab]')].filter(el => {
            const rect = el.getBoundingClientRect(); if (!rect.width || rect.top >= innerHeight || rect.bottom <= 0) return false;
            let parent = el.parentElement;
            while (parent && parent !== document.body) { const css = getComputedStyle(parent); if (css.overflowX === 'auto' || css.overflowX === 'scroll') return false; parent = parent.parentElement; }
            return rect.left < -1 || rect.right > innerWidth + 1;
          }).map(el => el.getAttribute('aria-label') || el.textContent) }));
        assert.equal(overflow.document, false, `${name} ${width}: page overflow`);
        assert.deepEqual(overflow.controls, [], `${name} ${width}: controls outside viewport`);
        await page.screenshot({ path: path.join(out, `${name}-${width}.png`) });
        console.log(`PASS ${width}px ${name}`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    // Search interactions run against the real Explore transport in check-explore.cjs.
    await page.goto(base + '/#/studio');
    await page.getByText('Yayında', { exact: true }).first().waitFor();
    await page.getByText('Şehrin Unuttuğu Sesler · Sokağın Sonundaki Işık', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Taslaklar', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Şehrin Unuttuğu Sesler, atölyeyi aç', exact: true }).click();
    const chapters = page.getByRole('button', { name: 'Bölümler', exact: true });
    assert.equal(await chapters.count(), 1);
    const ninth = page.getByRole('button', { name: '9. Sokağın Sonundaki Işık', exact: true });
    const eleventh = page.getByRole('button', { name: '11. Unutulmuş Bir Mektup', exact: true });
    assert.equal(await ninth.count(), 0);
    await chapters.click();
    await ninth.waitFor();
    assert.ok((await ninth.boundingBox()).y < (await eleventh.boundingBox()).y);
    await page.getByText('Eksik sıra 10. Bu numaralarda kayıtlı bölüm yok.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^10\. / }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Olay Örgüsü', exact: true }).count(), 0);
    await chapters.click();
    assert.equal(await ninth.count(), 0);
    await chapters.click();
    await ninth.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(out, 'studio-chapters-390.png') });
    await ninth.click();
    await page.getByText('Kaydedildi', { exact: true }).waitFor();

    let coverImage = 'https://visual-qa.invalid/covers/old.png';
    const coverWrites = [];
    await page.route('https://visual-qa.invalid/covers/**', route => route.request().url().endsWith('missing.png') ? route.fulfill({ status: 404 })
      : route.fulfill({ contentType: 'image/png', body: fs.readFileSync('assets/brand-mark.png') }));
    await page.route('https://visual-qa.invalid/api/works/visual-1', async route => {
      const request = route.request();
      if (request.method() === 'PATCH') { const data = request.postDataJSON(); coverWrites.push(data); coverImage = data.coverImage; }
      await route.fulfill({ json: { item: { ...readerWork, coverImage } } });
    });
    await page.goto(base + '/?coverTest=1#/studio/visual-1');
    const cover = page.getByRole('button', { name: 'Kapak seçenekleri', exact: true });
    await cover.waitFor();
    await cover.locator('img').first().waitFor();
    assert.equal(await cover.getByTestId('cover-placeholder').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Kapağı değiştir', exact: true }).count(), 0);
    await cover.click();
    await page.getByRole('button', { name: 'Kapağı değiştir', exact: true }).click();
    await cover.click();
    await page.getByRole('button', { name: 'Kapağı kaldır', exact: true }).click();
    await cover.click();
    await page.getByRole('button', { name: 'Kapak ekle', exact: true }).waitFor();
    assert.deepEqual(coverWrites, [{ coverImage: 'https://visual-qa.invalid/covers/new.png' }, { coverImage: '' }]);
    await page.screenshot({ path: path.join(out, 'studio-cover-options-390.png') });
    coverImage = '/covers/missing.png';
    await page.goto(base + '/?coverTest=1&broken=1#/studio/visual-1');
    await cover.getByTestId('cover-placeholder').waitFor();
    const masthead = await cover.boundingBox();
    await page.getByRole('button', { name: 'Eser bilgileri', exact: true }).click();
    const fields = page.getByRole('textbox', { name: 'Eser adı', exact: true });
    await fields.waitFor();
    for (const genre of ['Öykü', 'Roman', 'Fantastik', 'Dram', 'Deneme']) await page.getByRole('button', { name: genre, exact: true }).click();
    await page.getByText('Türler · 5/5 seçildi', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Macera', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
    await fields.waitFor({ state: 'hidden' });
    assert.deepEqual(coverWrites.at(-1).genres, ['Öykü', 'Roman', 'Fantastik', 'Dram', 'Deneme']);
    assert.equal((await cover.boundingBox()).height, masthead.height);
    await page.goto(base + '/?readingDone=next#/library');
    await page.getByRole('button', { name: 'Sonraki bölümü oku', exact: true }).click();
    assert.match(page.url(), /\/read\/visual-1\/chapter-two.*mode=start/);
    await page.goto(base + '/?readingDone=last#/library');
    await page.getByRole('button', { name: 'Eseri aç', exact: true }).click();
    assert.match(page.url(), /#\/work\/visual-1$/);
    await page.goto(base + '/#/profile');
    await page.getByRole('button', { name: 'Profili düzenle', exact: true }).click();
    await page.getByRole('textbox', { name: 'Biyografi', exact: true }).fill('Profil düzenleme testi.');
    let payload;
    await page.route('https://visual-qa.invalid/api/user/profile', async route => { payload = route.request().postDataJSON(); await route.fulfill({ json: { user: { kullaniciAdi: 'deniz_yazar' } } }); });
    await page.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click();
    await page.getByText('Profilin kaydedildi.', { exact: true }).waitFor();
    assert.equal(payload.bio, 'Profil düzenleme testi.');
    console.log('PASS studio shelf / one chapter accordion and real order / cover attachment and removal / profile edit API payload');
    await page.goto(base + '/#/write/visual-chapter');
    await page.getByText('Kaydedildi', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Diğer biçimler', exact: true }).click();
    await page.getByRole('button', { name: 'Altı çizili', exact: true }).waitFor();
    const frame = page.frameLocator('iframe'); const editor = frame.getByRole('textbox', { name: 'Bölüm metni', exact: true });
    await editor.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' Editör testi.');
    assert.ok((await editor.innerText()).includes('Editör testi.'));
    await page.getByRole('button', { name: 'Bölüm menüsü', exact: true }).click();
    await page.getByRole('button', { name: 'Şimdi kaydet', exact: true }).click();
    await page.getByRole('button', { name: 'Kapat', exact: true }).click();
    await page.getByText('Kaydedildi', { exact: true }).waitFor();
    console.log('PASS writer formats / real local editor / save with controlled transport');
    await page.getByRole('button', { name: 'Bölüm menüsü', exact: true }).click();
    await page.getByRole('button', { name: 'Bul ve değiştir', exact: true }).click();
    await page.getByLabel('Bul', { exact: true }).fill('Editör testi.');
    await page.getByText('1 / 1', { exact: true }).waitFor();
    await page.getByLabel('Yerine yaz', { exact: true }).fill('Düzeltilmiş metin.');
    await page.getByRole('button', { name: 'Değiştir', exact: true }).click();
    assert.ok((await editor.innerText()).includes('Düzeltilmiş metin.'));
    await page.getByTestId('chapter-find-panel').getByRole('button', { name: 'Kapat', exact: true }).click();
    console.log('PASS writer search and replace controls');
    await page.goto(base + '/#/read/visual-1/visual-chapter');
    await page.frameLocator('iframe').getByText(readerChapter.title, { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Okuma ayarları', exact: true }).click();
    await page.getByRole('button', { name: 'Koyu', exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('reader.preferences.v2:visual-author') || '{}').theme === 'dark');
    await page.screenshot({ path: path.join(out, 'reader-night-390.png') });
    console.log('PASS reader preferences / night mode');
    await page.goto(base + '/?long=1#/profile');
    await page.getByText('uzun_bir_kullanici_adi_12345', { exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => [...document.querySelectorAll('[dir=auto]')].map(el => {
      const css = getComputedStyle(el); return { el, font: css.fontFamily, size: parseFloat(css.fontSize), line: parseFloat(css.lineHeight) };
    }).filter(x => !/Ionicons|Feather/.test(x.font)).forEach(x => { x.el.style.fontSize = `${x.size * 1.6}px`; if (x.line) x.el.style.lineHeight = `${x.line * 1.6}px`; }));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.equal(await page.getByText('uzun_bir_kullanici_adi_12345', { exact: true }).evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), true, 'Long heading stays within the screen');
    await page.screenshot({ path: path.join(out, 'profile-long-large-text-390.png') });
    console.log('PASS long username / 1.6x browser text (native font scaling still needs device acceptance)');
    assert.deepEqual(errors, [], 'Browser runtime errors');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
