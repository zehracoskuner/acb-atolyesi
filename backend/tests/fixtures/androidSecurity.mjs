// Disposable local API for the signed Android security test APK.
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const workshop = process.argv.includes('--workshop');
if (workshop) {
  const localEnvironment = /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|COMSPEC|PATHEXT|USERPROFILE|APPDATA|LOCALAPPDATA|MONGOMS_SYSTEM_BINARY|MONGOMS_SYSTEM_BINARY_VERSION_CHECK|NODE_NO_WARNINGS)$/i;
  for (const name of Object.keys(process.env)) if (!localEnvironment.test(name)) delete process.env[name];
  process.env.DOTENV_CONFIG_PATH = fileURLToPath(new URL('./__no_dotenv_for_workshop__', import.meta.url));
  process.env.LIVE_WRITING_EVENTS_ENABLED = 'true';
  process.env.LIVE_WRITING_RESULT_EXTRAS_ENABLED = 'true';
  process.env.LIVE_WRITING_MEETUP_PILOT_ENABLED = 'true';
  process.env.LIVE_WRITING_CONTEST_ENABLED = 'true';
  process.env.LIVE_WRITING_CONTEST_TOURNAMENT_ENABLED = 'true';
}
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomUUID() + randomUUID();
process.env.EMAIL_PROVIDER = 'gmail';
process.env.GMAIL_APP_PASSWORD = '';
process.env.GOOGLE_CLIENT_ID = 'local-android-fixture';
process.env.SITE_URL = 'http://127.0.0.1:5155';
process.env.CLIENT_URL = process.env.SITE_URL;

const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14',
  downloadDir: fileURLToPath(new URL('../../node_modules/.cache/mongodb-binaries', import.meta.url)) } });
let server, stopWorkshop;
try {
  await mongoose.connect(replica.getUri(), { dbName: `android_security_${randomUUID().replaceAll('-', '')}` });
  const { newTermsAcceptance } = await import('../../config/terms.js');
  const { default: User } = await import('../../models/User.js');
  const { default: Work } = await import('../../models/Work.js');
  const { createChapter } = await import('../../services/chapterEditing.js');
  const { default: cookieOrigin } = await import('../../middlewares/cookieOrigin.js');
  const apps = ['auth', 'user', 'mobile', 'works', 'public', 'notes', 'chapter', 'readingProgress', 'readingBookmarks', 'log', 'feed', 'notifications', 'library', 'quotes'];
  const aliases = { chapter: 'chapters', readingProgress: 'reading-progress', readingBookmarks: 'reading-bookmarks', log: 'logs' };
  const app = express();
  app.use(express.json(), cookieParser(), cookieOrigin);
  for (const file of apps) app.use(`/api/${aliases[file] || file}`, (await import(`../../routes/${file}.js`)).default);
  if (workshop) {
    const { mountWorkshopFixture } = await import('./liveWritingAndroidManual.mjs');
    stopWorkshop = await mountWorkshopFixture(app);
  }
  app.get('/api/fixture-status', (_req, res) => res.json({ isolated: true, ...(workshop && { workshop:true, now:new Date() }) }));
  const dist = fileURLToPath(new URL(workshop ? '../../../.tmp/gorev10-vite/' : '../../../frontend/dist/', import.meta.url));
  app.use('/api', (_req, res) => res.status(404).json({ message: 'Yerel fikstürde bu uç bulunmuyor.' }));
  app.use(express.static(dist));
  app.get(/.*/, (_req, res) => res.sendFile('index.html', { root: dist }));
  const sifreHash = await bcrypt.hash('TestOnly8421', 4);
  for (const author of ['yazar1', 'yazar2']) {
    const user = await User.create({ email: `${author}@example.test`, kullaniciAdi: author, sifreHash,
      emailVerified: true, birthYear: 1992, ...(workshop && { profileComplete:true }), tourCompleted: true, ...newTermsAcceptance() });
    const work = await Work.create({ user: user._id, title: `Deneme eseri ${author}`, status: 'draft' });
    const { item } = await createChapter({ workId: work._id, userId: user._id, title: 'Deneme bölümü' });
    console.log(`Fixture ${author} work=${work._id} chapter=${item._id}`);
  }
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  server = await new Promise(resolve => { const listener = app.listen(5155, '127.0.0.1', () => resolve(listener)); });
  console.log('Isolated Android API ready at http://127.0.0.1:5155/api');
  await new Promise(resolve => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve); });
} finally {
  await stopWorkshop?.();
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await replica.stop();
}
