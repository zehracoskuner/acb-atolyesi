import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User from '../../models/User.js';
import Event from '../../models/LiveWritingEvent.js';
import admin from '../../routes/admin.js';
import workshop from '../../routes/liveWritingEvents.js';
import feedback from '../../routes/feedback.js';
import ensureAuth from '../../middlewares/ensureAuth.js';
import requireRole from '../../middlewares/requireRole.js';
import { newTermsAcceptance } from '../../config/terms.js';
import { scoringV1 } from '../../config/liveWritingEvents.js';
import { createNativeSession } from '../../services/authSession.js';
import { prepareLiveWritingIndexes, startLiveWritingParticipationWorker } from '../../services/liveWritingParticipation.js';
import { runLiveWritingTick, startLiveWritingWorker } from '../../services/liveWritingTimeline.js';
import { constructiveReviewNotice, contestCommunityNotice, workshopPublicationNotice } from '../../../shared/liveWritingOrganization.js';

const base = 'http://127.0.0.1:5155/api';
const scored = Object.fromEntries(scoringV1.criteria.map(({id}) => [id,4]));
const names = (prefix, count, start = 1) => Array.from({ length:count }, (_,i) => `${prefix}${i+start}`);
const stageCommands = ['apply','confirm','room','write','reviews','rate','community','close-review'];

export async function mountWorkshopFixture(app) {
  if (process.env.NODE_ENV !== 'test' || !/^android_security_[a-f0-9]{32}$/.test(mongoose.connection.name) ||
      mongoose.connection.host !== '127.0.0.1') throw new Error('Yalıtılmış Android veritabanı gerekli.');
  const writers = names('yazar',14,2);
  const readers = names('okur',32);
  const password = await bcrypt.hash('TestOnly8421',4);
  const seed = ['yonetici',...writers.filter(name => name !== 'yazar2'),...readers];
  await User.insertMany(seed.map(name => ({ email:`${name}@example.test`, kullaniciAdi:name, sifreHash:password,
    role:name === 'yonetici' ? 'admin' : 'user', emailVerified:true, birthYear:1992, profileComplete:true,
    tourCompleted:true, ...newTermsAcceptance() })));
  await prepareLiveWritingIndexes();
  app.use('/api/admin',ensureAuth,requireRole('admin'),admin);
  app.use('/api/live-writing-events',workshop);
  app.use('/api/feedback',ensureAuth,feedback);

  const RealDate = Date;
  let offset = 0;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target,args) => new target(...(args.length ? args : [RealDate.now()+offset])),
    get: (target,name,receiver) => name === 'now' ? () => RealDate.now()+offset : Reflect.get(target,name,receiver),
  });
  const shift = async value => {
    if (!Number.isFinite(value)) throw new Error('Bu aşamanın geçerli bir zamanı yok.');
    if (value > Date.now()) offset = value-RealDate.now();
    await runLiveWritingTick();
  };
  const stops = [startLiveWritingParticipationWorker(), startLiveWritingWorker()];
  const line = createInterface({ input:process.stdin });
  const commandKey = extra => ({ requestId:randomUUID(), ...extra });
  const account = async name => createNativeSession(await User.findOne({ email:`${name}@example.test` }));
  const run = async input => {
    const [action,id,argument] = input.trim().split(/\s+/);
    if (action === 'list') {
      const rows = await Event.find({ deletedAt:null }).select('name organizationKind status startsAt').sort('startsAt').lean();
      rows.forEach(row => console.log(`${row._id} ${row.organizationKind} ${row.status} ${row.name}`));
      return;
    }
    if (action === 'now') return console.log(new Date().toISOString());
    if (action === 'help') return console.log(`list | now | ${stageCommands.join(' | ')}: komut etkinlikKimliği [yardımcıYazarSayısı]`);
    if (!stageCommands.includes(action) || !/^[a-f0-9]{24}$/.test(id ?? '')) throw new Error('Komutları görmek için help yazın.');
    const event = await Event.findById(id).lean();
    if (!event?.announcedAt) throw new Error('Yayımlanmış sentetik etkinlik gerekli.');
    const count = Number(argument ?? 7);
    if (!Number.isInteger(count) || count < 1 || count > 14) throw new Error('Yardımcı yazar sayısı 1–14 olmalı.');
    const member = async (token,path,method = 'GET',body) => {
      const response = await fetch(`${base}/live-writing-events/${id}/${path}`, { method, signal:AbortSignal.timeout(15000),
        headers:{ Authorization:`Bearer ${token}`,...(body && { 'Content-Type':'application/json' }) }, ...(body && { body:JSON.stringify(body) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(`${path} (${response.status}) ${data.message}`);
      return data;
    };
    const schedules = { apply:+event.registrationOpensAt,confirm:+event.confirmation?.opensAt,
      room:+event.startsAt-60_000,write:+event.startsAt,reviews:+event.submissionEndsAt,
      'close-review':+(event.reviewAsyncAt ? event.reviewEndsAt : event.reviewLiveEndsAt ?? event.reviewEndsAt) };
    if (Object.hasOwn(schedules,action)) await shift(schedules[action]+1000);
    if (['reviews','close-review'].includes(action)) {
      await member(await account('yazar1'),'room');
      return console.log(`${action} · ${new Date().toISOString()}`);
    }
    for (const [index,name] of (action === 'community' ? readers : writers.slice(0,count)).entries()) {
      const token = await account(name);
      const keys = { scheduleVersion:event.scheduleVersion };
      if (action === 'apply') await member(token,'participation/join','POST',commandKey({ ...keys,leaderboardConsent:true,
        publicationNoticeVersion:workshopPublicationNotice.version,constructiveNoticeVersion:constructiveReviewNotice.version,
        ...(event.contestPolicy && { contestCommunityVersion:contestCommunityNotice.version }) }));
      if (action === 'confirm') await member(token,'participation/confirm','POST',commandKey(keys));
      if (action === 'room') await member(token,'participation/check-in','POST',commandKey(keys));
      if (action === 'write') {
        await member(token,'room');
        const writerId = randomUUID();
        const { text } = await member(token,'writer','PUT',{ writerId,revision:0 });
        await member(token,'submission','PUT',{ writerId,revision:text.revision,confirmed:true,
          text:`Sentetik atölye metni ${index+1}. Pencereden uzanan ışık masanın kenarında durdu.` });
      }
      if (action === 'rate') {
        const reviews = await member(token,'reviews');
        for (const row of reviews.items.filter(row => ['pending','reading','draft'].includes(row.status))) {
          await member(token,`reviews/${row.assignment}`,'PUT',commandKey({ action:'complete',revision:row.revision,
            ...(event.type === 'scored' ? { scores:scored } : { feedbackParts:{} }) }));
        }
      }
      if (action === 'community') {
        if (!event.contestCommunityAt) throw new Error('Önce yönetici topluluk turunu açmalı.');
        for (let attempt = 0; attempt < event.settings.totalCapacity; attempt++) {
          const { item } = await member(token,'community/assignment','POST',{ noticeVersion:constructiveReviewNotice.version });
          if (!item) break;
          await member(token,`community/${item.assignment}`,'PUT',commandKey({ scores:scored }));
        }
      }
    }
    console.log(`${action} tamamlandı · ${new Date().toISOString()}`);
  };
  let pending = Promise.resolve();
  line.on('line',input => { if (input.trim()) pending = pending.then(() => run(input)).catch(error => console.log(error.message)); });
  return async () => {
    line.close();
    await Promise.all(stops.map(stop => stop?.()));
    globalThis.Date = RealDate;
  };
}
