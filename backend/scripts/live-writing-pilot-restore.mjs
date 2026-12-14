import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import Event from '../models/LiveWritingEvent.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingResult as Result, LiveWritingResultVersion as Version } from '../models/LiveWritingReview.js';
import { LiveWritingSubmissionReceipt as Receipt } from '../models/LiveWritingSubmissionReceipt.js';
import { prepareLiveWritingIndexes } from '../services/liveWritingParticipation.js';
import { resultsArePublished, readLeaderboardConsent } from '../services/liveWritingVisibility.js';
import { isolatedWorkshop } from '../tests/fixtures/liveWritingAcceptanceHarness.mjs';

const toolsDirectory = process.argv[2];
if (!toolsDirectory) throw new Error('Pass the installed MongoDB Database Tools bin directory.');
const execute = promisify(execFile);
const rehearsal = await isolatedWorkshop();
const { uri, dbName } = rehearsal.backupSource;
const target = `${dbName}_restored`;
const archive = join(tmpdir(), `${dbName}.archive.gz`);
const tool = name => join(toolsDirectory, process.platform === 'win32' ? `${name}.exe` : name);
const clock = new Date();
const synthetic = () => new mongoose.Types.ObjectId();
try {
  await prepareLiveWritingIndexes();
  const event = synthetic(), writer = synthetic(), removed = synthetic(), manuscript = synthetic(), admin = synthetic();
  const commands = [
    [Event, [{ _id:event, requestId:randomUUID(), name:'Sentetik geri yükleme', organizationKind:'meetup', pilotReview:true,
      beta:true, status:'completed', eventNumber:1, announcedAt:clock, reviewsFinalizedAt:clock, reviewResultVersion:1,
      resultsPublication:{ publishedBy:admin, version:1, publishedAt:clock }, seriesCompletedAt:clock }]],
    [Participant, [{ event, user:writer, status:'confirmed', leaderboardConsent:{ allowed:false, changedAt:clock, noticeVersion:2 } },
      { event, user:removed, status:'confirmed' }]],
    [Text, [{ _id:manuscript, event, user:writer, anonymousCode:'Sentetik', submission:{ text:'Sentetik özgün metin.', kind:'early' } }]],
    [Receipt, [{ event, user:writer, outcome:'early', requestId:randomUUID(), receivedAt:clock }]],
    [Result, [{ event, submission:manuscript, version:1, reviewCount:0, averageScore:null, rank:null }]],
    [Version, [{ event, version:1, approvedBy:admin, approvedAt:clock, publishedBy:admin, publishedAt:clock, publicationKey:'synthetic-pilot:1' }]],
  ];
  await mongoose.connection.transaction(async session => {
    for (const [model, rows] of commands) await model.collection.insertMany(rows, { session });
    await Participant.deleteOne({ event, user:removed }, { session });
  });
  await execute(tool('mongodump'), ['--uri', uri, '--db', dbName, '--gzip', `--archive=${archive}`], { timeout:60000 });
  await execute(tool('mongorestore'), ['--uri', uri, '--gzip', `--archive=${archive}`, `--nsFrom=${dbName}.*`,
    `--nsTo=${target}.*`, '--stopOnError'], { timeout:60000 });
  const restored = mongoose.connection.useDb(target).db;
  const restoredEvent = await restored.collection(Event.collection.name).findOne({ _id:event });
  const members = restored.collection(Participant.collection.name);
  assert.equal(resultsArePublished(restoredEvent), true);
  assert.equal(restoredEvent.reviewResultVersion, 1);
  assert.equal(readLeaderboardConsent(await members.findOne({ event, user:writer }), restoredEvent).allowed, false);
  assert.equal(await members.findOne({ event, user:removed }), null);
  for (const [model] of commands.slice(2)) assert.equal(await restored.collection(model.collection.name).countDocuments({ event }), 1);
  const results = restored.collection(Result.collection.name);
  assert((await results.indexes()).some(index => index.unique && Object.keys(index.key).join() === 'event,submission,version'));
  await assert.rejects(results.insertOne({ event, submission:manuscript, version:1 }), { code:11000 });
  console.log('Local MongoDB dump and restore passed: result version, receipt, withdrawn publication consent, deleted member, unique indexes.');
} finally {
  try { await unlink(archive).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  finally { await rehearsal.close(); }
}
