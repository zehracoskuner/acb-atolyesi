import { randomUUID } from 'node:crypto';
import { execFile, fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import Achievement from '../models/LiveWritingAchievement.js';
import { scoringV1 } from '../config/liveWritingEvents.js';
import { LiveWritingCommand as ParticipantCommand, LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingAccess as Access, LiveWritingReview as Review, LiveWritingReviewSignal as Signal,
  LiveWritingResult as Result, LiveWritingResultVersion as Version } from '../models/LiveWritingReview.js';
import { readAdminLiveWritingEvaluation } from '../services/liveWritingReviewAdmin.js';
import { readLiveWritingResults, readOwnWritingArchive, readOwnWritingSharePreview } from '../services/liveWritingPrivacy.js';
import { updateOwnAchievement } from '../services/liveWritingAchievements.js';
import { changeLeaderboardConsent, publishLeaderboard, readLeaderboard } from '../services/liveWritingLeaderboard.js';
import { acceptLiveReviewAgreement, readLiveWritingReviews, reportLiveWritingFeedback, requestExtraReview, saveLiveWritingReview } from '../services/liveWritingReviews.js';
import { advanceLiveWritingReviews, approveLiveWritingAwards, moderateLiveWritingReview } from '../services/liveWritingReviewResults.js';
import { finalizeLiveEvent, refreshLiveEvent } from '../services/liveWritingTimeline.js';
import { participantCommand } from '../services/liveWritingParticipation.js';
import { readLiveRoom, updateOwnLiveText } from '../services/liveWritingRoom.js';
import { readLiveWritingModeration, updateLiveWritingCase } from '../services/liveWritingEventModeration.js';

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const id = row => String(row._id);
const date = value => new Date(value);
const validScores = Object.fromEntries(scoringV1.criteria.map(row => [row.id, 1]));
const slots = 19;
const runBackend = promisify(execFile);
const serviceProcess = `
  import mongoose from 'mongoose';
  import { refreshLiveEvent, loadLiveEvent, applyManualLiveChange, startLiveWritingWorker } from './services/liveWritingTimeline.js';
  import { advanceLiveWritingReviews } from './services/liveWritingReviewResults.js';
  const [operation, id, admin, time, input] = process.argv.slice(1);
  const now = new Date(Number(time));
  await mongoose.connect(process.env.CHAPTER_TEST_MONGO_URI, { dbName: process.env.LIVE_WRITING_TEST_DB });
  try {
    const body = JSON.parse(input);
    if (operation === 'live') await applyManualLiveChange(id, body, admin, now);
    if (operation === 'review') await advanceLiveWritingReviews(id, admin, body, now);
    if (operation === 'worker') await startLiveWritingWorker()();
    const event = operation === 'worker' ? await loadLiveEvent(id) : await refreshLiveEvent(id, now);
    process.stdout.write(JSON.stringify(event));
  } finally { await mongoose.disconnect(); }
`;
describe.skipIf(!uri)('Değerlendirme replika işlemleri', () => {
  let admin, users, replica, isolatedUri;
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri)) throw Error('Use the isolated loopback replica set');
    vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
    vi.stubEnv('LIVE_WRITING_RESULT_EXTRAS_ENABLED', 'false');
    // A killed client can leave an idle transaction until MongoDB expires it.
    replica = await MongoMemoryReplSet.create({ replSet: { count: 1 },
      instanceOpts: [{ args: ['--setParameter', 'transactionLifetimeLimitSeconds=4'] }] });
    isolatedUri = replica.getUri();
    await mongoose.connect(isolatedUri, { dbName: `review_${randomUUID().replaceAll('-', '')}` });
    [admin, ...users] = await User.create(Array.from({ length: slots + 1 }, (_, index) => ({
      kullaniciAdi: `Etkinlik${index}`, email: `review-${index}@example.test`, role: index ? 'user' : 'admin', profileComplete: true, birthYear: 1990,
    })));
  }, 30_000);
  afterAll(async () => {
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await replica?.stop();
    vi.unstubAllEnvs();
  });
  async function seed(count, { type = 'scored', invalid = false, organizationKind, beta } = {}) {
    const now = Date.now();
    const writingAt = date(now - 60_000);
    const writingEndsAt = date(now - 20_000);
    const submissionEndsAt = date(now - 10_000);
    const event = await Event.create({ name: 'Yerel test', type, status: 'submission', announcedAt: writingAt,
      exercise: { id: 'object-memory', title: 'Bir nesnenin hafızası' }, approvedAt: writingAt,
      requestId: randomUUID(), requestHash: randomUUID(), writingStartedAt: writingAt, writingEndsAt, submissionEndsAt,
      settings: { totalCapacity: 25, reviewMinutes: 1, feedbackLimit: 320, maxWords: 12 }, scoring: scoringV1,
      ...(organizationKind && { organizationKind, beta, name: organizationKind === 'contest' ? 'Kalem Ustaları' : 'Birlikte Yazıyoruz',
        rankingEnabled: organizationKind === 'contest', trophyEnabled: organizationKind === 'contest', criterionAwardsEnabled: organizationKind === 'contest' }) });
    const eligible = users.slice(0, count);
    const selected = users.slice(0, count + (invalid ? 3 : 0));
    await Participant.create(selected.map((user, index) => ({ event: event._id, user: user._id, status: 'confirmed', firstRequestedAt: writingAt,
      ...(index !== count + 2 && { attendance: { at: writingAt }, enteredWritingAt: writingAt }),
      ...(organizationKind && { seriesEvent:event._id, leaderboardConsent:{ allowed:true, noticeVersion:2, changedAt:writingAt },
        constructiveAgreement:{ noticeVersion:1, acceptedAt:writingAt } }) })));
    const savedAt = date(now - 30_000);
    const submission = { text: 'Kıyıdaki fener sönmeden', words: 3, savedAt, submittedAt: savedAt, revision: 1, kind: 'early' };
    const texts = await Text.create(selected.map((user, index) => ({ event: event._id, user: user._id, anonymousCode: randomUUID(),
      ...(index === 0 ? { timely: submission } : index === count ? { submission: { ...submission, text: '  ' }, recovery: [{ ...submission, kind: 'late_submission' }] }
        : { submission }),
      ...(index === count + 1 && { withdrawnAt: savedAt }),
    })));
    return { event, eligible, texts, now: date(now) };
  }
  const command = (event, revision, action, now, extra) => advanceLiveWritingReviews(id(event), id(admin), { revision, action, ...extra }, now);
  const complete = (event, row, now, feedback, scores = validScores) =>
    saveLiveWritingReview(id(event), String(row.reviewer), row.assignment,
      { requestId: randomUUID(), revision: row.revision ?? 0, action: 'complete', feedback, ...(scores !== null && { scores }) }, now);

  it.each([['contest','scored'], ['meetup','unscored']])('reviews fifteen eligible manuscripts through the %s flow', async (organizationKind,type) => {
    const { event, eligible, texts, now } = await seed(15, { type, organizationKind, beta:organizationKind === 'meetup' });
    const eventId = id(event);
    const userId = id(eligible[0]);
    const when = offset => date(+now + offset);
    const parts = { liked:'  Açılıştaki ayrıntı.\nİkinci izlenim.', improve:'Finaldeki geçişi biraz açabilirsin.  ' };
    await finalizeLiveEvent(eventId, now);
    expect(await Text.countDocuments({event:event._id,reviewGroup:1})).toBe(15);
    expect((await readLiveWritingReviews(eventId,userId,now)).items).toEqual([]);
    expect((await readLiveRoom(eventId,userId,now)).reviewAccess).toBe(false);
    await expect(readLiveWritingResults(eventId,userId)).rejects.toMatchObject({status:404});
    await command(event,(await Event.findById(eventId)).revision,'open',now);
    expect((await readLiveRoom(eventId,userId,when(10))).reviewAccess).toBe(true);

    const rows = await Review.find({event:event._id}).sort('reviewer position').lean();
    expect(rows).toHaveLength(75);
    expect([...Map.groupBy(rows,row => String(row.reviewer)).values()].every(group => group.length === 5)).toBe(true);
    expect([...Map.groupBy(rows,row => String(row.submission)).values()].every(group => group.length === 5)).toBe(true);
    expect(rows.every(row => String(row.reviewer) !== String(texts.find(text => id(text) === String(row.submission)).user))).toBe(true);
    const own = rows.find(row => String(row.reviewer) === userId);
    const other = rows.find(row => String(row.reviewer) !== userId);
    const body = (review, more = {}) => ({ action:'complete', revision:review.revision, requestId:randomUUID(), feedbackParts:{},
      ...(type === 'scored' && { scores:validScores }), ...more });
    await expect(saveLiveWritingReview(eventId,userId,other.assignment,body(other),when(25))).rejects.toMatchObject({status:404});
    const anotherEvent = await seed(3, { organizationKind:organizationKind === 'contest' ? 'meetup' : 'contest' });
    await expect(saveLiveWritingReview(id(anotherEvent.event),userId,own.assignment,body(own),when(25))).rejects.toMatchObject({status:404});
    await Participant.updateOne({event:event._id,user:userId},{$unset:{constructiveAgreement:1}});
    const restricted = await readLiveWritingReviews(eventId,userId,when(25));
    expect(restricted.agreement.accepted).toBe(false);
    expect(restricted.items.every(row => row.text === undefined)).toBe(true);
    await expect(saveLiveWritingReview(eventId,userId,own.assignment,body(own),when(25))).rejects.toMatchObject({status:409});
    await acceptLiveReviewAgreement(eventId,userId,{ noticeVersion:1 });
    const opened = await readLiveWritingReviews(eventId,userId,when(50));
    expect(opened).toMatchObject({ id:eventId, organizationKind, items:expect.arrayContaining([expect.objectContaining({assignment:own.assignment,text:expect.any(String)})]) });
    expect(JSON.stringify(opened)).not.toMatch(/reviewer|authorId|anonymousCode|Etkinlik[0-9]|@example\.test/);

    await reportLiveWritingFeedback(eventId,userId,own.assignment,{ kind:'text',reason:'personal_information' });
    await reportLiveWritingFeedback(eventId,userId,own.assignment,{ kind:'text',reason:'personal_information' });
    await expect(reportLiveWritingFeedback(eventId,userId,other.assignment,{ kind:'text',reason:'abuse' })).rejects.toMatchObject({status:404});
    expect((await readLiveWritingModeration(eventId,id(admin),{ admin:true,page:1,assignment:own.assignment })).item)
      .toMatchObject({ textOnly:true, text:expect.any(String), reports:[expect.objectContaining({kind:'text'})] });
    await updateLiveWritingCase(eventId,id(admin),own.assignment,{ action:'claim',reason:'Metin bildirimi kontrolü.' },true);
    await expect(updateLiveWritingCase(eventId,id(admin),own.assignment,{ action:'propose',reason:'Deneme.' },true)).rejects.toMatchObject({status:409});
    await updateLiveWritingCase(eventId,id(admin),own.assignment,{ action:'reject',reason:'Bildirim incelendi.' },true);

    const timelineReason = { reason:'Sentetik ortak süre kontrolü.' };
    let timeline = await command(event,(await Event.findById(eventId)).revision,'pause',when(100),timelineReason);
    expect((await readLiveWritingReviews(eventId,userId,when(150))).items.every(row => row.text === undefined)).toBe(true);
    timeline = await command(event,timeline.revision,'resume',when(300),timelineReason);
    const beforeExtend = (await Event.findById(eventId)).reviewEndsAt;
    await command(event,timeline.revision,'extend',when(400),{ ...timelineReason,minutes:1 });
    const deadline = (await Event.findById(eventId)).reviewEndsAt;
    expect(+deadline - +beforeExtend).toBe(60_000);

    const original = body(own,{ feedbackParts:parts });
    const requests = await Promise.all([original,original].map(input => saveLiveWritingReview(eventId,userId,own.assignment,input,when(500))));
    expect(requests.every(result => result.receipt === original.requestId)).toBe(true);
    const missing = rows.filter(row => String(row.reviewer) === id(eligible.at(-1))).slice(-3);
    const skipped = new Set([own.assignment,...missing.map(row => row.assignment)]);
    const ready = rows.filter(row => !skipped.has(row.assignment));
    for (const review of ready.slice(0,-1)) await saveLiveWritingReview(eventId,String(review.reviewer),review.assignment,body(review),when(1_000));
    const last = ready.at(-1);
    await saveLiveWritingReview(eventId,String(last.reviewer),last.assignment,body(last),date(+deadline - 100));
    expect((await readLiveWritingReviews(eventId,userId,when(1_100))).progress.feedbackCount).toBe(1);

    let additional;
    for (const reviewer of eligible.slice(0,-1)) {
      const sample = await readLiveWritingReviews(eventId,id(reviewer),when(1_200));
      if (!sample.extraAvailable) continue;
      const granted = await requestExtraReview(eventId,id(reviewer),{ requestId:randomUUID() },when(1_300));
      if (!granted.assignment) continue;
      additional = await Review.findOne({event:event._id,assignment:granted.assignment}).lean();
      await saveLiveWritingReview(eventId,id(reviewer),granted.assignment,body(additional),when(1_400));
      break;
    }
    expect(additional?.extraReason).toBe('insufficient_reviews');
    const done = await refreshLiveEvent(eventId,date(+deadline + 5));
    const lateReviewer = String(missing[0].reviewer);
    expect((await readLiveWritingReviews(eventId,lateReviewer,date(+deadline + 10))).items.every(row => row.text === undefined)).toBe(true);
    const previous = await Review.findById(missing[0]._id).lean();
    const late = { action:'late', requestId:randomUUID(), revision:previous.revision, feedbackParts:parts };
    expect(await saveLiveWritingReview(eventId,lateReviewer,previous.assignment,late,date(+deadline + 20))).toMatchObject({lateFeedbackSaved:true});
    await command(event,(await Event.findById(done._id)).revision,'finalize',date(+deadline + 30));
    const saved = await Review.findById(own._id).lean();
    expect(saved.feedbackParts).toEqual(parts);
    expect(saved.scores).toHaveLength(type === 'scored' ? 4 : 0);
    expect(saved.invalidatedAt).toBeUndefined();
    expect(await Review.countDocuments({event:event._id,recordedAt:{$type:'date'}})).toBe(73);
    expect(await Review.countDocuments({event:event._id,'lateFeedback.recordedAt':{$type:'date'},recordedAt:{$exists:false}})).toBe(1);
    expect(await Result.countDocuments({event:event._id})).toBe(15);
    if (type === 'unscored') expect(await Result.countDocuments({event:event._id,rank:{$ne:null}})).toBe(0);
    expect(await Achievement.countDocuments({event:event._id})).toBe(0);
  }, 65000);

  it('keeps modern reviews private and releases only approved competition trophies and selected share fields', async () => {
    for (const organizationKind of ['contest','meetup']) {
      const { event, texts, now } = await seed(4, { organizationKind, beta: organizationKind === 'meetup' });
      const actionAt = offset => date(+now + offset);
      await finalizeLiveEvent(id(event), now);
      const beforeOpen = await Event.findById(event._id).lean();
      await command(event, beforeOpen.revision, 'open', now);
      const assigned = await Review.find({ event:event._id, submission:texts[0]._id }).lean();
      expect(assigned).toHaveLength(3);
      const write = (row, body) => saveLiveWritingReview(id(event), String(row.reviewer), row.assignment,
        { requestId:randomUUID(), revision:0, action:'complete', scores:validScores, ...body }, actionAt(1000));
      await expect(write(assigned[0], { feedbackParts:{ liked:'a'.repeat(200), improve:'b'.repeat(121) } })).rejects.toMatchObject({status:400});
      await expect(write(assigned[0], { scores:{ style:1 } })).rejects.toMatchObject({status:400});
      await write(assigned[0], { feedbackParts:{ liked:'Güçlü başlangıç', improve:'Son imgeyi açabilirsin.' } });
      await write(assigned[1], { feedback:'Önceki istemci metni' });
      await write(assigned[2], { feedbackParts:{} });
      const stored = await Review.findById(assigned[0]._id).lean();
      expect(stored.feedbackParts).toEqual({ liked:'Güçlü başlangıç', improve:'Son imgeyi açabilirsin.' });
      expect(stored.feedback).toBeUndefined();
      expect(stored.scores.every(row => row.score === 1)).toBe(true);
      const closed = await refreshLiveEvent(id(event),actionAt(61_000));
      const frozen = await command(event,closed.revision,'finalize',actionAt(62_000));
      const result = await Result.findOne({ event:event._id, submission:texts[0]._id }).lean();
      expect(result).toMatchObject({ reviewCount:3, averageScore:4, rank:organizationKind === 'contest' ? 1 : null });
      expect(await Achievement.countDocuments({ event:event._id })).toBe(0);
      const approval = { revision:frozen.revision, reason:'Geçerli değerlendirmeler doğrulandı.' };
      let revision = frozen.revision;
      if (organizationKind === 'contest') {
        await approveLiveWritingAwards(id(event),id(admin),approval);
        await approveLiveWritingAwards(id(event),id(admin),approval);
        expect(await Achievement.countDocuments({ event:event._id })).toBe(5);
        revision++;
      } else await expect(approveLiveWritingAwards(id(event),id(admin),approval)).rejects.toMatchObject({status:409});
      await command(event,revision,'publish',actionAt(63_000));
      const owner = String(texts[0].user);
      const own = await readOwnWritingArchive(id(event),owner);
      expect(own.development).toMatchObject({ words:3, readers:3, feedbackCount:2, scored:true, insufficient:false,
        radar:{ min:1, max:5 }, relativeStrengths:[] });
      expect(own.feedback.some(row => row.text === 'Önceki istemci metni' && !row.feedbackParts)).toBe(true);
      expect((await readOwnWritingSharePreview(id(event),owner,{})).fields).not.toHaveProperty('username');
      const safePreview = { selection:{ award:true, radar:true, score:true, excerpt:true, rank:true }, excerpt:'fener' };
      const preview = await readOwnWritingSharePreview(id(event),owner,safePreview);
      expect(preview.fields).toMatchObject({ excerpt:'fener', score:4, awards:[] });
      expect(JSON.stringify(preview)).not.toMatch(/Güçlü|Önceki istemci|reviewer|submission/);
      await expect(readOwnWritingSharePreview(id(event),id(users[18]),{})).rejects.toMatchObject({status:404});
      await expect(readOwnWritingSharePreview(id(event),owner,{ ...safePreview, excerpt:'Güçlü başlangıç' })).rejects.toMatchObject({status:400});
      if (organizationKind === 'contest') {
        const trophy = await Achievement.findOne({ event:event._id, kind:'rank_1' }).lean();
        await updateOwnAchievement(id(event),id(trophy),owner,{ showAward:true, acknowledgeIdentityLink:true });
        expect((await readOwnWritingSharePreview(id(event),owner,safePreview)).fields.awards).toEqual([
          { title:expect.stringContaining('Kalem Ustaları #'), trophy:'gold' },
        ]);
        await Achievement.updateOne({ _id:trophy._id },{ $set:{ valid:false } });
        expect((await readOwnWritingSharePreview(id(event),owner,safePreview)).fields.awards).toEqual([]);
        await publishLeaderboard(id(event),id(admin),{ revision:revision+1 });
        const publicResult = (await readLeaderboard(id(event))).items[0];
        expect(publicResult).toMatchObject({ group:1, rank:1, author:null, text:own.submission.text });
        expect(publicResult).not.toHaveProperty('averageScore');
        expect(publicResult).not.toHaveProperty('criterionAverages');
        await changeLeaderboardConsent(id(event),owner,{ allowed:false });
        expect((await readLeaderboard(id(event))).items[0]).toMatchObject({ rank:1, message:'Yazar paylaşım yapmayı tercih etmedi.' });
        expect((await readOwnWritingArchive(id(event),owner)).submission.text).toBe(own.submission.text);
      } else {
        expect(preview.fields).not.toHaveProperty('rank');
        await expect(publishLeaderboard(id(event),id(admin),{ revision:revision+1 })).rejects.toMatchObject({status:409});
        await expect(readLeaderboard(id(event))).rejects.toMatchObject({status:404});
      }
    }
  });

  it('records completed reading without turning optional empty unscored input into feedback', async () => {
    const { event, now } = await seed(4, {type:'unscored', organizationKind:'meetup', beta:false});
    await finalizeLiveEvent(id(event),now);
    await command(event,(await Event.findById(event._id).lean()).revision,'open',now);
    const row = await Review.findOne({ event:event._id }).lean();
    const save = (action, revision, feedbackParts) => saveLiveWritingReview(id(event),String(row.reviewer),row.assignment,
      { action, revision, feedbackParts, requestId:randomUUID() },now);
    await expect(save('draft',0,{})).resolves.toMatchObject({status:'draft'});
    await expect(save('complete',1,{ liked:'   ' })).resolves.toMatchObject({status:'completed', review:{feedback:'', scores:[]}});
    const stored = await Review.findById(row._id).lean();
    expect(stored.feedbackParts).toEqual({ liked:'', improve:'' });
    expect(stored.feedback).toBeUndefined();
  });

  async function runFreshProcess(operation, event, user, body, now, stop) {
    const child = fork(fileURLToPath(new URL('./fixtures/liveWritingProcess.mjs', import.meta.url)), [], {
      execArgv: ['--experimental-strip-types'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
      env: { ...process.env, CHAPTER_TEST_MONGO_URI: isolatedUri, LIVE_WRITING_TEST_DB: mongoose.connection.name },
    });
    const exited = once(child, 'exit');
    const timeout = AbortSignal.timeout(15_000);
    try {
      const result = Promise.race([once(child, 'message', { signal: timeout }).then(([message]) => message),
        exited.then(([code, signal]) => { throw new Error(`Test süreci kontrol noktasından önce kapandı (${code ?? signal}).`); })]);
      child.send({ operation, event: id(event), user: String(user), body, at: +now, stop });
      return await result;
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    }
  }

  it('rolls back interrupted writes and safely replays after a commit with no acknowledgement', async () => {
    vi.stubEnv('LIVE_WRITING_RESULT_EXTRAS_ENABLED', 'true');
    try {
      const now = new Date();
      const actor = id(users[0]);
      const event = await Event.create({ name: 'Kesinti sınaması', type: 'scored', status: 'announced', announcedAt: now,
        startsAt: date(+now + 600_000), registrationOpensAt: now, registrationClosesAt: date(+now + 420_000),
        requestId: randomUUID(), requestHash: randomUUID(), settings: { totalCapacity: 4 } });
      const command = { requestId: randomUUID(), scheduleVersion: 1 };
      const interrupt = async (operation, target, user, body, time, point) => {
        expect(await runFreshProcess(operation, target, user, body, time, point)).toEqual({ reached: point });
      };
      await interrupt('participation', event, actor, command, now, 'participation');
      const filter = { event: event._id, user: users[0]._id };
      expect(await Participant.countDocuments(filter)).toBe(0);
      expect(await ParticipantCommand.countDocuments(filter)).toBe(0);
      expect((await Event.findById(event._id)).queueSequence).toBe(0);
      await interrupt('participation', event, actor, command, now, 'committed');
      await participantCommand(id(event), actor, 'join', command, now);
      expect(await Participant.countDocuments(filter)).toBe(1);
      expect(await ParticipantCommand.countDocuments(filter)).toBe(1);
      expect((await Participant.findOne(filter)).joinCount).toBe(1);

      await Event.updateOne({ _id: event._id }, { $set: { status: 'writing', approvedAt: now,
        writingStartedAt: now, writingEndsAt: date(+now + 300_000), submissionEndsAt: date(+now + 420_000) } });
      await Participant.updateOne(filter, { $set: { status: 'confirmed', attendance: { at: now } } });
      const writerId = randomUUID();
      await updateOwnLiveText(id(event), actor, 'claim', { writerId, revision: 0 }, now);
      const draft = { writerId, revision: 1, text: 'İlk kayıt sürümü' };
      await interrupt('save', event, actor, draft, now, 'text');
      expect((await Text.findOne(filter)).draft).toBeUndefined();
      await interrupt('save', event, actor, draft, now, 'committed');
      const saved = await updateOwnLiveText(id(event), actor, 'save', draft, now);
      expect(saved.text.revision).toBe(2);
      const submit = { writerId, revision: 2, text: 'Kesin metin sürümü', confirmed: true };
      await interrupt('submit', event, actor, submit, now, 'text');
      expect((await Text.findOne(filter)).submission).toBeUndefined();
      await interrupt('submit', event, actor, submit, now, 'committed');
      expect((await updateOwnLiveText(id(event), actor, 'submit', submit, now)).text.revision).toBe(3);
      expect(await Text.countDocuments(filter)).toBe(1);

      const other = users[1];
      await Participant.create({ event: event._id, user: other._id, status: 'confirmed', firstRequestedAt: now, attendance: { at: now } });
      const otherWriter = randomUUID();
      await updateOwnLiveText(id(event), id(other), 'claim', { writerId: otherWriter, revision: 0 }, now);
      const otherSubmission = { writerId: otherWriter, revision: 1, text: 'İki süreç aynı teslimi alıyor', confirmed: true };
      const replies = await Promise.all([1, 2].map(() => runFreshProcess('submit', event, id(other), otherSubmission, now)));
      expect(replies[0]).toMatchObject({ result: { outcome: 'early', text: { revision: 2 } } });
      expect(replies[1]).toEqual(replies[0]);
      expect(await Text.countDocuments({ event: event._id, user: other._id, 'submission.kind': 'early' })).toBe(1);

      const { event: reviewed, now: reviewAt } = await seed(4);
      const reviewFilter = { event: reviewed._id };
      await finalizeLiveEvent(id(reviewed), reviewAt);
      await advanceLiveWritingReviews(id(reviewed), id(admin), { action: 'open', revision: 1 }, reviewAt);
      const assignments = await Review.find(reviewFilter).lean();
      const row = assignments[0];
      const input = { assignment: row.assignment, action: 'complete', revision: 0, requestId: randomUUID(), scores: validScores, feedback: 'Test geri bildirimi' };
      await interrupt('review', reviewed, row.reviewer, input, reviewAt, 'review');
      expect((await Review.findById(row._id)).recordedAt).toBeUndefined();
      await interrupt('review', reviewed, row.reviewer, input, reviewAt, 'committed');
      const { assignment, ...body } = input;
      expect(await saveLiveWritingReview(id(reviewed), String(row.reviewer), assignment, body, reviewAt)).toMatchObject({ revision: 1, receipt: body.requestId });
      for (const remaining of assignments.slice(1)) await complete(reviewed, remaining, reviewAt, 'Test geri bildirimi');
      const deadline = date(+reviewAt + 60_000);
      await refreshLiveEvent(id(reviewed), deadline);
      const finalize = { action: 'finalize', revision: 3 };
      for (const point of ['results', 'awards']) {
        await interrupt('admin', reviewed, id(admin), finalize, deadline, point);
        expect(await Result.countDocuments(reviewFilter)).toBe(0);
        expect(await Version.countDocuments(reviewFilter)).toBe(0);
        expect(await Achievement.countDocuments(reviewFilter)).toBe(0);
        expect((await Event.findById(reviewed._id)).status).toBe('results_review');
      }
      await interrupt('admin', reviewed, id(admin), finalize, deadline, 'committed');
      await advanceLiveWritingReviews(id(reviewed), id(admin), finalize, deadline);
      expect(await Result.countDocuments(reviewFilter)).toBe(4);
      expect(await Achievement.countDocuments(reviewFilter)).toBe(20);
      const publish = { action: 'publish', revision: 4 };
      await interrupt('admin', reviewed, id(admin), publish, deadline, 'notices');
      expect((await Version.findOne(reviewFilter)).publishedAt).toBeUndefined();
      expect(await Notification.countDocuments({ liveWritingEvent: reviewed._id })).toBe(0);
      await interrupt('admin', reviewed, id(admin), publish, deadline, 'committed');
      await advanceLiveWritingReviews(id(reviewed), id(admin), publish, deadline);
      expect(await Version.countDocuments(reviewFilter)).toBe(1);
      expect(await Notification.countDocuments({ liveWritingEvent: reviewed._id })).toBe(4);
    } finally { vi.stubEnv('LIVE_WRITING_RESULT_EXTRAS_ENABLED', 'false'); }
  }, 120_000);

  it('recovers the timeline and replays results safely across independent backend processes', async () => {
    const startsAt = date(Date.now() - 10_000);
    const event = await Event.create({ name: 'Yeniden başlatma testi', type: 'scored', status: 'approved', startsAt,
      announcedAt: date(+startsAt - 600_000), approvedAt: date(+startsAt - 600_000), timeZone: 'Europe/Istanbul',
      requestId: randomUUID(), requestHash: randomUUID(), scoring: scoringV1,
      settings: { gatheringMinutes: 5, writingMinutes: 15, submissionGraceMinutes: 2, reviewMinutes: 1 } });
    const processAt = async (operation, at, body = {}) => {
      const { stdout } = await runBackend(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', serviceProcess,
        operation, id(event), id(admin), String(+at), JSON.stringify(body)], {
        cwd: fileURLToPath(new URL('../', import.meta.url)), windowsHide: true,
        env: { ...process.env, CHAPTER_TEST_MONGO_URI: isolatedUri, LIVE_WRITING_TEST_DB: mongoose.connection.name, LIVE_WRITING_RESULT_EXTRAS_ENABLED: 'true' },
      });
      return JSON.parse(stdout);
    };
    const gathered = await processAt('read', +startsAt - 1);
    expect(gathered.status).toBe('gathering');
    const starters = await Promise.all([processAt('worker', startsAt), processAt('worker', startsAt)]);
    const writing = starters[0];
    for (const snapshot of starters) expect(snapshot).toMatchObject({ status: 'writing', writingStartedAt: startsAt.toISOString(), revision: 2 });
    const pausedAt = +startsAt + 2_000;
    const paused = await processAt('live', pausedAt, { action: 'pause', revision: writing.revision, reason: 'Test duraklatması' });
    const resumeAt = +date(writing.writingEndsAt) + 2_000;
    expect(await processAt('read', resumeAt - 1)).toMatchObject({ status: 'writing_paused', pausedAt: paused.pausedAt });
    const resumed = await processAt('live', resumeAt, { action: 'resume', revision: paused.revision, reason: 'Test devamı' });
    expect(+date(resumed.writingEndsAt)).toBe(+date(writing.writingEndsAt) + resumeAt - pausedAt);
    expect(resumed.pausedMilliseconds).toBe(resumeAt - pausedAt);
    const selected = users.slice(0, 4);
    const savedAt = date(resumeAt + 1);
    await Participant.create(selected.map(user => ({ event: event._id, user: user._id, status: 'confirmed',
      firstRequestedAt: startsAt, attendance: { at: startsAt }, enteredWritingAt: startsAt })));
    await Text.create(selected.map(user => ({ event: event._id, user: user._id, anonymousCode: randomUUID(),
      timely: { text: 'Kıyıdaki fener sönmeden', words: 3, savedAt, revision: 1 } })));
    const tolerance = await processAt('read', date(resumed.writingEndsAt));
    expect(tolerance.status).toBe('submission');
    expect(tolerance.finalizedAt).toBeUndefined();
    const deadline = date(tolerance.submissionEndsAt);
    const [pool] = await Promise.all([processAt('read', deadline), processAt('read', deadline)]);
    expect(pool.reviewGroupCount).toBe(1);
    expect(await Text.countDocuments({ event: event._id, 'submission.kind': 'automatic' })).toBe(4);
    const open = { action: 'open', revision: pool.revision };
    const [reviewing] = await Promise.all([processAt('review', deadline, open), processAt('review', deadline, open)]);
    expect(reviewing.status).toBe('reviewing');
    expect(await processAt('read', +deadline + 1)).toMatchObject({ status: 'reviewing', reviewEndsAt: reviewing.reviewEndsAt });
    const assignments = await Review.find({ event: event._id }).lean();
    expect(assignments).toHaveLength(12);
    for (const row of assignments) await complete(event, row, date(+deadline + 5), 'Sentetik geri bildirim');
    const reviewDeadline = date(reviewing.reviewEndsAt);
    const calculated = await processAt('read', reviewDeadline);
    expect(calculated.status).toBe('results_review');
    const finalize = { action: 'finalize', revision: calculated.revision };
    const [finalized] = await Promise.all([processAt('review', reviewDeadline, finalize), processAt('review', reviewDeadline, finalize)]);
    expect(finalized.status).toBe('review_complete');
    expect(await Result.countDocuments({ event: event._id, rank: 1, reviewCount: 3 })).toBe(4);
    const publish = { action: 'publish', revision: finalized.revision };
    const [published] = await Promise.all([processAt('review', reviewDeadline, publish), processAt('review', reviewDeadline, publish)]);
    expect(published.status).toBe('results_published');
    expect(published.history.filter(row => row.action === 'start')).toHaveLength(1);
    expect(await Version.countDocuments({ event: event._id })).toBe(1);
    expect(await Result.countDocuments({ event: event._id })).toBe(4);
    expect(await Achievement.countDocuments({ event: event._id })).toBe(20);
    expect(await Notification.countDocuments({ liveWritingEvent: event._id })).toBe(4);
  }, 60_000);

  it('atomically freezes only valid submissions, creates groups once, and settles shared timing', async () => {
    const { event, eligible, texts, now } = await seed(16, { invalid: true });
    await Promise.all([finalizeLiveEvent(id(event), now), finalizeLiveEvent(id(event), now)]);
    const pool = await Text.find({ event: event._id, reviewGroup: { $gte: 1 } }).lean();
    expect([...Map.groupBy(pool, row => row.reviewGroup).values()].map(rows => rows.length)).toEqual([8, 8]);
    expect(pool.map(row => id(row)).sort()).toEqual(texts.slice(0, eligible.length).map(id).sort());
    expect((await Text.findById(texts[16]._id)).recovery).toHaveLength(1);
    const opened = await Promise.all([command(event, 1, 'open', now), command(event, 1, 'open', now)]);
    expect(opened).toEqual([{ status: 'reviewing', revision: 2 }, { status: 'reviewing', revision: 2 }]);
    expect(await Review.countDocuments({ event: event._id })).toBe(80);
    const groups = await readAdminLiveWritingEvaluation(id(event), id(admin), { view: 'groups', page: 1 });
    expect(groups).toMatchObject({ validTexts: 16, assigned: 80, groupCount: 2, items: [{ members: 8, missing: 40 }, { members: 8, missing: 40 }] });
    const assignment = await Review.findOne({ event: event._id });
    await command(event, 2, 'pause', date(+now + 1000), { reason: 'Bağlantı kesildi' });
    const paused = await readLiveWritingReviews(id(event), String(assignment.reviewer), date(+now + 1001));
    expect(paused).toMatchObject({ status: 'review_paused' });
    expect(paused.items.every(row => row.text === undefined)).toBe(true);
    await expect(complete(event, assignment, date(+now + 1001))).rejects.toMatchObject({ status: 409 });
    await command(event, 3, 'extend', date(+now + 2000), { reason: 'Ortak süre', minutes: 2 });
    await command(event, 4, 'resume', date(+now + 4000), { reason: 'Bağlantı düzeldi' });
    const clock = await Event.findById(event._id);
    expect(+clock.reviewEndsAt - +now).toBe(183_000);
    await command(event, 5, 'cancel', date(+now + 5000), { reason: 'Genel teknik arıza' });
    expect(await Review.countDocuments({ event: event._id, status: 'cancelled' })).toBe(80);
    expect(await Text.countDocuments({ event: event._id })).toBe(19);
  }, 30_000);

  it('synchronizes receipts, optional work and late feedback, keeps audited result versions', async () => {
    const { event, now } = await seed(15);
    await finalizeLiveEvent(id(event), now);
    await command(event, 1, 'open', now);
    const actor = users[0], actorId = id(actor);
    const own = await Review.find({ event: event._id, reviewer: actor._id }).lean();
    const target = own[0];
    const data = { action: 'draft', requestId: randomUUID(), revision: 0, scores: { exercise_fit: 1 } };
    const edit = body => saveLiveWritingReview(id(event), actorId, target.assignment, body, date(+now + 1000));
    expect(await edit(data)).toMatchObject({ revision: 1, status: 'draft' });
    expect(await edit(data)).toMatchObject({ revision: 1, receipt: data.requestId });
    const reconnected = await readLiveWritingReviews(id(event), actorId, date(+now + 1001));
    expect(reconnected.items.find(row => row.assignment === target.assignment)).toMatchObject({
      revision: 1, review: { scores: [{ criterion: 'exercise_fit', score: 1 }] },
    });
    await expect(edit({ ...data, requestId: randomUUID() })).rejects.toMatchObject({ status: 409 });
    const final = { action: 'complete', requestId: randomUUID(), revision: 1, scores: validScores, feedback: 'Kısa yorum' };
    const results = await Promise.allSettled([edit(final), edit({ ...final, requestId: randomUUID(), feedback: 'Diğer cihaz' })]);
    expect(results.map(row => row.status).sort()).toEqual(['fulfilled', 'rejected']);
    const accepted = await Review.findById(target._id).lean();
    expect(await edit(accepted.requestId === final.requestId ? final : { ...final, requestId: accepted.requestId, feedback: 'Diğer cihaz' }))
      .toMatchObject({ status: 'completed', revision: 2 });
    await expect(saveLiveWritingReview(id(event), id(users[16]), target.assignment, { scores: validScores }, now)).rejects.toMatchObject({ status: 404 });
    expect(await Signal.countDocuments({ event: event._id })).toBe(2);
    for (const row of own.slice(1)) await complete(event, row, date(+now + 2000), 'Aynı kısa yorum');
    const extraBody = { requestId: randomUUID() };
    const extra = await requestExtraReview(id(event), actorId, extraBody, date(+now + 3000));
    expect(extra.assignment).toBeTruthy();
    expect(await requestExtraReview(id(event), actorId, extraBody, date(+now + 3001))).toEqual(extra);
    const extraRow = await Review.findOne({ event: event._id, assignment: extra.assignment }).lean();
    expect(own.some(row => String(row.submission) === String(extraRow.submission))).toBe(false);
    await saveLiveWritingReview(id(event), actorId, extra.assignment, { action: 'decline', revision: 0, requestId: randomUUID() }, date(+now + 4000));
    const second = await requestExtraReview(id(event), actorId, { requestId: randomUUID() }, date(+now + 5000));
    await complete(event, await Review.findOne({ event: event._id, assignment: second.assignment }), date(+now + 6000));
    await expect(requestExtraReview(id(event), actorId, { requestId: randomUUID() }, date(+now + 7000))).rejects.toMatchObject({ status: 409 });
    const expiring = await Review.findOne({ event: event._id, status: 'pending', submission: target.submission });
    const due = date(+now + 60_000);
    const deadline = await Promise.allSettled([refreshLiveEvent(id(event), due), refreshLiveEvent(id(event), due), complete(event, expiring, due)]);
    expect(deadline.map(row => row.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
    await expect(complete(event, expiring, date(+due + 1))).rejects.toMatchObject({ status: 409 });
    const late = { requestId: randomUUID(), revision: 0, action: 'late', feedback: 'Geç kalan yorum' };
    const lateSend = () => saveLiveWritingReview(id(event), String(expiring.reviewer), expiring.assignment, late, date(+due + 100));
    expect(await lateSend()).toEqual({ lateFeedbackSaved: true });
    expect(await lateSend()).toEqual({ lateFeedbackSaved: true });
    const failing = vi.spyOn(Version, 'create').mockRejectedValueOnce(new Error('simulated interruption'));
    await expect(command(event, 3, 'finalize', date(+due + 200))).rejects.toThrow('simulated interruption');
    failing.mockRestore();
    expect(await Result.countDocuments({ event: event._id })).toBe(0);
    await command(event, 3, 'finalize', date(+due + 201));
    await command(event, 4, 'publish', date(+due + 202));
    const text = await Text.findById(target.submission);
    const owner = String(text.user);
    expect((await readOwnWritingArchive(id(event), owner)).feedback.some(row => row.kind === 'late' && !row.scores.length)).toBe(true);
    await reportLiveWritingFeedback(id(event), owner, target.assignment, { reason: 'irrelevant' });
    const queue = await readAdminLiveWritingEvaluation(id(event), id(admin), { view: 'moderation', page: 1 });
    expect(queue.reports).toBe(1);
    expect(queue.items).toEqual(expect.arrayContaining([expect.objectContaining({ assignment: target.assignment, total: 4 })]));
    expect(await Access.countDocuments({ event: event._id, action: 'evaluation_records' })).toBe(1);
    for (const conflicted of [actorId, owner]) {
      await expect(moderateLiveWritingReview(id(event), target.assignment, conflicted, { action: 'hide', reason: 'Çıkar çatışması' }))
        .rejects.toMatchObject({ status: 403 });
    }
    await moderateLiveWritingReview(id(event), target.assignment, id(admin), { action: 'hide', reason: 'Konu dışı yorum' });
    const prior = await Result.findOne({ event: event._id, submission: target.submission, version: 1 }).lean();
    expect(prior.averageScore).toBe(4);
    expect((await readOwnWritingArchive(id(event), owner)).feedback.find(row => row.id === target.assignment).text).toBeNull();
    await moderateLiveWritingReview(id(event), target.assignment, id(admin), { action: 'invalidate', reason: 'Atama için doğrulandı' });
    expect((await readOwnWritingArchive(id(event), owner)).version).toBe(1);
    const current = await Event.findById(event._id);
    await command(event, current.revision, 'publish', date(+due + 300));
    const revised = await readOwnWritingArchive(id(event), owner);
    expect(revised.version).toBe(2);
    expect(revised.result.reviewCount).toBe(prior.reviewCount - 1);
    expect(await Result.findById(prior._id).lean()).toEqual(prior);
    expect(await Review.findById(target._id).lean()).toMatchObject({ moderation: [{ action: 'hide' }, { action: 'invalidate' }] });
    expect(await Version.countDocuments({ event: event._id, publicationKey: { $type: 'string' } })).toBe(2);
    expect(await Notification.countDocuments({ liveWritingEvent: event._id })).toBe(0);
    expect(await Achievement.countDocuments({ event: event._id })).toBe(0);
  }, 30_000);

  it('accepts unscored reads without a comment or rank', async () => {
    const { event, now } = await seed(3, { type: 'unscored' });
    await finalizeLiveEvent(id(event), now);
    await command(event, 1, 'open', now);
    const row = await Review.findOne({ event: event._id });
    await expect(complete(event, row, now)).rejects.toMatchObject({ status: 400 });
    await expect(complete(event, row, now, undefined, null)).resolves.toMatchObject({ status: 'completed' });
    const deadline = date(+now + 60_000);
    await refreshLiveEvent(id(event), deadline);
    await command(event, 3, 'finalize', deadline);
    expect(await Result.findOne({ event: event._id, submission: row.submission }).lean())
      .toMatchObject({ reviewCount: 1, rank: null, averageScore: null, criterionAverages: [], achievements: [] });
  }, 20_000);

  it('recovers due legacy assignments after a connection restart without redistributing them', async () => {
    const { event, texts, now } = await seed(5);
    await finalizeLiveEvent(id(event), now);
    const deadline = date(+now + 30_000);
    await Event.updateOne({ _id: event._id }, { $set: { status: 'reviewing', reviewEndsAt: deadline },
      $unset: { reviewPoolAt: 1, reviewGroupCount: 1 } });
    await Text.updateMany({ event: event._id }, { $unset: { reviewGroup: 1 } });
    const assignments = await Review.create(texts.slice(0, 4).map((text, index) => ({
      event: event._id, reviewer: text.user, submission: texts[index ^ 1]._id, assignment: randomUUID(),
      ...(index % 2 === 0 && { recordedAt: now, scores: Object.entries(validScores).map(([criterion, score]) => ({ criterion, score })) }),
    })));
    const dbName = mongoose.connection.name;
    await mongoose.disconnect();
    await mongoose.connect(isolatedUri, { dbName });
    const settled = await refreshLiveEvent(id(event), deadline);
    expect(settled).toMatchObject({ status: 'results_review', reviewGroupCount: 3 });
    const after = await Review.find({ event: event._id }).lean();
    expect(after.map(row => row.assignment).sort()).toEqual(assignments.map(row => row.assignment).sort());
    expect(after.filter(row => row.status === 'completed')).toHaveLength(2);
    expect(after.filter(row => row.status === 'expired')).toHaveLength(2);
    await command(event, settled.revision, 'finalize', deadline);
    expect(await Result.countDocuments({ event: event._id, rank: null })).toBe(5);
  }, 20_000);
});
