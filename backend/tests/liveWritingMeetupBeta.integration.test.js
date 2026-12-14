import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import Event from '../models/LiveWritingEvent.js';
import User from '../models/User.js';
import { changeEventStatus, createEvent, readEvent } from '../services/liveWritingEvents.js';
import { extendMeetupBetaTarget, readMeetupBetaPolicy } from '../services/liveWritingMeetupBeta.js';
import { createWorkshopSession } from '../services/liveWritingSessions.js';

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const dbName = `meetup_beta_${randomUUID().replaceAll('-', '')}`;
const now = new Date('2031-02-14T12:00:00Z');
const by = row => String(row._id);
let admin, member;

beforeAll(async () => {
  if (!uri) return;
  if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri)) throw new Error('Use the isolated loopback replica set');
  vi.stubEnv('LIVE_WRITING_EVENTS_ENABLED', 'true');
  await mongoose.connect(uri, { dbName });
  [admin, member] = await User.create([
    { kullaniciAdi:'Beta yönetici', email:'beta-admin@example.test', role:'admin' },
    { kullaniciAdi:'Beta üye', email:'beta-member@example.test', role:'user' },
  ]);
});

afterAll(async () => {
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  vi.unstubAllEnvs();
});

async function draft(extra = {}) {
  return (await createEvent({ requestId:randomUUID(), shortDescription:'Beta planlaması', organizationKind:'meetup', type:'unscored',
    timeZone:'UTC', startsAt:'2031-02-14T16:00', registrationOpensAt:'2031-02-14T12:10', registrationClosesAt:'2031-02-14T14:00',
    ...extra }, by(admin), now)).item;
}
const statusInput = (event, action) => ({ event:by(event), body:{ action, revision:event.revision, reason:'İzole beta testi' } });
const change = (event, action) => changeEventStatus(by(event), statusInput(event,action).body, by(admin), now);

async function simultaneous(commands) {
  const signal = AbortSignal.timeout(20_000);
  const children = commands.map(() => {
    const child = fork(fileURLToPath(new URL('./fixtures/liveWritingBetaProcess.mjs', import.meta.url)), [], {
      windowsHide:true, stdio:['ignore','ignore','inherit','ipc'], execArgv:['--experimental-strip-types'],
      env:{ NODE_ENV:'test', CHAPTER_TEST_MONGO_URI:uri, LIVE_WRITING_TEST_DB:dbName, LIVE_WRITING_EVENTS_ENABLED:'true' },
    });
    return { child, exited: once(child, 'exit'),
      ready: once(child, 'message', { signal }).then(([message]) => expect(message).toEqual({ ready:true })) };
  });
  let received = false;
  try {
    await Promise.all(children.map(entry => entry.ready));
    const responses = await Promise.all(children.map(({ child }, index) => {
      const response = once(child, 'message', { signal }).then(([message]) => message);
      child.send({ ...commands[index], user:by(admin), now:+now });
      return response;
    }));
    received = true;
    return responses;
  } finally {
    for (const { child } of children) if (!received && child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.all(children.map(entry => entry.exited));
  }
}

it.skipIf(!uri)('reserves the last place across processes, releases only cancelled meetups and audits an explicit target increase', async () => {
  for (let index = 0; index < 9; index++) expect((await change(await draft(),'announce')).beta).toBe(true);
  expect(await readMeetupBetaPolicy()).toMatchObject({ target:10, completed:0, planned:9, remaining:1, revision:0 });

  const candidates = [await draft(), await draft()];
  const attempts = await simultaneous(candidates.map(row => statusInput(row,'announce')));
  const rejected = candidates[attempts.findIndex(row => row.status === 409)];
  const accepted = attempts.find(row => row.result)?.result;
  expect(attempts.filter(row => row.result)).toHaveLength(1);
  expect(accepted.beta).toBe(true);
  expect(await Event.findById(rejected._id).lean()).toMatchObject({ status:'draft', seriesNumber:rejected.seriesNumber });
  expect((await Event.findById(rejected._id).lean()).announcedAt).toBeUndefined();
  expect((await readEvent(by(rejected))).betaProgress).toMatchObject({ completed:0, planned:10, remaining:0 });
  const later = await draft();
  expect(later.seriesNumber).toBe(12);
  await expect(change(later,'announce')).rejects.toMatchObject({ status:409 });
  await expect(draft({ betaExtended:true })).rejects.toMatchObject({ status:400 });

  const session = async startsAt => {
    const { id } = await createWorkshopSession(by(accepted),by(admin),{ requestId:randomUUID(), startsAt });
    return Event.findById(id).lean();
  };
  const second = await session('2031-02-14T16:30:00Z');
  const third = await session('2031-02-14T17:00:00Z');
  expect(second.beta).toBe(true);
  await change(accepted,'cancel');
  await change(second,'cancel');
  expect(await readMeetupBetaPolicy()).toMatchObject({ completed:0, planned:10, remaining:0 });
  const [cancel, retry] = await simultaneous([statusInput(third,'cancel'),statusInput(rejected,'announce')]);
  expect(cancel.result.status).toBe('cancelled');
  const afterCancel = retry.result ?? await change(rejected,'announce');
  expect(afterCancel).toMatchObject({ beta:true, seriesNumber:rejected.seriesNumber });
  expect((await Event.findById(accepted._id).lean())).toMatchObject({ beta:true, status:'cancelled', seriesNumber:accepted.seriesNumber });
  expect(await readMeetupBetaPolicy()).toMatchObject({ completed:0, planned:10, remaining:0 });

  const { id: anotherId } = await createWorkshopSession(by(afterCancel),by(admin),{ requestId:randomUUID(), startsAt:'2031-02-14T18:00:00Z' });
  const another = await Event.findById(anotherId).lean();
  await Event.updateMany({ _id:{ $in:[afterCancel._id,another._id] } }, {
    $set:{ status:'results_published', reviewsFinalizedAt:now, reviewResultVersion:1,
      resultsPublication:{ version:1, publishedAt:now, publishedBy:admin._id } },
  });
  const completed = await simultaneous([afterCancel,another].map(row => ({ ...statusInput(row,'complete'), method:'complete' })));
  expect(completed.map(row => row.result?.status)).toEqual(['completed','completed']);
  expect(await readMeetupBetaPolicy()).toMatchObject({ completed:1, planned:9, remaining:0 });

  const body = { target:11, revision:0, reason:'Ek pilot buluşması' };
  await expect(extendMeetupBetaTarget(by(member),body)).rejects.toMatchObject({ status:403 });
  await expect(extendMeetupBetaTarget(by(admin),{ ...body, reason:' ' })).rejects.toMatchObject({ status:400 });
  const extension = await simultaneous([{ method:'target', body }, { method:'target', body:{ ...body, target:12 } }]);
  expect(extension.filter(row => row.status === 409)).toHaveLength(1);
  const winner = extension.find(row => row.result).result;
  expect(winner).toMatchObject({ revision:1, completed:1, planned:9, remaining:winner.target-10 });
  const policy = await readMeetupBetaPolicy();
  expect(policy.history).toEqual([{ previousTarget:10, target:winner.target, by:admin._id, reason:body.reason, at:expect.any(Date) }]);
  expect((await change(later,'announce')).beta).toBe(true);
  expect(await readMeetupBetaPolicy()).toMatchObject({ target:winner.target, completed:1, planned:10, remaining:winner.target-11 });

  // Older versions could publish more beta meetups than the configured goal.
  const historical = [await draft(), await draft()];
  await Event.updateMany({ _id:{ $in:historical.map(row => row._id) } }, { $set:{ beta:true, status:'announced', announcedAt:now } });
  expect(await readMeetupBetaPolicy()).toMatchObject({ target:winner.target, completed:1, planned:12, remaining:0 });
  const pending = await draft();
  await expect(change(pending,'announce')).rejects.toMatchObject({ status:409 });
  const old = await Event.find({ _id:{ $in:historical.map(row => row._id) } }).sort('seriesNumber').lean();
  expect(old.map(({ beta, status, seriesNumber }) => ({ beta, status, seriesNumber }))).toEqual(
    historical.map(({ seriesNumber }) => ({ beta:true, status:'announced', seriesNumber })));
}, 85_000);
