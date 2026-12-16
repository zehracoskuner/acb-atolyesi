// Screens use the production React Native components and isolated browser fixtures.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');

const base = process.env.DESIGN_TEST_URL || 'http://127.0.0.1:5186';
const output = path.resolve(process.env.DESIGN_SCREENSHOT_DIR || 'artifacts/profile-theme-explore');
const palettes = [['Klasik', 'classic'], ['Kehribar', 'vanilla'], ['Leylak', 'lilac'], ['Bulut mavisi', 'sky']];
const modes = {
  light: { label: 'Açık', background: 'rgb(245, 239, 227)', input: 'rgb(255, 252, 245)', nav: 'rgb(251, 244, 231)' },
  dark: { label: 'Koyu', background: 'rgb(14, 24, 36)', input: 'rgb(20, 33, 45)', nav: 'rgb(18, 32, 45)' },
};
const date = '2026-12-02T10:30:00Z';
const work = { _id: 'visual-1', title: 'Şehrin Unuttuğu Sesler', status: 'published', author: { _id: 'visual-author', kullaniciAdi: 'deniz_yazar' } };
const chapter = { _id: 'visual-chapter', title: 'Sokağın Sonundaki Işık', order: 1, contentVersion: 'visual-1', status: 'published',
  blocks: [{ id: 'p1', index: 0, text: 'Sabah, şehrin henüz kendine gelmediği bir saatte başladı.',
    html: '<p>Sabah, şehrin henüz kendine gelmediği bir saatte başladı.</p>' }] };
const writer = { _id: 'visual-commenter', kullaniciAdi: 'ipek_yazar' };
const journal = { _id: 'visual-log', type: 'log', visibility: 'public', author: writer, createdAt: date, likeCount: 3, commentCount: 1,
  content: 'Bugün keşfettiğim sokaktan geçen herkes, başka bir hikâyeye gidiyor gibiydi.' };
const contact = { _id: 'visual-comment', author: writer, createdAt: date, content: 'Bu bölümde ışığın betimlenişini çok sevdim.',
  replies: [{ _id: 'visual-reply', author: work.author, createdAt: date, content: 'Bunu duymak çok güzel.' }] };

function fixture(route) {
  const { pathname: url, searchParams } = new URL(route.request().url());
  let json = { items: [], hasMore: false };
  if (url === '/api/feed/top-logs' || url === '/api/feed') json = { items: [journal], hasMore: false };
  if (url === '/api/works/discover') json = { items: [work], pagination: { page: 1, total: 1, totalPages: 1 } };
  if (url === '/api/works/visual-1' || url === '/api/public/works/visual-1') json = { item: work };
  if (url === '/api/public/works/visual-1/chapters') json = { items: [chapter] };
  if (url === '/api/public/works/visual-1/chapters/visual-chapter') json = { item: chapter };
  if (url === '/api/inline-comments') json = { counts: {}, detachedCount: 0 };
  if (url === '/api/comments/chapter/visual-chapter') json = searchParams.has('summary') ? { total: 1 } : { items: [contact] };
  if (url.startsWith('/api/comments/work/')) json = { items: [contact] };
  if (url === '/api/chapters/visual-chapter/like/check') json = { liked: false, likeCount: 0 };
  if (url === '/api/reading-progress/visual-1') json = { found: false };
  if (url === '/api/library/check/visual-1') json = { inLibrary: false };
  if (url === '/api/notes') json = { items: [{ _id: 'visual-note', title: 'İlk taslak', content: 'Not defterinden bir satır.', updatedAt: date }] };
  if (url === '/api/characters') json = { items: [
    { _id: 'visual-ada', name: 'Ada', x: 180, y: 180, role: 'Başkahraman' },
    { _id: 'visual-ipek', name: 'İpek', x: 360, y: 340, role: 'Anlatıcı' },
  ] };
  if (url === '/api/relationships') json = { items: [{ _id: 'friendship', from: 'visual-ada', to: 'visual-ipek', type: 'friendship' }] };
  if (url === '/api/reading-bookmarks') json = { items: [mark] };
  if (url === '/api/mobile/tools/exercise' && route.request().method() === 'POST') {
    const { draftId, recordId, data } = route.request().postDataJSON();
    json = { saved: { recordId: recordId || draftId, version: 'fixture-version', data } };
  }
  return route.fulfill({ json });
}

const mark = { id: 'visual-mark', chapterId: chapter._id, workId: work._id, chapterTitle: chapter.title, workTitle: work.title,
  version: chapter.contentVersion, changedAt: Date.parse(date), createdAt: Date.parse(date), location: { scrollPosition: 26 }, color: 'honey', note: 'Işığın izini sür.' };

async function editorRetainsDraft(page, editor, waitForCanvas) {
  await editor.fill('İstanbul, çığ, öykü: ekrandaki taslak.');
  const selection = await editor.evaluate(element => {
    const doc = element.ownerDocument;
    doc.documentElement.dataset.appearanceQa = 'same-editor';
    const text = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
    const range = doc.createRange();
    range.setStart(text, Math.min(8, text.length));
    range.collapse(true);
    const current = doc.getSelection();
    current.removeAllRanges();
    current.addRange(range);
    return current.anchorOffset;
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await waitForCanvas(modes.dark.background);
  await editor.evaluate((element, background) => {
    if (getComputedStyle(element.ownerDocument.body).backgroundColor !== background) {
      return new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (getComputedStyle(element.ownerDocument.body).backgroundColor !== background) return;
          clearTimeout(timeout); observer.disconnect(); resolve();
        });
        const timeout = setTimeout(() => { observer.disconnect(); reject(new Error('Editörün koyu yüzeyi uygulanmadı.')); }, 4000);
        observer.observe(element.ownerDocument.body, { attributes: true });
      });
    }
  }, modes.dark.input);
  assert.equal(await editor.textContent(), 'İstanbul, çığ, öykü: ekrandaki taslak.');
  assert.deepEqual(await editor.evaluate(element => {
    const doc = element.ownerDocument;
    return [doc.documentElement.dataset.appearanceQa, doc.getSelection().anchorOffset];
  }), ['same-editor', selection]);
  await page.emulateMedia({ colorScheme: 'light' });
  await waitForCanvas(modes.light.background);
}

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.MOBILE_EDITOR_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://visual-qa.invalid/**', fixture);
    await page.addInitScript(({ work, chapter, mark }) => {
      const account = 'visual-author';
      localStorage.setItem('reading-bookmarks.v2:' + account, JSON.stringify([mark]));
      localStorage.setItem(`downloaded-reading.v1:${account}:${work._id}:${chapter._id}:meta`, JSON.stringify({
        work, chapter: { _id: chapter._id, order: chapter.order, title: chapter.title, contentVersion: chapter.contentVersion },
        file: '123-qa.json', savedAt: mark.changedAt,
      }));
    }, { work, chapter, mark });
    const root = page.getByTestId('appearance-preview-root');
    const screenshot = async (name, mode) => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(output, `theme-${name}-${mode}.png`) });
    };
    const go = hash => page.evaluate(value => { location.hash = value; }, hash);
    const heading = name => page.getByRole('heading', { name, exact: true }).first();
    const button = name => page.getByRole('button', { name, exact: true }).first();
    const radio = name => page.getByRole('radio', { name, exact: true });
    const text = name => page.getByText(name, { exact: true }).first();
    const frame = page.frameLocator('iframe[title="Yerel yazı alanı"]');
    const writerEditor = frame.locator('#editor');
    const color = locator => locator.evaluate(node => getComputedStyle(node).backgroundColor);
    const waitForCanvas = background => page.waitForFunction(value => {
      const element = document.querySelector('[data-testid="appearance-preview-root"]');
      return element && getComputedStyle(element).backgroundColor === value;
    }, background);
    const noHorizontalOverflow = label => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      .then(result => assert.equal(result, true, label));
    await mkdir(output, { recursive: true });
    await page.goto(`${base}/?appearanceQA=1#/settings`);

    const screens = [
      ['feed', '/', page.getByTestId('feed-screen')],
      ['explore', '/explore', heading('Keşfet')],
      ['profile', '/profile', heading('deniz_yazar')],
      ['library', '/library', heading('Kütüphane')],
      ['exercises', '/atolye', heading('Yazı Atölyesi')],
      ['work', '/work/visual-1', text('Açıklama')],
      ['work-studio', '/studio/visual-1', heading('Proje araçları')],
      ['writer', '/write/visual-chapter', writerEditor],
      ['characters', '/characters/visual-1/map', page.getByLabel('Karakter ara', { exact: true })],
      ['notes', '/notes', heading('Not defteri')],
      ['notifications', '/notifications', heading('Bildirimler')],
      ['settings', '/settings', heading('Ayarlar')],
      ['login', '/auth/login', page.getByLabel('E-posta', { exact: true })],
      ['register', '/auth/register', page.getByLabel('Kullanıcı adı', { exact: true })],
      ['profile-edit', '/profile-edit', page.getByLabel('Biyografi', { exact: true })],
      ['journals', '/compose', page.getByRole('textbox', { name: 'Günlük metni', exact: true })],
      ['comments', '/discussion/visual-1', text(contact.content)],
      ['bookmarks', '/reading-collection?kind=marks', heading('Ayraçlarım')],
      ['downloads', '/reading-collection?kind=downloads', heading('İndirilen eserler')],
      ['reader', '/read/visual-1/visual-chapter', frame.getByText(chapter.blocks[0].text, { exact: true })],
      ['studio', '/studio', heading('Çalışmalarım')],
    ];
    for (const [scheme, mode] of Object.entries(modes)) {
      await go('/settings');
      await radio(mode.label).click();
      await waitForCanvas(mode.background);
      await page.waitForFunction(value => localStorage.getItem('acb.appearance') === value, scheme);
      for (const [name, route, marker] of screens) {
        await go(route);
        await marker.waitFor();
        await noHorizontalOverflow(`${name} / ${scheme}`);
        if (name === 'feed') assert.equal(await color(marker), mode.background);
        if (name === 'writer') assert.equal(await writerEditor.evaluate(el => getComputedStyle(el.ownerDocument.body).backgroundColor), mode.input);
        if (name === 'work') await button('Okumaya başla').waitFor();
        if (name === 'reader') assert.equal(await marker.evaluate(el => getComputedStyle(el.ownerDocument.documentElement).backgroundColor), 'rgb(246, 243, 236)');
        await screenshot(name, scheme);
        console.log(`OK ${name} ${scheme}`);
      }
      const nav = page.getByRole('tablist', { name: 'Alt gezinme' });
      assert.equal(await color(nav), mode.nav);
      await go('/');
      await page.getByRole('tab', { name: /Karakterler Çevrimiçi.*Beta/ }).click();
      await text('Beta').waitFor();
      await screenshot('characters-online', scheme);
      await go('/atolye');
      await button('Rastgele egzersiz').click();
      await writerEditor.waitFor();
      await screenshot('exercise-editor', scheme);
      await button('Egzersizi kapat').click();
      await writerEditor.waitFor({ state: 'hidden' });
      await go('/discussion/visual-1');
      await button('Yanıtla').click();
      await page.getByLabel('Yanıtın', { exact: true }).waitFor();
      await screenshot('replies', scheme);
    }

    await go('/settings');
    await radio('Sistem').click();
    await waitForCanvas(modes.light.background);
    await context.setOffline(true);
    for (const [name, id] of palettes) {
      await radio(name).click();
      await page.waitForFunction(value => localStorage.getItem('acb.palette') === value, id);
      await waitForCanvas(modes.light.background);
      await page.emulateMedia({ colorScheme: 'dark' });
      await waitForCanvas(modes.dark.background);
      await screenshot('palette-' + id, 'dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await waitForCanvas(modes.light.background);
      await screenshot('palette-' + id, 'light');
    }
    await context.setOffline(false);
    await page.reload();
    const selectedBorder = locator => locator.evaluate(el => getComputedStyle(el).borderTopColor);
    assert.equal(await selectedBorder(radio('Bulut mavisi')), 'rgb(54, 86, 113)');
    assert.equal(await selectedBorder(radio('Sistem')), 'rgb(54, 86, 113)');
    await page.emulateMedia({ colorScheme: 'light' });
    await radio('Koyu').click();
    await page.waitForFunction(() => localStorage.getItem('acb.appearance') === 'dark');
    await page.reload();
    await waitForCanvas(modes.dark.background);
    await page.emulateMedia({ colorScheme: 'dark' });
    await radio('Açık').click();
    await page.waitForFunction(() => localStorage.getItem('acb.appearance') === 'light');
    await page.reload();
    await waitForCanvas(modes.light.background);
    await radio('Sistem').click();
    await page.emulateMedia({ colorScheme: 'light' });
    await waitForCanvas(modes.light.background);

    await go('/compose');
    const journalInput = page.getByRole('textbox', { name: 'Günlük metni', exact: true });
    await journalInput.fill('İstanbul, çığ, öykü: yeniden açılış taslağı.');
    await button('Herkese açık').click();
    await button('Yalnızca ben').click();
    await button('Paylaş').click({ trial: true });
    await page.reload();
    await button('Yalnızca ben').waitFor();
    assert.equal(await journalInput.inputValue(), 'İstanbul, çığ, öykü: yeniden açılış taslağı.');

    await go('/write/visual-chapter');
    await writerEditor.waitFor();
    await editorRetainsDraft(page, writerEditor, waitForCanvas);
    await go('/atolye');
    await button('Rastgele egzersiz').click();
    await writerEditor.waitFor();
    await editorRetainsDraft(page, writerEditor, waitForCanvas);

    for (const width of [320, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [name, route, marker] of screens) {
        await go(route);
        await marker.waitFor();
        await noHorizontalOverflow(`${name} / ${width}px`);
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS light/dark pairs, compact and wide layouts, offline appearance persistence, device mode changes, reader independence and in-place editor drafts');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
