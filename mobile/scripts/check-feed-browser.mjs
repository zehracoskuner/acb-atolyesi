import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { checkAdmin } from './feed-preview/check-admin.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const qa = path.join(root, 'scripts/feed-preview'), adapter = path.join(qa, 'adapters.jsx');
const { createServer } = await import(pathToFileURL(path.join(root, '../frontend/node_modules/vite/dist/node/index.js')).href);
const html = (await readFile(path.join(root, 'scripts/design-preview/index.html'), 'utf8')).replaceAll('Z:/acbAstra/mobile', root.replaceAll('\\', '/').replace(/\/$/, ''));
const server = await createServer({ configFile: false, root: qa, cacheDir: path.join(root, '.tools/feed-vite'), esbuild: { jsx: 'automatic' },
  optimizeDeps: { include: ['react', 'react/jsx-dev-runtime', 'react-dom/client', 'react-native-web', '@react-native-async-storage/async-storage', 'react-native-render-html'] },
  plugins: [{ name: 'qa-index', configureServer(server) { server.middlewares.use((req, res, next) => { if (req.url === '/' || req.url?.startsWith('/?')) { res.setHeader('Content-Type', 'text/html'); res.end(html); } else next(); }); } }],
  server: { host: '127.0.0.1', port: 5199, strictPort: true, fs: { allow: [root] } },
  resolve: { dedupe: ['react', 'react-dom'], extensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js', '.json'], alias: [
    { find: /^react-native$/, replacement: path.join(qa, 'native.jsx') },
    { find: /^(?:.*\/)?(session|sync|images|push)$/, replacement: adapter },
    { find: /^expo-router$/, replacement: adapter }, { find: /^@react-navigation\/native$/, replacement: adapter },
    { find: /^expo-haptics$/, replacement: adapter },
    { find: /^@expo\/vector-icons$/, replacement: path.join(root, 'scripts/design-preview/icons.jsx') },
    { find: /^react-native-safe-area-context$/, replacement: path.join(root, 'scripts/design-preview/safe-area.jsx') },
  ] }, define: { global: 'globalThis', 'process.env': JSON.stringify({ NODE_ENV: 'development', EXPO_PUBLIC_API_URL: 'https://feed-qa.invalid/api' }) },
});
let browser;
const output = path.join(root, 'artifacts/feed'); await mkdir(output, { recursive: true });
const comparison = process.env.FEED_COMPARISON;
if (comparison && !['before', 'after'].includes(comparison)) throw new Error('FEED_COMPARISON must be before or after.');
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.MOBILE_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); const errors = [];
  await page.addInitScript(() => { window.process = { env: { NODE_ENV: 'development', EXPO_PUBLIC_API_URL: 'https://feed-qa.invalid/api' } }; });
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  if (process.env.MOBILE_ADMIN_TEST === '1') {
    await checkAdmin(page, output);
    assert.deepEqual(errors, []);
  } else {
  const avatarUrl = 'https://feed-qa.invalid/avatars/writer.png';
  const author = { _id: 'writer', kullaniciAdi: 'ece_kalem', avatarUrl }, viewer = { _id: 'viewer', kullaniciAdi: 'deniz_yazar' };
  const logId = '100000000000000000000001';
  const logTitle = 'Bugün bir karakterimin sesini ilk kez duydum.';
  const work = { _id: 'book', title: 'Şehrin Unuttuğu Sesler', status: 'published' };
  const chapterCover = 'https://feed-qa.invalid/covers/chapter.png';
  await page.route(chapterCover, route => route.fulfill({ path: path.join(root, 'assets/brand-mark.png') }));
  await page.route(avatarUrl, route => route.fulfill({ path: path.join(root, 'assets/brand-mark.png') }));
  const entry = (id, content, extra = {}) => ({ _id: id, type: 'log', content, createdAt: '2026-10-29T10:00:00Z', author, visibility: 'public', likeCount: 12, likedByMe: false, commentCount: 0, ...extra });
  const character = { _id: 'pilot', kullaniciAdi: 'ada_deniz', displayName: 'Ada Deniz' };
  const characterEntries = Array.from({ length: 19 }, (_, index) => entry(`pilot-${index}`, `Pilot paylaşımı ${index}. Bugün romanın kapısını araladım.`, {
    author: character, fictionalCharacter: { name: character.displayName, work },
  }));
  const realPilotFile = process.env.FEED_PILOT_FILE;
  const realPilot = realPilotFile ? JSON.parse(await readFile(realPilotFile, 'utf8')) : null;
  let logs = [entry(logId, `${logTitle}\nBazen hikâyeyi ilerletmek için biraz dinlemek gerekiyor.`, { relatedWork: work }),
    entry('long', Array.from({ length: 7 }, (_, i) => `${i + 1}. Cümle`).join('\n'), { visibility: 'followers', commentCount: undefined }),
    ...Array.from({ length: 35 }, (_, i) => entry(`log-${i}`, `Günlük ${i}. Bugün defterimde yeni bir sayfa açtım.`))];
  let chapters = [{ _id: 'chapter', type: 'chapter', author, createdAt: '2026-10-29T09:00:00Z', work: { ...work, coverImage: chapterCover }, chapter: { _id: 'chapter', title: 'Denize Bakan Pencere', order: 4 }, likeCount: 0, likedByMe: false }];
  let postCount = 0, likeCount = 0, failPost = false, failLikeReceipt = false, failComment = false, unavailable = false;
  const commentsByLog = new Map();
  const workComments = [{ _id: 'work-comment', author, content: 'Son bölümdeki diyalog çok doğaldı.', replies: [] }];
  let workReplyParent;
  let conversationEnabled = null, workEnabled = null;
  const feedRequests = [];
  const notificationReads = [];
  let betaError = false, betaEmpty = false, realPilotMode = false, communityError = false, communityEmpty = false;
  await page.route('https://feed-qa.invalid/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname.replace('/api', ''), method = req.method();
    const reply = (body, status = 200) => route.fulfill({ json: body, status });
    if (p === '/feed') {
      const offset = Number(url.searchParams.get('cursor')) || 0;
      feedRequests.push({ type: 'community', offset });
      if (comparison) return reply({ items: [], hasMore: false, nextCursor: null, followingCount: 0 });
      if (feedRequests.length === 1) await new Promise(resolve => setTimeout(resolve, 500));
      if (communityError) return reply({ message: 'Test: topluluk yenilenemedi.' }, 503);
      const items = communityEmpty ? [] : [logs[0], characterEntries[0], ...chapters, ...logs.slice(1)].filter(Boolean);
      return reply({ items: items.slice(offset, offset + 15), hasMore: items.length > offset + 15, nextCursor: items.length > offset + 15 ? String(offset + 15) : null, followingCount: 1 });
    }
    if (p === '/public/characters-online/logs') {
      const number = Number(url.searchParams.get('page'));
      feedRequests.push({ type: 'characters', number, activeOnly: url.searchParams.get('activeOnly') });
      if (realPilotMode) return reply(realPilot.logs);
      if (number === 1) await new Promise(resolve => setTimeout(resolve, 500));
      if (betaError) return reply({ message: 'Test: karakterler yüklenemedi.' }, 503);
      const items = betaEmpty ? [] : characterEntries;
      return reply({ items: items.slice((number - 1) * 15, number * 15), hasMore: items.length > number * 15 });
    }
    if (p === '/public/characters-online') return reply({ items: realPilotMode ? [realPilot.pilot] : [{ id: character._id, name: character.displayName, work }], hasMore: false });
    if (p === '/notifications') {
      const createdAt = '2026-10-29T12:00:00Z';
      return reply({ unreadCount: 3 - notificationReads.length, items: [
        { _id: 'journal', type: 'log_comment', text: 'Bir yorum yazıldı.', log: logId, sender: author },
        { _id: 'paragraph', type: 'comment', text: 'Paragraf yorumuna yanıt verildi.', work, chapter: { _id: 'chapter', title: 'Denize Bakan Pencere' }, passageId: 'passage-anchor', inlineCommentId: 'inline-reply', sender: viewer },
        { _id: 'vanished', type: 'new_log', text: 'Bir günlük paylaşıldı.', log: 'vanished-log' },
      ].map(item => ({ ...item, createdAt, read: notificationReads.includes(item._id) })) });
    }
    if (p.match(/^\/notifications\/(journal|paragraph|vanished)\/read$/)) {
      notificationReads.push(p.split('/')[2]);
      return reply({ read: true });
    }
    if (p === '/notifications/preferences') {
      if (url.searchParams.get('section') === 'works') {
        const preference = { kind: 'chapters', id: work._id, title: work.title, enabled: workEnabled };
        return reply({ items: workEnabled === null ? [] : [preference], recent: [], hasMore: false });
      }
      const preference = { kind: 'log', id: logId, title: logTitle, subtitle: 'Günlük sohbeti', enabled: conversationEnabled };
      const recent = url.searchParams.get('recent')?.split(',').includes(`log:${logId}`);
      return reply({ items: conversationEnabled === false ? [preference] : [], recent: recent && conversationEnabled === null ? [preference] : [], hasMore: false });
    }
    if (p === `/notifications/preferences/log/${logId}`) {
      if (method === 'PUT') conversationEnabled = req.postDataJSON().enabled;
      return reply({ enabled: conversationEnabled });
    }
    if (p === '/notifications/preferences/chapters/book') {
      if (method === 'PUT') workEnabled = req.postDataJSON().enabled;
      return reply({ enabled: workEnabled });
    }
    if (p === '/search/works') return reply({ items: [work], pagination: { totalPages: 1 } });
    if (p === '/user/profile') return reply({ user: viewer, stats: { totalWords: 0, totalViews: 0 } });
    if (p === `/public/profile/${author._id}`) return reply({ user: author });
    if (p === `/public/profile/${character._id}`) return reply({ user: { ...character, fictionalCharacter: { name: character.displayName, work } } });
    if (p === '/user/email-change') return reply({ hasPassword: true, pending: null });
    if (p === '/mobile/config') return reply({ legal: [] });
    if (p === '/comments/work/book') {
      if (method === 'GET') return reply({ items: workComments, pages: 1 });
      const { parentId, content } = req.postDataJSON();
      workReplyParent = parentId;
      const item = { _id: 'work-reply', content, author: viewer };
      workComments[0].replies.push(item);
      return reply({ item }, 201);
    }
    if (p === '/user/works') return reply({ items: [work] });
    if (p === '/logs' && method === 'POST') {
      postCount++; await new Promise(r => setTimeout(r, 150)); if (failPost) return reply({ message: 'Test: paylaşım gönderilemedi.' }, 503);
      const body = req.postDataJSON(), item = entry(`created-${postCount}`, body.content, { author: viewer, visibility: body.visibility, relatedWork: body.relatedWork ? work : null, createdAt: '2026-10-29T12:00:00Z' });
      if (body.visibility !== 'private') logs.unshift(item); return reply({ item }, 201);
    }
    const id = p.split('/')[2], log = [...logs, ...characterEntries].find(i => i._id === id);
    if (id === 'vanished-log') return reply({ message: 'Bu günlük girdisi silinmiş veya artık erişime kapalı.' }, 404);
    if (p.endsWith('/detail')) return reply({ item: log });
    if (p.endsWith('/like')) { likeCount++; log.likedByMe = req.postDataJSON().liked; log.likeCount += log.likedByMe ? 1 : -1; return failLikeReceipt ? reply({ message: 'Test: beğeni yanıtı kayboldu.' }, 503) : reply({ likedByMe: log.likedByMe, likeCount: log.likeCount }); }
    if (p.endsWith('/comments')) {
      const comments = commentsByLog.get(id) ?? [];
      if (method === 'POST') {
        if (failComment) return reply({ message: 'Test: yorum gönderilemedi.' }, 503);
        const body = req.postDataJSON();
        comments.push({ _id: `comment-${id}-${comments.length}`, author: viewer, content: body.content, parentId: body.parentId ?? null, threadId: body.parentId ?? null });
        commentsByLog.set(id, comments);
        if (log) log.commentCount = comments.length;
      }
      return reply(method === 'POST' ? { item: comments.at(-1) } : { items: comments });
    }
    if (p.startsWith('/logs/')) return reply({ items: logs.filter(i => i.author._id === id), hasMore: false });
    if (p.startsWith('/public/works/')) { if (unavailable) { chapters = []; return reply({ message: 'Bölüm yayında değil' }, 404); } return reply({ item: { _id: 'chapter' } }); }
    return reply({ items: [] });
  });
  const feed = page.getByTestId('community-feed');
  const compose = page.getByTestId('feed-screen').getByRole('button', { name: 'Bir şey paylaş…', exact: true });
  const readChapter = feed.getByRole('button', { name: 'Denize Bakan Pencere, bölümü oku', exact: true });
  const chapterComments = feed.getByRole('button', { name: 'Bölüm yorumları', exact: true });
  const goto = async (query = '') => { await page.goto(`http://127.0.0.1:5199/${query}#/`); await compose.waitFor(); await readChapter.waitFor(); };
  const communityTab = page.getByRole('tab', { name: 'Topluluk', exact: true });
  const betaTab = page.getByRole('tab', { name: 'Karakterler Çevrimiçi · Beta', exact: true });
  const betaBadge = betaTab.getByTestId('character-beta');
  const beta = page.getByTestId('character-feed');
  const pullToRefresh = list => list.dispatchEvent('qa:pull-refresh', { bubbles: true });
  const back = () => page.getByRole('button', { name: 'Geri', exact: true }).click();
  async function setOffset(list, value) {
    return list.evaluate((elm, y) => {
      const scroll = [elm, ...elm.querySelectorAll('div')].find(node => ['auto', 'scroll'].includes(getComputedStyle(node).overflowY));
      if (!scroll) throw new Error('Feed scroll element missing');
      scroll.scrollTop = y;
      scroll.dispatchEvent(new Event('scroll'));
      return scroll.scrollTop;
    }, value);
  }
  const readOffset = list => list.evaluate(elm => [elm, ...elm.querySelectorAll('div')].find(node => ['auto', 'scroll'].includes(getComputedStyle(node).overflowY)).scrollTop);
  if (comparison) {
    await page.goto('http://127.0.0.1:5199/#/');
    await feed.getByText('Henüz paylaşım yok.', { exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(output, `topluluk-bos-${comparison === 'before' ? 'once' : 'sonra'}.png`), animations: 'disabled' });
    assert.deepEqual(errors, []);
  } else {
  await page.goto('http://127.0.0.1:5199/#/');
  await feed.locator('[aria-label="Yükleniyor"]').waitFor();
  await readChapter.waitFor();
  await compose.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Akışı yenile', exact: true }).count(), 0);
  const composeEntry = await compose.boundingBox();
  assert.ok(composeEntry.y >= (await communityTab.boundingBox()).y && composeEntry.y + composeEntry.height <= (await feed.boundingBox()).y + 1,
    'the compose entry sits below the tabs and outside the scrolling timeline');
  assert.ok((await readChapter.locator('img').first().getAttribute('src'))?.endsWith('/covers/chapter.png'));
  assert.equal(await communityTab.getAttribute('aria-selected'), 'true');
  assert.equal(await betaBadge.textContent(), 'Beta');
  assert.equal(await betaBadge.isVisible(), true);
  assert.equal(await page.getByText(characterEntries[0].content, { exact: true }).count(), 0);
  assert.equal(feedRequests.some(request => request.type === 'characters'), false);
  await page.screenshot({ path: path.join(output, 'phone-light.png') });
  const writerProfile = feed.getByRole('button', { name: 'ece_kalem profilini aç', exact: true }).first();
  const writerAvatar = writerProfile.locator('img');
  await writerAvatar.evaluate(image => image.decode());
  assert.equal(await writerAvatar.getAttribute('src'), avatarUrl);
  const firstActions = feed.getByTestId('feed-post-actions').first();
  for (const name of ['Yorum yaz', 'Beğen · 12 beğeni', 'Paylaşım seçenekleri']) {
    assert.equal(await firstActions.getByRole('button', { name, exact: true }).count(), 1);
  }
  await writerProfile.click();
  await page.waitForURL('**/#/profile/writer');
  await back();
  await feed.getByRole('button', { name: `${work.title} detayını aç`, exact: true }).first().click();
  await page.waitForURL('**/#/work/book');
  await back();
  const announcement = feed.getByTestId('feed-post').filter({ has: page.getByTestId('feed-chapter-preview') });
  await announcement.getByRole('button', { name: `${work.title} detayını aç`, exact: true }).click();
  await page.waitForURL('**/#/work/book');
  await back();
  const expand = feed.getByRole('button', { name: 'Devamını oku', exact: true });
  await expand.click();
  await feed.getByRole('button', { name: 'Yorumlar', exact: true }).waitFor();
  await feed.getByRole('button', { name: 'Daha az göster', exact: true }).click();
  await page.getByRole('button', { name: 'Beğen · 12 beğeni', exact: true }).first().dblclick();
  await page.getByRole('button', { name: 'Beğeniyi kaldır · 13 beğeni', exact: true }).first().waitFor(); assert.equal(likeCount, 1);
  failLikeReceipt = true; await page.getByRole('button', { name: 'Beğeniyi kaldır · 13 beğeni', exact: true }).first().click(); await page.getByText('Test: beğeni yanıtı kayboldu.').waitFor();
  failLikeReceipt = false; await page.getByRole('button', { name: 'Beğeniyi kaldır · 13 beğeni', exact: true }).first().click();
  await page.getByRole('button', { name: 'Beğen · 12 beğeni', exact: true }).first().waitFor(); assert.equal(likeCount, 2, 'reconciliation must not replay an applied like intent');
  await feed.getByRole('button', { name: 'Yorum yaz', exact: true }).first().click();
  const commentComposer = page.getByTestId('discussion-composer');
  const openComposer = commentComposer.getByRole('button', { name: 'Yorum yaz…', exact: true });
  const commentField = commentComposer.getByRole('textbox', { name: 'Yorumun', exact: true });
  const resumeComment = commentComposer.getByRole('button', { name: 'Yorum taslağına dön', exact: true });
  await page.getByTestId('discussion-comments').getByText('Henüz yorum yok.').waitFor();
  assert.equal(await commentField.count(), 0);
  assert.ok((await openComposer.boundingBox()).y > 740, 'the comment entry stays at the bottom');
  await openComposer.click();
  const draftText = 'Bazen ben de karakteri konuşturmak yerine önce onu dinliyorum.';
  await commentField.fill(draftText); failComment = true;
  await page.getByRole('button', { name: 'Gönder', exact: true }).click(); await page.getByText('Test: yorum gönderilemedi.').waitFor();
  assert.equal(await commentField.inputValue(), draftText);
  await page.getByRole('button', { name: 'Yazıyı kapat', exact: true }).click();
  await resumeComment.waitFor();
  await page.waitForFunction(({ id, text }) => JSON.parse(localStorage.getItem(`discussion.draft.v1:viewer:log:${id}`) || '{}').root === text, { id: logId, text: draftText });
  await page.reload();
  await resumeComment.waitFor();
  assert.equal(await commentField.count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Sohbet bildirimleri', exact: true }).count(), 0);
  await resumeComment.click();
  assert.equal(await commentField.inputValue(), draftText);
  failComment = false; await commentComposer.getByRole('button', { name: 'Gönder', exact: true }).click();
  const publishedComment = page.getByTestId('discussion-comments').getByText(draftText, { exact: true });
  await publishedComment.waitFor();
  await openComposer.waitFor();
  assert.equal(await commentField.count(), 0);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok((await publishedComment.boundingBox()).y + (await publishedComment.boundingBox()).height < (await openComposer.boundingBox()).y);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: path.join(output, `discussion-${width}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await back(); await feed.getByRole('button', { name: '1 yorum', exact: true }).waitFor();
  await compose.click();
  const input = page.getByLabel('Günlük metni', { exact: true }); await input.fill('Hata olsa da satırlarım burada.\nİkinci satır.');
  await page.getByRole('button', { name: 'Herkese açık', exact: true }).click();
  await page.getByRole('button', { name: 'Takipçilere açık', exact: true }).click();
  await page.getByRole('button', { name: 'Eser bağla', exact: true }).click();
  await page.getByRole('button', { name: work.title, exact: true }).click();
  failPost = true; await page.getByRole('button', { name: 'Paylaş', exact: true }).click(); await page.getByText('Test: paylaşım gönderilemedi.').waitFor();
  assert.match(await input.inputValue(), /İkinci satır/); assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('acb.log-draft:viewer')).visibility), 'followers');
  await page.screenshot({ path: path.join(output, 'composer-error.png') });
  await back(); await compose.click();
  assert.match(await input.inputValue(), /İkinci satır/);
  await input.fill('x'.repeat(801)); assert.equal(await input.inputValue(), 'x'.repeat(801)); assert.equal(await page.getByRole('button', { name: 'Paylaş', exact: true }).isDisabled(), true);
  await input.fill('Yeni günlük — satırlar korundu.'); failPost = false;
  await page.getByRole('button', { name: 'Paylaş', exact: true }).dblclick(); await page.getByText('Yeni günlük — satırlar korundu.', { exact: true }).first().waitFor(); assert.equal(postCount, 2);
  // Real FlatList stays mounted while the test navigator stacks a profile above it.
  await compose.waitFor();
  const composeBeforeScroll = await compose.boundingBox();
  await feed.evaluate(el => {
    const scroll = [el, el.parentElement, ...el.querySelectorAll('div')].find(node => ['auto', 'scroll'].includes(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight);
    if (!scroll) throw new Error('No feed scroll surface'); scroll.dataset.qaFeedScroll = 'true'; scroll.scrollTop = 2500; scroll.dispatchEvent(new Event('scroll'));
  });
  const scroll = page.locator('[data-qa-feed-scroll]');
  await page.waitForTimeout(150); const offset = await scroll.evaluate(el => el.scrollTop); assert.ok(offset > 0);
  assert.deepEqual(await compose.boundingBox(), composeBeforeScroll);
  await compose.click();
  await page.waitForURL('**/#/compose');
  await back();
  assert.equal(await scroll.evaluate(el => el.scrollTop), offset);
  await page.evaluate(() => { location.hash = '/profile/writer'; }); await page.getByRole('button', { name: 'Geri', exact: true }).click();
  assert.equal(await scroll.evaluate(el => el.scrollTop), offset);
  for (const [name, viewport, query] of [['phone-dark', { width: 390, height: 844 }, '?theme=dark'], ['tablet-light', { width: 1024, height: 900 }, ''], ['phone-large-text', { width: 390, height: 844 }, '?fontScale=1.7']]) {
    await page.setViewportSize(viewport); await goto(query); await page.screenshot({ path: path.join(output, `${name}.png`) });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name}: horizontal overflow`);
    assert.equal(await betaBadge.isVisible(), true);
  }
  await page.setViewportSize({ width: 320, height: 760 });
  const themes = [
    ['classic', 'rgb(99, 63, 64)', 'rgb(229, 185, 181)'],
    ['vanilla', 'rgb(113, 80, 39)', 'rgb(229, 191, 134)'],
    ['lilac', 'rgb(99, 72, 115)', 'rgb(216, 190, 232)'],
    ['sky', 'rgb(54, 86, 113)', 'rgb(177, 204, 234)'],
  ];
  const waitForFeedColor = (surface, accent) => page.waitForFunction(([background, foreground]) => {
    const screen = document.querySelector('[data-testid="feed-screen"]');
    const badge = document.querySelector('[data-testid="character-beta"]');
    return screen && badge && getComputedStyle(screen).backgroundColor === background && getComputedStyle(badge).color === foreground;
  }, [surface, accent]);
  const lightSurface = 'rgb(245, 239, 227)', darkSurface = 'rgb(14, 24, 36)';
  for (const [palette, light, dark] of themes) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await goto(`?theme=light&palette=${palette}`); await waitForFeedColor(lightSurface, light);
    await page.emulateMedia({ colorScheme: 'light' });
    await goto(`?theme=dark&palette=${palette}`); await waitForFeedColor(darkSurface, dark);
    await goto(`?theme=system&palette=${palette}`); await waitForFeedColor(lightSurface, light);
    await page.emulateMedia({ colorScheme: 'dark' }); await waitForFeedColor(darkSurface, dark);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.setViewportSize({ width: 390, height: 844 }); await goto();
  const chapterMenu = feed.getByRole('button', { name: 'Bölüm seçenekleri', exact: true });
  await chapterMenu.click();
  assert.equal(await chapterMenu.getAttribute('aria-expanded'), 'true');
  await feed.getByRole('button', { name: 'Bölümü şikâyet et', exact: true }).click();
  await page.waitForURL(/report\?targetType=chapter&targetId=chapter$/);
  await back();
  await readChapter.click(); await page.waitForURL(/mode=start/); assert.match(page.url(), /chapterId=chapter/);
  await back();
  await chapterComments.click(); await page.waitForURL(/discussion=comments/); assert.match(page.url(), /chapterId=chapter/);
  await back(); unavailable = true; await readChapter.click();
  await page.getByText('Bölüm artık açılamıyor.', { exact: true }).waitFor(); assert.equal(await readChapter.count(), 0);
  await feed.getByRole('button', { name: 'Kapat', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 700 });
  if (!feedRequests.some(request => request.type === 'community' && request.offset === 15)) {
    await feed.hover();
    await Promise.all([
      page.waitForRequest(req => { const url = new URL(req.url()); return url.pathname === '/api/feed' && url.searchParams.get('cursor') === '15'; }),
      page.mouse.wheel(0, 100000),
    ]);
  }
  const communityOffset = await setOffset(feed, 520);
  assert.ok(communityOffset > 0);
  assert.ok(feedRequests.some(request => request.type === 'community' && request.offset === 15));
  await betaTab.click();
  assert.equal(await compose.count(), 0);
  await beta.locator('[aria-label="Yükleniyor"]').waitFor();
  await beta.getByText('Roman karakterleri burada kendi hesaplarından paylaşım yapıyor.', { exact: true }).waitFor();
  await beta.getByRole('button', { name: 'Ada Deniz profilini aç', exact: true }).first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await betaTab.getAttribute('aria-selected'), 'true');
  await page.screenshot({ path: path.join(output, 'characters-phone.png') });
  await beta.getByRole('button', { name: 'Anladım', exact: true }).click();
  await beta.getByRole('button', { name: 'Ada Deniz profilini aç', exact: true }).first().click();
  await page.waitForURL('**/#/profile/pilot');
  await back();
  await beta.getByRole('button', { name: `${work.title} detayını aç`, exact: true }).first().click();
  await page.waitForURL('**/#/work/book');
  await back();
  await beta.getByRole('button', { name: 'Yorum yaz', exact: true }).first().click();
  await page.waitForURL(/discussion\/pilot-0/);
  await page.getByRole('button', { name: 'Yorum yaz…', exact: true }).click();
  await page.getByRole('textbox', { name: 'Yorumun', exact: true }).fill('Karakter paylaşımına test yorumu');
  await page.getByRole('button', { name: 'Gönder', exact: true }).click();
  await page.getByText('Karakter paylaşımına test yorumu', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Yanıtla', exact: true }).click();
  await page.getByRole('textbox', { name: 'Yanıtın', exact: true }).fill('İlk yoruma yanıt');
  await page.getByRole('button', { name: 'Gönder', exact: true }).click();
  await page.getByText('İlk yoruma yanıt', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(output, 'discussion-thread-390.png') });
  await page.getByRole('button', { name: 'Yanıtları gizle', exact: true }).click();
  assert.equal(await page.getByText('İlk yoruma yanıt', { exact: true }).count(), 0);
  await page.getByRole('button', { name: '1 yanıtı göster', exact: true }).click();
  await page.getByText('İlk yoruma yanıt', { exact: true }).waitFor();
  await back();
  await beta.getByRole('button', { name: '2 yorum', exact: true }).first().waitFor();
  await beta.hover();
  await page.mouse.wheel(0, 100000);
  const secondPage = beta.getByText(characterEntries[15].content, { exact: true }).first();
  const loadedSecondPage = secondPage.waitFor({ state: 'attached' });
  await Promise.any([loadedSecondPage, (async () => {
    await beta.getByRole('button', { name: 'Daha fazla paylaşım', exact: true }).click({ timeout: 6000 });
    await loadedSecondPage;
  })()]);
  assert.ok(feedRequests.some(request => request.type === 'characters' && request.number === 2 && request.activeOnly === '1'));
  const betaOffset = await setOffset(beta, 720);
  assert.ok(betaOffset > 0);
  const requestsBeforeSwitching = feedRequests.length;
  await communityTab.click();
  assert.equal(await readOffset(feed), communityOffset);
  await betaTab.click();
  assert.equal(await readOffset(beta), betaOffset);
  assert.equal(feedRequests.length, requestsBeforeSwitching);
  assert.equal(await beta.getByText('Roman karakterleri burada kendi hesaplarından paylaşım yapıyor.', { exact: true }).count(), 0);
  betaError = true;
  await pullToRefresh(beta);
  await beta.getByText('Test: karakterler yüklenemedi.', { exact: true }).waitFor();
  betaError = false;
  betaEmpty = true;
  await beta.getByRole('button', { name: 'Tekrar dene', exact: true }).click();
  await beta.getByText('Henüz karakter paylaşımı yok.', { exact: true }).waitFor();
  await beta.getByRole('button', { name: 'Ada Deniz profilini aç', exact: true }).waitFor();
  await communityTab.click();
  communityError = true;
  await pullToRefresh(feed);
  await feed.getByText('Test: topluluk yenilenemedi.', { exact: true }).waitFor();
  communityError = false;
  communityEmpty = true;
  await feed.getByRole('button', { name: 'Tekrar dene', exact: true }).click();
  await feed.getByText('Henüz paylaşım yok.', { exact: true }).waitFor();
  assert.equal(await feed.getByRole('button').count(), 0);
  assert.equal(await compose.count(), 1);
  await compose.click();
  await page.waitForURL('**/#/compose');
  await back();
  if (realPilot) {
    realPilotMode = true;
    await betaTab.click();
    await pullToRefresh(beta);
    await beta.getByRole('button', { name: `${realPilot.pilot.name} profilini aç`, exact: true }).first().click();
    await page.waitForURL(url => url.hash === `#/profile/${realPilot.pilot.id}`);
    await back();
    if (realPilot.pilot.work) {
      await beta.getByRole('button', { name: `${realPilot.pilot.work.title} detayını aç`, exact: true }).first().click();
      await page.waitForURL(url => url.hash === `#/work/${realPilot.pilot.work._id}`);
      await back();
    }
    console.log('PASS: real pilot from configured database, public profile/work navigation, no published pilot post.');
  }
  await page.evaluate(() => window.changeFeedAccount(null));
  const guestNote = page.getByText('Topluluk akışını görmek için giriş yap.', { exact: true });
  await guestNote.waitFor(); assert.equal(await feed.count(), 0);
  assert.equal(await guestNote.locator('..').getByRole('button').count(), 1);
  await page.getByRole('button', { name: 'Giriş yap', exact: true }).click();
  await page.waitForURL('**/#/auth/login');
  await back();
  await betaTab.click(); await beta.getByText('Henüz karakter paylaşımı yok.', { exact: true }).waitFor();
  assert.equal(await beta.getByText('Roman karakterleri burada kendi hesaplarından paylaşım yapıyor.', { exact: true }).count(), 0);
  await page.evaluate(account => window.changeFeedAccount(account), { ...viewer, profileComplete: true, role: 'user' });
  await page.goto('http://127.0.0.1:5199/#/discussion/book?id=book&kind=work');
  await page.getByTestId('discussion-comments').getByText('Son bölümdeki diyalog çok doğaldı.').waitFor();
  const commentOptions = page.getByRole('button', { name: 'ece_kalem · Yorum seçenekleri', exact: true });
  const reportComment = page.getByRole('button', { name: 'Yorumu bildir', exact: true });
  assert.equal(await reportComment.count(), 0);
  await commentOptions.click();
  await reportComment.waitFor();
  await commentOptions.click();
  await reportComment.waitFor({ state: 'hidden' });
  await openComposer.click();
  await commentField.fill('Ayrı yorum taslağı.');
  await page.getByRole('button', { name: 'Yanıtla', exact: true }).click();
  await page.getByText('@ece_kalem kullanıcısına yanıt', { exact: true }).waitFor();
  const replyField = commentComposer.getByRole('textbox', { name: 'Yanıtın', exact: true });
  await replyField.fill('Ben de o kısmı sevdim.');
  await commentComposer.getByRole('button', { name: 'Yazıyı kapat', exact: true }).click();
  await resumeComment.click();
  assert.equal(await replyField.inputValue(), 'Ben de o kısmı sevdim.');
  await commentComposer.getByRole('button', { name: 'Gönder', exact: true }).click();
  await page.getByTestId('discussion-comments').getByText('Ben de o kısmı sevdim.', { exact: true }).waitFor();
  assert.equal(workReplyParent, 'work-comment');
  await resumeComment.click();
  assert.equal(await commentField.inputValue(), 'Ayrı yorum taslağı.');
  await page.goto('http://127.0.0.1:5199/#/profile');
  await page.getByRole('button', { name: 'Profil menüsü', exact: true }).click();
  await page.getByRole('button', { name: 'Hesap ayarları', exact: true }).click();
  await page.waitForURL('**/#/settings');
  await page.getByRole('button', { name: 'Bildirimler', exact: true }).click();
  await page.waitForURL('**/#/settings/notifications');
  const phone = page.getByRole('switch', { name: 'Telefona gelen bildirimler' });
  await phone.click();
  await page.waitForFunction(() => {
    const control = document.querySelector('[role="switch"]');
    return control?.checked || control?.getAttribute('aria-checked') === 'true';
  });
  await page.getByRole('tab', { name: 'Eserler' }).click();
  await page.getByRole('textbox', { name: 'Eser adı', exact: true }).fill('Şehrin');
  await page.getByRole('button', { name: 'Ara', exact: true }).click();
  const workChoice = page.getByRole('button', { name: work.title, exact: true });
  await workChoice.click();
  await page.getByRole('radio', { name: 'Açık', exact: true }).click();
  await page.getByRole('button', { name: 'Aramayı temizle' }).click();
  await workChoice.getByText('Açık', { exact: true }).waitFor();
  assert.equal(workEnabled, true);
  await page.getByRole('tab', { name: 'Sohbetler' }).click();
  const thread = page.getByRole('button', { name: logTitle, exact: true });
  await thread.click();
  await page.getByRole('button', { name: 'Sohbeti sessize al', exact: true }).click();
  await page.getByText('Başka bir sohbet açtığında burada görünür.').waitFor();
  assert.equal(conversationEnabled, false);
  await page.setViewportSize({ width: 320, height: 740 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(output, 'notification-settings-320.png') });
  await thread.click();
  await page.getByRole('button', { name: 'Sessizden çıkar', exact: true }).click();
  await page.getByText('Sessize aldığın sohbet yok.').waitFor();
  assert.equal(conversationEnabled, null);
  await page.goto('http://127.0.0.1:5199/#/notifications');
  await page.getByRole('button', { name: /ece_kalem günlük girdine yorum yaptı/ }).click();
  await page.waitForURL(new RegExp(`/discussion/${logId}.*kind=log$`));
  await page.getByTestId('discussion-comments').waitFor();
  await back();
  await page.getByRole('button', { name: /deniz_yazar bölümüne yorum yaptı/ }).click();
  await page.waitForURL(url => url.hash.includes('discussion=paragraph') && url.hash.includes('passage=passage-anchor') && url.hash.includes('inlineComment=inline-reply'));
  await back();
  await page.getByRole('button', { name: /Yeni günlük girdisi paylaşıldı/ }).click();
  await page.getByText('Bu sohbet artık açılamıyor.', { exact: true }).waitFor();
  assert.equal(await page.getByTestId('discussion-composer').count(), 0);
  assert.deepEqual(notificationReads, ['journal', 'paragraph', 'vanished']);
  console.log('PASS: notification settings entry, phone switch, work preferences, recent discussions and mute controls.');
  console.log('PASS: separate tabs, character profile/work/comments, pagination, refresh/error/retry/empty, guest Beta, persisted intro and both scroll offsets.');
  assert.deepEqual(errors, []); console.log('PASS: community profile/work/read/comment links, real counts, expansion, single empty-state actions, phone/tablet themes, simulated large text, like lock, draft persistence, submit safeguards and stacked return offset.');
  console.log('Screenshots:', output);
  }
  }
} finally { await browser?.close(); await server.close(); }
