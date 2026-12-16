// Real mobile components in RN Web with isolated HTTP fixtures.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const out = path.resolve(process.env.EXPLORE_TEST_OUTPUT || 'artifacts/profile-theme-explore');
const base = process.env.EXPLORE_TEST_URL || 'http://127.0.0.1:5188';
fs.mkdirSync(out, { recursive: true });

const author = { _id: 'writer', kullaniciAdi: 'deniz_yazar', bio: 'Kelimelerle dünya kuruyorum.' };
const character = { _id: 'character', kullaniciAdi: 'ada', fictionalCharacter: { name: 'Ada Deniz' } };
const titles = ['Şehrin Unuttuğu Sesler', 'Bir Başka Gökyüzü', 'Kıyıda Kalanların Anlattığı Çok Uzun ve Unutulmaz Bir Gökyüzü Hikâyesi', 'Geceye Açılan Kapı'];
const description = 'Unutulmuş bir sokak, yarım kalmış bir mektup. Her adımda yeniden başlayan bir hikâye.';
const works = Array.from({ length: 1000 }, (_, i) => ({ _id: `book-${i}`, title: titles[i] || `Hikâye ${i + 1}`,
  author, description: i % 3 === 0 ? description : '', genres: [i % 2 ? 'Gotik' : 'Fantastik'], chapterCount: 3, status: 'published',
  coverImage: i === 1 ? 'https://visual-qa.invalid/broken.jpg' : i === 3 ? 'https://visual-qa.invalid/cover.png' : '' }));
const requests = [], library = new Set();
let size = 8, removed, failCatalog = false, duplicateSecondPage = false;
const lower = value => value.toLocaleLowerCase('tr-TR');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const pageOf = (items, q) => {
  const limit = Number(q.get('limit')) || 20, page = Number(q.get('page')) || 1;
  const slice = items.slice((page - 1) * limit, page * limit);
  if (duplicateSecondPage && page === 2 && slice.length && items[limit - 1]) slice.unshift(items[limit - 1]);
  return { items: slice, pagination: { page, total: items.length, totalPages: Math.ceil(items.length / limit) } };
};

async function fixture(route) {
  const request = route.request(), url = new URL(request.url()), p = url.pathname.replace(/^\/api/, ''), q = url.searchParams;
  requests.push({ p, q: Object.fromEntries(q), method: request.method() });
  const send = (json, status = 200) => route.fulfill({ status, json });
  if (url.pathname === '/broken.jpg') return route.fulfill({ status: 404, body: '' });
  if (url.pathname === '/cover.png') return route.fulfill({ path: path.resolve('assets/icon.png'), contentType: 'image/png' });
  if (p === '/works/discover') {
    const publicWorks = works.slice(0, size).filter(work => work._id !== removed);
    const term = q.get('q'), genre = q.get('genre');
    if (term === 'eski') { await pause(950); return send(pageOf([{ ...works[0], _id: 'old', title: 'Eski yanıt' }], q)); }
    if (term === 'yeni') return send(pageOf([{ ...works[0], _id: 'new', title: 'Yeni yanıt' }], q));
    if (failCatalog || term === 'hata') return send({ message: 'Eserler şu an yüklenemedi.' }, 503);
    const filtered = publicWorks.filter(work => (!genre || work.genres.includes(genre)) && (!term || [work.title, work.author.kullaniciAdi, ...work.genres].some(value => lower(value).includes(lower(term)))));
    const result = pageOf(q.get('sort') === 'newest' ? filtered.reverse() : filtered, q);
    if (q.get('catalog') === '1' && result.pagination.page === 1) {
      result.catalog = { availableCount: publicWorks.length, showFilters: publicWorks.length > 10, stage: publicWorks.length <= 10 ? 'small' : 'browse',
        genres: ['Fantastik', 'Gotik'].map(value => ({ genre: value, count: publicWorks.filter(work => work.genres.includes(value)).length })) };
    }
    return send(result);
  }
  if (p === '/search/users') {
    const people = q.get('scope') === 'characters' ? [character] : q.get('scope') === 'users' ? [author] : [author, character];
    return send(pageOf(people.filter(person => lower(person.fictionalCharacter?.name || person.kullaniciAdi).includes(lower(q.get('q') || ''))), q));
  }
  if (p.startsWith('/public/profile/')) {
    const id = p.split('/')[3];
    if (p.endsWith('/works')) return send({ items: [] });
    return send({ user: [author, character].find(person => person._id === id) });
  }
  if (p.startsWith('/library/check/')) return send({ inLibrary: library.has(p.split('/').pop()) });
  if (p === '/library' && request.method() === 'POST') { library.add(request.postDataJSON().workId); return send({}); }
  if (p.startsWith('/public/works/')) {
    const id = p.split('/')[3];
    return send(p.endsWith('/chapters') ? { items: [{ _id: 'chapter', title: 'Yayımlanmış bölüm' }] } : { item: works.find(work => work._id === id) });
  }
  if (p.startsWith('/reading-progress')) return send({ found: false, items: [] });
  return send({ items: [] });
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.MOBILE_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://visual-qa.invalid/**', fixture);
  const search = page.getByRole('textbox', { name: 'Eser, kişi veya karakter ara' });
  const discovery = page.getByTestId('discovery-scroll');
  const workResults = page.getByTestId('work-results');
  const peopleResults = page.getByTestId('writer-results');
  const book = (list, title) => list.getByRole('button', { name: `${title}, ${author.kullaniciAdi}, eseri aç`, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const screenshot = name => page.screenshot({ path: path.join(out, name), animations: 'disabled' });
  const clear = () => page.getByRole('button', { name: 'Aramayı temizle' }).click();
  let visit = 0;
  const open = async (params = '') => {
    await page.goto(`${base}/?visit=${++visit}&${params}#/explore`);
    if (size) await book(discovery, titles[0]).waitFor();
    else await discovery.getByText('Henüz yayımlanmış bir eser yok.').waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  const assertNoOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  try {
    size = 0; await open(); await screenshot('explore-empty.png');
    size = 1; await open(); assert.equal(await discovery.getByTestId('work-row').count(), 1);
    size = 10; await open();
    assert.equal(await page.getByRole('button', { name: 'Tüm türler', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Son güncellenenler', exact: true }).count(), 0);
    await book(discovery, titles[0]).getByText(description).waitFor();
    await book(discovery, titles[1]).getByTestId('cover-placeholder').waitFor();
    const first = await book(discovery, titles[0]).boundingBox();
    const second = await book(discovery, titles[1]).boundingBox();
    assert.ok(first.x === second.x && first.y < second.y);
    assert.equal(await book(discovery, titles[0]).count(), 1);
    assert.ok(!requests.some(request => request.p.startsWith('/feed/')));
    await screenshot('explore-phone-light.png');
    console.log('PASS: empty and small catalogs, independent vertical rows, existing metadata and cover fallback.');

    for (const [name, width, height, params] of [['explore-phone-dark.png', 390, 844, 'theme=dark'],
      ['explore-tablet.png', 1024, 900, ''], ['explore-large-text.png', 320, 760, 'fontScale=1.8']]) {
      await page.setViewportSize({ width, height }); await open(params); await assertNoOverflow(); await screenshot(name);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    size = 11; await open();
    await page.getByRole('button', { name: 'Tüm türler', exact: true }).click();
    await page.getByRole('button', { name: 'Gotik', exact: true }).click();
    await book(discovery, titles[1]).waitFor();
    assert.equal(await book(discovery, titles[0]).count(), 0);
    await page.getByRole('button', { name: 'Son güncellenenler', exact: true }).click();
    await page.getByRole('button', { name: 'Yeni yayımlananlar', exact: true }).click();
    await book(discovery, 'Hikâye 10').waitFor();
    assert.match(await discovery.getByTestId('work-row').first().getAttribute('aria-label'), /^Hikâye 10,/);
    assert.ok(requests.some(request => request.q.sort === 'newest' && request.q.genre === 'Gotik'));
    await screenshot('explore-filtered.png');
    console.log('PASS: metadata-controlled filters, populated genres and server-side sort.');

    await open(); await search.fill('ŞEHRİN'); await tab('Eserler').click();
    await book(workResults, titles[0]).waitFor();
    assert.ok(requests.some(request => request.p === '/works/discover' && request.q.q === 'ŞEHRİN'));
    await search.fill('eski');
    await page.waitForRequest(request => new URL(request.url()).searchParams.get('q') === 'eski');
    await search.fill('yeni'); await book(workResults, 'Yeni yanıt').waitFor(); await pause(1050);
    assert.equal(await book(workResults, 'Eski yanıt').count(), 0);
    await search.fill('yok'); await workResults.getByText('Eser bulunamadı.').waitFor();
    await search.fill('hata'); await workResults.getByText('Eserler şu an yüklenemedi.').waitFor();
    await search.fill('deniz'); await tab('Tüm sonuçlar').click();
    await book(peopleResults, titles[0]).waitFor();
    await peopleResults.getByRole('button', { name: `${author.kullaniciAdi}, yazar profilini aç`, exact: true }).waitFor();
    await peopleResults.getByRole('button', { name: 'Ada Deniz, kurgusal karakter profilini aç', exact: true }).waitFor();
    await tab('Karakterler').click();
    await peopleResults.getByRole('button', { name: 'Ada Deniz, kurgusal karakter profilini aç', exact: true }).click();
    await page.waitForURL(url => url.hash === '#/profile/character');
    await page.getByRole('button', { name: 'Geri', exact: true }).first().click();
    assert.equal(await search.inputValue(), 'deniz');
    await clear(); await book(discovery, titles[0]).waitFor();
    console.log('PASS: debounced Turkish work search, independent people/character searches and empty/error handling.');

    size = 1000; duplicateSecondPage = true; await open();
    const mountedCount = await discovery.getByTestId('work-row').count();
    assert.ok(mountedCount <= 20);
    const pageTwo = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname.endsWith('/works/discover') && url.searchParams.get('page') === '2';
    });
    await discovery.evaluate(element => { element.scrollTop = element.scrollHeight; element.dispatchEvent(new Event('scroll')); });
    await Promise.race([pageTwo, pause(800)]);
    if (!requests.some(request => request.p === '/works/discover' && request.q.page === '2')) {
      await discovery.getByRole('button', { name: 'Daha fazla eser', exact: true }).click();
    }
    await pageTwo;
    await book(discovery, 'Hikâye 21').waitFor();
    assert.ok(await book(discovery, 'Hikâye 20').count() <= 1);
    assert.ok(requests.filter(request => request.p === '/works/discover').every(request => request.q.limit === '20'));

    size = 8; duplicateSecondPage = false; await open();
    await discovery.getByRole('button', { name: `${titles[0]} seçenekleri`, exact: true }).click();
    await page.getByRole('button', { name: 'Kütüphaneme ekle', exact: true }).click();
    await page.getByText('Kütüphanende kayıtlı.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Menüyü kapat', exact: true }).click();
    await book(discovery, titles[0]).click(); await page.waitForURL(url => url.hash === '#/work/book-0');
    await page.getByText(titles[0], { exact: true }).last().waitFor();
    removed = 'book-0';
    await page.getByRole('button', { name: 'Geri', exact: true }).first().click();
    await book(discovery, titles[1]).waitFor();
    assert.equal(await book(discovery, titles[0]).count(), 0);
    removed = undefined;
    failCatalog = true;
    await page.reload(); await discovery.getByText('Eserler şu an yüklenemedi.').waitFor();
    failCatalog = false;
    await discovery.getByRole('button', { name: 'Tekrar dene', exact: true }).click();
    await book(discovery, titles[0]).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: 1,000-work fixture uses paged virtualized rows; duplicates, retry, library and unpublication verified.');
  } catch (error) {
    await screenshot('explore-failure.png');
    fs.writeFileSync(path.join(out, 'explore-failure-requests.json'), JSON.stringify(requests.slice(-30), null, 2));
    console.error('Page errors:', errors);
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
