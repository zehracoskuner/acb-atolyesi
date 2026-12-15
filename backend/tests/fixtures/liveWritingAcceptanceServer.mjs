import { once } from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { queueLiveEventWrite, prepareLiveWritingIndexes } from '../../services/liveWritingParticipation.js';
import LiveWritingText from '../../models/LiveWritingText.js';
import { LiveWritingSubmissionReceipt } from '../../models/LiveWritingSubmissionReceipt.js';
import admin from '../../routes/adminLiveWritingEvents.js';
import moderator from '../../routes/moderator.js';
import member from '../../routes/liveWritingEvents.js';
import notifications from '../../routes/notifications.js';
import notes from '../../routes/notes.js';
import feed from '../../routes/feed.js';
import feedback from '../../routes/feedback.js';
import { processPilotStartNotices } from '../../services/liveWritingSessionNotices.js';
import { runLiveWritingTick } from '../../services/liveWritingTimeline.js';
import publicRoutes from '../../routes/public.js';
import ensureAuth from '../../middlewares/ensureAuth.js';
import requireRole from '../../middlewares/requireRole.js';
import cookieOrigin from '../../middlewares/cookieOrigin.js';
import User from '../../models/User.js';
import { createNativeSession } from '../../services/authSession.js';
import Note from '../../models/Note.js';
import { stageLiveSubmission } from '../../services/liveWritingSubmission.js';

const { CHAPTER_TEST_MONGO_URI: uri, LIVE_WRITING_ACCEPTANCE_DB: dbName } = process.env;
if (!process.send || !/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[a-z0-9_-]+$/i.test(uri) ||
    !/^lw_acceptance_[a-f\d]{32}$/.test(dbName) || process.env.LIVE_WRITING_ACCEPTANCE !== 'synthetic-only' ||
    process.env.NODE_ENV !== 'test') throw new Error('Requires a dedicated synthetic acceptance replica set over loopback.');
await mongoose.connect(uri, { dbName });
await prepareLiveWritingIndexes();
const schemaCommands = [];
if (process.env.LIVE_WRITING_MANAGED_FIXTURE === 'true') {
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  await mongoose.disconnect();
  process.env.RAILWAY_ENVIRONMENT_ID = 'isolated-synthetic';
  await mongoose.connect(uri, { dbName, autoCreate: false, autoIndex: false, monitorCommands: true });
  mongoose.connection.getClient().on('commandStarted', ({ commandName }) => {
    if (['create', 'createIndexes', 'drop', 'dropIndexes', 'collMod'].includes(commandName)) schemaCommands.push(commandName);
  });
  await prepareLiveWritingIndexes();
}

const app = express();
const hits = new Map();
let inFlight = 0, peak = 0, socketCount = 0, clock, unblock, restore;
const RealDate = Date;
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args) => new target(...(args.length ? args : [clock ?? RealDate.now()])),
  get: (target, name, receiver) => name === 'now' ? () => clock ?? RealDate.now() : Reflect.get(target, name, receiver),
});
app.use((req, res, next) => {
  const run = req.get('x-local-load-run');
  const stats = run && (hits.get(run) ?? { received: 0, statuses: {} });
  if (stats) { hits.set(run, stats); stats.received++; }
  peak = Math.max(peak, ++inFlight);
  res.once('finish', () => { if (stats) stats.statuses[res.statusCode] = (stats.statuses[res.statusCode] ?? 0) + 1; });
  res.once('close', () => { inFlight--; });
  next();
}, express.json(), cookieParser(), cookieOrigin);
app.use('/api/admin/live-writing-events', ensureAuth, admin);
app.use('/api/moderator', ensureAuth, requireRole('moderator','admin'), moderator);
app.use('/api/live-writing-events', member);
app.use('/api/notifications', notifications);
app.use('/api/notes', ensureAuth, notes);
app.use('/api/feed', feed);
app.use('/api/feedback', ensureAuth, feedback);
app.use('/api/public', publicRoutes);
app.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ message: error.status ? error.message : 'Fixture operation failed.' }));

const backlog = Number(process.env.LIVE_WRITING_FIXTURE_BACKLOG);
const server = app.listen({ host: '127.0.0.1', port: 0, ...([511,2048].includes(backlog) && { backlog }) });
server.on('connection', () => { socketCount++; });
await once(server, 'listening');
process.send({ port: server.address().port });
process.on('message', async ({ id, command, event, at, run, enabled, user, payload }) => {
  const send = data => process.send({ id, ...data });
  try {
    if (command === 'clock') clock = at ?? undefined;
    if (command === 'pilot-notices') await processPilotStartNotices(new Date(at));
    if (command === 'workshop-tick') await runLiveWritingTick(new Date(at));
    if (command === 'workshop-enabled') process.env.LIVE_WRITING_EVENTS_ENABLED = String(enabled === true);
    if (command === 'schema-commands') return send({ schemaCommands });
    if (command === 'stage-submission') return send({ staged:!!await stageLiveSubmission(event,user,payload,new Date(at)) });
    if (command === 'fail-note-write') {
      const insertOne = Note.collection.insertOne;
      Note.collection.insertOne = function () {
        Note.collection.insertOne = insertOne;
        throw new mongoose.mongo.MongoNetworkError('Synthetic database access failure');
      };
    }
    if (command === 'reauthenticate') {
      const account = await User.findOne({ _id: user, email: /@example\.test$/ });
      if (!account) throw new Error('Synthetic account required');
      return send({ token: await createNativeSession(account) });
    }
    if (command === 'hold') {
      await new Promise(resolve => { void queueLiveEventWrite(event, () => new Promise(release => { unblock = release; resolve(); })); });
    }
    if (command === 'release') { unblock?.(); unblock = undefined; }
    if (command === 'metrics') return send({ stats: hits.get(run), cpu: process.cpuUsage(), rss: process.memoryUsage.rss(), peak, socketCount });
    if (command === 'fault') {
      const [model, method] = run === 'acceptance' ? [LiveWritingSubmissionReceipt, 'insertOne'] : [LiveWritingText, 'updateMany'];
      const original = model.collection[method];
      restore = () => { model.collection[method] = original; };
      model.collection[method] = async function (...args) {
        const result = await original.apply(this, args);
        if (args.some(arg => arg?.session?.inTransaction())) {
          send({ reached: run });
          await new Promise(() => {});
        }
        return result;
      };
      return send({ armed: true });
    }
    if (command === 'stop') {
      restore?.(); unblock?.();
      await new Promise(resolve => server.close(resolve));
      await mongoose.disconnect();
      send({ ok: true });
      process.disconnect();
      return;
    }
    send({ ok: true });
  } catch (error) { send({ error: error.message }); }
});
