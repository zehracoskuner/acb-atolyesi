// Real profile, resource and API code on React Native Web; only local fixture responses and platform adapters.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const pause = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.MOBILE_EDITOR_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200"><rect width="900" height="200" fill="#657d6e"/><path d="M0 160 Q220 30 450 145 T900 50 V200 H0Z" fill="#4c6559"/></svg>');
  const characterArt = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="300" height="420" fill="#353e55"/><circle cx="150" cy="135" r="67" fill="#f0dbb4"/><path d="M0 290 Q90 340 200 240 T300 235 V420 H0Z" fill="#182837"/></svg>');
  let user = { _id: 'owner', kullaniciAdi: 'deniz_yazar', profileComplete: true, bio: 'Kelimelerin peşinde. Biraz şehir, biraz düş, biraz da yol.', location: 'İstanbul', website: 'https://example.com', avatarUrl: image, bannerImage: image, followers: ['visitor'], following: ['visitor'], followerCount: 1, followingCount: 1 };
  const works = [{ _id: 'w1', title: 'Şehrin Unuttuğu Sesler', status: 'published', chapterCount: 8, totalWords: 18420, genres: ['Öykü'], pendingReviewCount: 1, unpublishedChangesCount: 1, author: user }, { _id: 'w2', title: 'Kıyıda Kalanlar', status: 'published', chapterCount: 4, genres: ['Roman'], author: user }, { _id: 'draft', title: 'Yarım Kalan Mektup', status: 'draft', updatedAt: '2026-10-28T10:00:00Z', chapterCount: 0, totalWords: 275 }];
  let logs = Array.from({ length: 5 }, (_, i) => ({ _id: 'log' + i, type: 'log', author: user, content: i ? 'Bir hikâye bazen tek bir cümleyle başlar. Bugün o cümleyi aradım.' : 'Bugün bir karakterimin sesini ilk kez gerçekten duydum. '.repeat(11), visibility: 'public', createdAt: '2026-10-28T12:00:00Z', likeCount: 3, likedByMe: false, commentCount: 2 }));
  let lists = [{ _id: 'list1', name: 'Yol arkadaşlarım', description: 'Dönüp dönüp okuduklarım.', isPrivate: true, works: [{ work: works[0] }, { work: null }] }];
  const createdAt = '2026-12-02T12:00:00Z';
  const notices = [
    { _id: 'n1', type: 'comment', sender: { _id: 'visitor', kullaniciAdi: 'ece_kalem', avatarUrl: image }, work: { _id: 'w1', title: works[0].title }, chapter: { _id: 'c1', title: 'Sokağın Sonu' }, text: 'ece_kalem bölümüne yorum yaptı: "Bir sonraki sayfayı bekliyorum…"', createdAt, read: false },
    { _id: 'n2', type: 'follow', sender: { _id: 'visitor', kullaniciAdi: 'ece_kalem' }, text: 'ece_kalem seni takip etmeye başladı.', createdAt, read: true },
    { _id: 'n3', type: 'report_update', report: 'decision-1', text: 'Başvuru 0123456789abcdef01234567: Karar yayımlandı.', createdAt, read: false },
    { _id: 'n4', type: 'new_log', text: 'Erişim kalktı', unavailable: true, createdAt, read: false },
  ];
  let empty = false, followError = false, imageError = false, quoteError = false, following = false, followCalls = 0, imageCalls = 0;
  let lostJournalReceipt = false, profileOffline = false, pinnedLogId = null;
  const receipts = new Map();
  const reads = []; const writes = [];
  await page.route('https://profile-qa.invalid/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname.replace('/api', ''), method = req.method();
    if (method === 'GET') reads.push(p); else writes.push({ p, method, body: req.postDataJSON() });
    if (profileOffline && method === 'GET' && (p === '/user/profile' || p.startsWith('/logs/'))) return route.abort('internetdisconnected');
    let data;
    if (p.endsWith('/follow')) { followCalls++; await pause(180); if (followError) return route.fulfill({ status: 500, json: { message: 'Takip denemesi başarısız' } }); following = !following; data = { following, followerCount: following ? 43 : 42 }; }
    else if (p === '/user/avatar' || p === '/user/banner') { imageCalls++; if (imageError) return route.fulfill({ status: 500, json: { message: 'Görsel yüklenemedi' } }); user[p.endsWith('avatar') ? 'avatarUrl' : 'bannerImage'] = method === 'DELETE' ? '' : image; data = { avatarUrl: user.avatarUrl, bannerImage: user.bannerImage }; }
    else if (p === '/auth/me') data = { user };
    else if (p === '/user/profile') { if (method === 'PATCH') Object.assign(user, req.postDataJSON()); data = { user: empty ? { ...user, bio: '', website: '', location: '', avatarUrl: '', bannerImage: '', followers: [], following: [], followerCount: 0, followingCount: 0 } : user, stats: { totalWorks: empty ? 0 : 3, publishedWorks: empty ? 0 : 2, totalWords: 18420, totalViews: 1240 } }; }
    else if (p === '/notifications') data = { items: url.searchParams.has('unread') ? notices.filter(notice => !notice.read) : notices, unreadCount: notices.filter(notice => !notice.read).length };
    else if (p === '/notifications/read-all') { notices.forEach(notice => notice.read = true); data = { ok: true }; }
    else if (p.startsWith('/notifications/')) { notices.find(notice => notice._id === p.split('/')[2]).read = true; data = { ok: true }; }
    else if (p === '/reports/decision-1') data = { report: { _id: 'decision-1', revision: 1, stage: 'decided', decisions: [{ at: createdAt, outcome: 'upheld', action: 'notice', rationale: 'İnceleme tamamlandı.' }] } };
    else if (p === '/reports/mine') data = { sikayetler: [] };
    else if (p.endsWith('/connections')) data = { items: empty ? [] : [{ _id: 'visitor', kullaniciAdi: 'ece_kalem' }], hasMore: false };
    else if (p === '/public/profile/character') data = { user: { ...user, _id: 'character', kullaniciAdi: 'deniz_gece', bannerImage: characterArt, fictionalCharacter: { name: 'Deniz Gece', work: works[0] } } };
    else if (p === '/public/profile/admin-profile') data = { user: { ...user, _id: 'admin-profile', kullaniciAdi: 'Yönetici Yazar', isAdmin: true } };
    else if (p.startsWith('/public/profile/')) { const id = p.split('/')[3]; data = p.endsWith('/works') ? { items: works.filter(w => w.status === 'published').map(({ pendingReviewCount, unpublishedChangesCount, ...w }) => w) } : { user: { ...user, _id: id, kullaniciAdi: id === 'other' ? 'Başka Yazar' : 'ece_kalem', workCount: 2, isFollowedByMe: following, followerCount: following ? 43 : 42, followers: [] } }; }
    else if (p === '/user/works') data = { items: empty ? [] : works };
    else if (p === '/logs' && method === 'POST') {
      const { content, visibility, clientRequestId } = req.postDataJSON();
      assert.ok(clientRequestId);
      if (!receipts.has(clientRequestId)) {
        const item = { _id: `posted-${receipts.size}`, content, author: user, type: 'log', visibility, createdAt, likeCount: 0, commentCount: 0 };
        logs.unshift(item); receipts.set(clientRequestId, item);
        if (lostJournalReceipt) return route.fulfill({ status: 503, json: { message: 'Paylaşımın yanıtı alınamadı.' } });
      }
      data = { item: receipts.get(clientRequestId) };
    }
    else if (p.startsWith('/logs/')) {
      if (p.endsWith('/detail')) data = { item: logs.find(l => l._id === p.split('/')[2]) };
      else if (p.endsWith('/like')) { const log = logs.find(l => l._id === p.split('/')[2]); log.likedByMe = !log.likedByMe; log.likeCount += log.likedByMe ? 1 : -1; data = { likedByMe: log.likedByMe, likeCount: log.likeCount }; }
      else if (p.endsWith('/pin')) { pinnedLogId = req.postDataJSON().pinned ? p.split('/')[2] : null; data = { pinnedLogId }; }
      else if (empty) data = { items: [], hasMore: false };
      else if (url.searchParams.get('page') === '2') data = { items: [{ ...logs[1], _id: 'next-log', content: 'İkinci sayfadaki günlük burada.' }], hasMore: false };
      else data = { items: pinnedLogId ? [logs.find(item => item._id === pinnedLogId), ...logs.filter(item => item._id !== pinnedLogId)].map(item => ({ ...item, isPinned: item._id === pinnedLogId })) : logs, hasMore: true };
    }
    else if (p.startsWith('/quotes/')) { if (quoteError) return route.fulfill({ status: 403, json: { message: 'Bu alıntılara erişilemiyor.' } }); data = { items: empty ? [] : [{ _id: 'quote', text: 'İnsan bazen kendi sesini duymak için yürür.', workTitle: 'Kıyıda Kalanlar', authorName: 'Deniz' }], totalPages: 1 }; }
    else if (p === '/reading-progress') data = { items: [{ story: works[0], chapter: { _id: 'c1', title: 'Sokağın Sonu' }, scrollPosition: 38 }] };
    else if (p === '/library') data = { items: works.filter(w => w.status === 'published') };
    else if (p.startsWith('/reading-lists')) { if (method === 'PATCH') Object.assign(lists[0], req.postDataJSON()); data = { items: empty ? [] : lists }; }
    else return route.fulfill({ status: 404, json: { message: 'Unknown fixture: ' + p } });
    await route.fulfill({ json: data });
  });
  let visit = 0;
  const go = (path = '/profile', theme = 'light') => page.goto(`http://127.0.0.1:5189/?theme=${theme}&visit=${++visit}#${path}`);
  const tab = name => page.getByRole('tab', { name, exact: true });
  try {
    fs.mkdirSync('artifacts/profile', { recursive: true });
    await go(); await page.getByRole('textbox', { name: 'Günlük metni' }).waitFor();
    const workshopArchive = page.getByRole('button', { name: 'Atölye Çalışmalarım', exact: true });
    const adminCrown = page.getByLabel('Yönetici', { exact: true });
    assert.equal(await workshopArchive.count(), 0);
    assert.equal(await adminCrown.count(), 0);
    const banner = page.getByLabel('Profil bannerı').first();
    const beforeMenu = await banner.boundingBox();
    await page.getByRole('button', { name: 'Profil menüsü' }).click();
    await page.getByRole('button', { name: 'Hesap ayarları' }).waitFor();
    assert.deepEqual(await banner.boundingBox(), beforeMenu);
    assert.equal(await page.getByRole('button', { name: 'Yönetim paneli' }).count(), 0);
    await workshopArchive.click();
    await page.waitForURL(url => url.hash === '#/notes?atolye=1');
    await page.getByRole('button', { name: 'Profile dön', exact: true }).click();
    await page.getByRole('textbox', { name: 'Günlük metni' }).waitFor();
    await page.evaluate(() => window.profileAccount({ _id: 'owner', kullaniciAdi: 'deniz_yazar', profileComplete: true, role: 'admin' }));
    await adminCrown.waitFor();
    await page.getByRole('button', { name: 'Profil menüsü' }).click();
    await page.getByRole('button', { name: 'Yönetim paneli' }).waitFor();
    await page.getByRole('button', { name: 'Menüyü kapat' }).click();
    await page.getByRole('button', { name: 'Devamını oku', exact: true }).first().click(); await page.getByRole('button', { name: 'Daha az göster', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Beğen · 3 beğeni', exact: true }).first().click(); await page.getByRole('button', { name: 'Beğeniyi kaldır · 4 beğeni', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Geri dön', exact: true }).count(), 1);
    const headers = reads.filter(p => p === '/user/profile').length;
    assert.equal(reads.includes('/user/works'), false); assert.equal(reads.includes('/library'), false);
    const scroller = page.getByTestId('profile-scroll');
    assert.equal(await page.getByRole('button', { name: 'Daha fazla günlük', exact: true }).count(), 0);
    await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await page.getByText('İkinci sayfadaki günlük burada.', { exact: true }).first().waitFor();
    assert.ok(await page.getByText(/Bugün bir karakterimin sesini/).first().count());
    await tab('Eserler').click(); await page.getByRole('button', { name: 'Şehrin Unuttuğu Sesler, eseri aç' }).waitFor();
    assert.equal(await page.getByText('18.420 kelime', { exact: true }).count(), 0);
    const worksReads = reads.filter(p => p === '/user/works').length;
    await tab('Taslaklar').click(); await page.getByRole('button', { name: 'Yarım Kalan Mektup, atölyeyi aç' }).waitFor();
    assert.equal(await page.getByText('275 kelime', { exact: true }).count(), 0);
    await tab('Günlük').click(); await tab('Eserler').click(); assert.equal(reads.filter(p => p === '/user/works').length, worksReads); assert.equal(reads.filter(p => p === '/user/profile').length, headers);
    await tab('Günlük').click(); await scroller.evaluate(el => { el.scrollTop = 750; }); await pause(100); const previous = await scroller.evaluate(el => el.scrollTop);
    await tab('Alıntılar').evaluate(el => el.click()); await page.getByText('İnsan bazen kendi sesini', { exact: false }).waitFor(); await tab('Günlük').evaluate(el => el.click()); await pause(120); assert.ok(Math.abs(await scroller.evaluate(el => el.scrollTop) - previous) < 4, 'per-tab scroll restoration');
    await go('/profile?tab=library'); await page.getByRole('textbox', { name: 'Günlük metni' }).waitFor();
    assert.equal(await tab('Kütüphanem').count(), 0); assert.equal(await tab('Günlük').getAttribute('aria-selected'), 'true');
    assert.equal(reads.includes('/library'), false); assert.equal(reads.includes('/reading-progress'), false);
    const editor = page.getByRole('textbox', { name: 'Günlük metni' });
    const content = 'Bu sabah defterde kalan cümle. '.repeat(22).trim();
    await editor.fill(content);
    await page.getByRole('button', { name: 'Herkese açık', exact: false }).first().click();
    await page.getByRole('button', { name: 'Takipçilere açık', exact: true }).click();
    await page.getByRole('button', { name: 'Takipçilere açık', exact: false }).first().click();
    await page.getByRole('button', { name: 'Herkese açık', exact: true }).click();
    lostJournalReceipt = true;
    await page.getByRole('button', { name: 'Paylaş', exact: false }).first().click();
    await page.getByText('Paylaşımın yanıtı alınamadı.', { exact: false }).first().waitFor();
    assert.equal(await editor.inputValue(), content);
    profileOffline = true;
    await go(); await editor.waitFor(); assert.equal(await editor.inputValue(), content);
    profileOffline = false;
    await page.getByRole('button', { name: 'Paylaş', exact: false }).first().click();
    await page.getByText('Günlüğün paylaşıldı.', { exact: true }).waitFor();
    assert.equal(await editor.inputValue(), ''); assert.equal(receipts.size, 1);
    const submissions = writes.filter(call => call.p === '/logs' && call.method === 'POST');
    assert.equal(submissions[0].body.clientRequestId, submissions[1].body.clientRequestId);
    const posts = page.getByTestId('feed-post');
    await posts.nth(1).getByRole('button', { name: 'Paylaşım seçenekleri' }).click();
    await posts.nth(1).getByRole('button', { name: 'Günlüğü sabitle', exact: false }).click();
    await page.getByText('Sabitlenen günlük', { exact: true }).waitFor();
    assert.match(await posts.first().innerText(), /ilk kez gerçekten duydum/);
    await page.screenshot({ path: 'artifacts/profile/pinned-journal-light.png' });
    await posts.first().getByRole('button', { name: 'Paylaşım seçenekleri' }).click();
    await posts.first().getByRole('button', { name: 'Sabitlemeyi kaldır', exact: false }).click();
    await page.getByText('Sabitlenen günlük', { exact: true }).waitFor({ state: 'hidden' });
    await go('/profile/visitor?tab=drafts'); await page.getByRole('button', { name: 'Takip et', exact: true }).waitFor(); assert.equal(await tab('Taslaklar').count(), 0); assert.equal(await tab('Kütüphanem').count(), 0); assert.equal(await tab('Günlük').getAttribute('aria-selected'), 'true');
    followError = true; await page.getByRole('button', { name: 'Takip et', exact: true }).click(); await page.getByText('Takip denemesi başarısız').waitFor(); assert.equal(await page.getByRole('button', { name: '42 takipçi' }).count(), 1);
    followError = false; const before = followCalls; await page.getByRole('button', { name: 'Takip et', exact: true }).evaluate(el => { el.click(); el.click(); }); await page.getByRole('button', { name: 'Takip ediliyor' }).waitFor(); assert.equal(followCalls, before + 1); await page.getByRole('button', { name: '43 takipçi' }).waitFor();
    quoteError = true; await tab('Alıntılar').click(); await page.getByText('Erişim kısıtlı', { exact: true }).waitFor(); await tab('Eserler').click(); await page.getByRole('button', { name: 'Şehrin Unuttuğu Sesler, eseri aç' }).waitFor(); quoteError = false;
    await go('/profile'); await editor.waitFor(); await page.getByRole('button', { name: '1 takipçi', exact: true }).click(); await page.getByText('Takipçiler', { exact: true }).waitFor(); await page.getByRole('button', { name: 'ece_kalem', exact: true }).waitFor(); await page.getByRole('button', { name: 'Profile dön', exact: true }).click();
    await page.getByRole('button', { name: '1 takip edilen', exact: true }).click(); await page.getByRole('heading', { name: 'Takip edilenler' }).waitFor(); await page.getByRole('button', { name: 'ece_kalem', exact: true }).waitFor(); await page.getByRole('button', { name: 'Profile dön', exact: true }).click();
    user.bio = 'İstanbul’un sokaklarında hikâyeler topluyorum. '.repeat(16); await go(); await page.getByRole('button', { name: 'Devamını göster' }).click(); await page.getByRole('button', { name: 'Daha az göster' }).waitFor();
    await page.screenshot({ path: 'artifacts/profile/long-bio.png' }); user.bio = 'Kelimelerin peşinde. Biraz şehir, biraz düş, biraz da yol.';
    empty = true; await go('/profile/visitor'); await page.getByText('Bu günlük henüz boş.').waitFor(); await page.screenshot({ path: 'artifacts/profile/empty.png' }); empty = false;
    await go('/profile-edit'); await page.getByLabel('Kullanıcı adı', { exact: true }).waitFor(); imageError = true; const beforeImage = await page.getByLabel('Mevcut banner').getAttribute('style'); await page.getByRole('button', { name: 'Bannerı değiştir' }).click(); await page.getByText('Görsel yüklenemedi').waitFor(); assert.equal(await page.getByLabel('Mevcut banner').getAttribute('style'), beforeImage); assert.equal(imageCalls, 1); imageError = false;
    await page.getByLabel('Kullanıcı adı', { exact: true }).fill('yeni_yazar'); assert.equal(await page.evaluate(() => !!window.profileGuard), true);
    page.once('dialog', dialog => dialog.dismiss()); await page.getByRole('button', { name: 'Geri dön', exact: true }).click(); assert.match(page.url(), /profile-edit/);
    await page.getByRole('button', { name: 'Değişiklikleri kaydet', exact: true }).click(); await page.getByText('Profilin kaydedildi.').waitFor(); assert.equal(user.kullaniciAdi, 'yeni_yazar'); await page.waitForFunction(() => !window.profileGuard);
    page.once('dialog', dialog => dialog.accept()); await page.getByRole('button', { name: 'Bannerı kaldır' }).click();
    await page.getByText('Görsel kaldırıldı.').waitFor(); assert.equal(user.bannerImage, '');
    await page.getByRole('button', { name: 'Bannerı değiştir' }).click(); await page.getByText('Görsel kaydedildi.').waitFor(); assert.equal(user.bannerImage, image);
    await page.screenshot({ path: 'artifacts/profile/profile-edit-390.png' });
    await go('/notifications');
    await page.getByText('Bir sonraki sayfayı bekliyorum…', { exact: true }).waitFor();
    await page.getByText('Şehrin Unuttuğu Sesler · Sokağın Sonu', { exact: true }).waitFor();
    await page.screenshot({ path: 'artifacts/profile/notifications-390.png' });
    assert.equal(await page.getByText('0123456789abcdef01234567', { exact: false }).count(), 0);
    await tab('Okunmamış').click();
    await page.getByRole('button', { name: /Yeni bildirim.*bölümüne yorum yaptı/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /takip etmeye başladı/ }).count(), 0);
    await page.getByRole('button', { name: /Yeni bildirim.*bölümüne yorum yaptı/ }).click();
    await page.waitForURL(/\/read\/w1\/c1.*discussion=comments/);
    await go('/notifications');
    await page.getByRole('button', { name: /Başvuru dosyasına ilişkin bir karar/ }).click();
    await page.getByText('İhlal tespit edildi', { exact: true }).waitFor();
    await go('/notifications'); await page.getByRole('button', { name: /bu bildirimdeki içerik artık açılamıyor/i }).click();
    assert.match(page.url(), /#\/notifications$/);
    assert.equal(notices.find(notice => notice._id === 'n4').read, true);
    notices[0].read = false;
    await go('/notifications'); await page.getByRole('button', { name: 'Tümünü okundu olarak işaretle' }).click();
    await tab('Okunmamış').click(); await page.getByText('Okunmamış bildirim yok.', { exact: true }).waitFor();
    await go('/lists?listId=list1'); await page.getByText('Bu eser artık erişilebilir değil.').waitFor(); await page.getByRole('button', { name: 'Adı, açıklamayı ve gizliliği düzenle' }).click(); await page.getByLabel('Liste adı', { exact: true }).fill('Yeni liste adı'); await page.getByRole('button', { name: 'Liste değişikliklerini kaydet' }).click(); await page.getByText('Yeni liste adı', { exact: true }).first().waitFor(); assert.equal(lists[0].name, 'Yeni liste adı');
    user.kullaniciAdi = 'deniz_yazar';
    for (const width of [320, 390, 1024]) for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 900 }); await go('/profile', theme); await editor.waitFor(); await page.evaluate(() => document.fonts.ready); await pause(100);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); await page.screenshot({ path: `artifacts/profile/owner-${theme}-${width}.png` });
      await tab('Eserler').click(); await page.getByRole('button', { name: 'Şehrin Unuttuğu Sesler, eseri aç' }).waitFor(); await page.screenshot({ path: `artifacts/profile/works-${theme}-${width}.png` });
    }
    await page.setViewportSize({ width: 390, height: 844 }); await go('/profile/visitor', 'dark'); await page.getByRole('button', { name: 'Takip ediliyor' }).waitFor(); await page.screenshot({ path: 'artifacts/profile/visitor-dark.png' });
    await go('/profile?tab=quotes', 'dark'); await page.getByText('İnsan bazen kendi sesini', { exact: false }).waitFor();
    await page.getByRole('button', { name: 'Alıntıyı sil' }).waitFor();
    await page.screenshot({ path: 'artifacts/profile/quotes-dark-390.png' });
    const privateBefore = reads.filter(p => ['/user/works', '/library', '/reading-lists'].includes(p)).length;
    await go('/profile/other?tab=library'); await page.getByRole('heading', { name: 'Başka Yazar' }).waitFor(); assert.equal(reads.filter(p => ['/user/works', '/library', '/reading-lists'].includes(p)).length, privateBefore);
    assert.equal(await adminCrown.count(), 0);
    await page.getByRole('button', { name: 'Profil menüsü' }).click();
    await page.getByRole('button', { name: 'Kullanıcıyı bildir', exact: true }).waitFor();
    assert.equal(await workshopArchive.count(), 0);
    await page.getByRole('button', { name: 'Menüyü kapat' }).click();
    await tab('Okuma listeleri').click(); await page.getByText('Henüz okuma listesi yok.', { exact: true }).waitFor();
    assert.equal(await page.getByText('Yeni liste adı', { exact: true }).count(), 0);
    await go('/profile/admin-profile');
    await page.getByRole('heading', { name: 'Yönetici Yazar', exact: true }).waitFor();
    await adminCrown.waitFor();
    await go('/profile?tab=drafts');
    await page.getByRole('button', { name: 'Yarım Kalan Mektup, atölyeyi aç' }).waitFor();
    await page.waitForFunction(() => {
      const tab = document.querySelector('[role="tab"][aria-selected="true"]');
      const rail = tab?.closest('[role="tablist"]');
      if (!rail) return false;
      const item = tab.getBoundingClientRect(), frame = rail.getBoundingClientRect();
      return item.left >= frame.left && item.right <= frame.right;
    });
    await go('/profile/character', 'dark'); await page.getByRole('heading', { name: 'Deniz Gece', exact: true }).waitFor();
    await page.screenshot({ path: 'artifacts/profile/character-dark.png' });
    await page.getByRole('button', { name: 'Arka planı büyüt' }).click();
    await page.getByLabel('Deniz Gece arka planı').waitFor();
    await page.getByRole('button', { name: 'Arka planı kapat' }).click();
    assert.equal(await tab('Kütüphanem').count(), 0);
    following = false; await page.evaluate(() => window.profileAccount(null)); await page.getByRole('button', { name: 'Takip et', exact: true }).waitFor(); assert.equal(await tab('Kütüphanem').count(), 0);
    await page.evaluate(() => { location.hash = '/profile'; }); await page.getByRole('button', { name: 'Giriş yap', exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Profili düzenle' }).count(), 0);
    assert.deepEqual(errors, []); console.log('PASS profile and notifications: journal, tabs, menu roles, connections, privacy, themes, profile image edits, unread, chapter and report links.');
  } catch (error) { console.error(errors); console.error((await page.locator('body').innerText()).slice(0, 3500)); await page.screenshot({ path: 'artifacts/profile/failure.png' }); throw error; }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
