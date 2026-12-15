import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import JSZip from 'jszip';
import mongoose from 'mongoose';
import { getJwtSecret } from '../config/jwt.js';
import Event from '../models/LiveWritingEvent.js';
import { LiveWritingSubmissionGate } from '../models/LiveWritingSubmissionReceipt.js';
import Feedback from '../models/Feedback.js';
import Note from '../models/Note.js';
import Notification from '../models/Notification.js';
import { fail, missing, prepareLiveWritingIndexes, validId } from './liveWritingParticipation.js';
import { requireArchiveScope, requireLiveWritingRole } from './liveWritingStaffAccess.js';
import { lockMeetupBetaChange } from './liveWritingMeetupBeta.js';

const active = new Set(['gathering', 'writing', 'writing_paused', 'submission', 'reviewing', 'review_paused']);
const maxBytes = 40 * 1024 * 1024;
const lifetime = 30 * 60_000;
const ejson = rows => mongoose.mongo.BSON.EJSON.stringify(rows, { relaxed: false });
const sign = payload => createHmac('sha256', getJwtSecret()).update(`workshop-deletion:${payload}`).digest();
const released = () => fail(409, 'Kayıt değişmiş. Silmeden önce yeni bir yedek indir.');

function readReceipt(receipt, id, admin) {
  if (typeof receipt !== 'string' || receipt.length > 512) throw fail(400, 'Önce etkinlik yedeğini indir.');
  const [payload, signature, extra] = receipt.split('.');
  const verified = signature && Buffer.from(signature, 'base64url');
  if (extra || verified?.length !== 32 || !timingSafeEqual(verified, sign(payload))) throw fail(400, 'Yedek doğrulanamadı.');
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (data.id !== id || data.admin !== admin || data.expires < Date.now()) throw fail(409, 'Yedek onayının süresi doldu. Yeniden indir.');
  return data.hash;
}

async function snapshot(id, admin, session) {
  if (!validId(id)) throw missing();
  await requireLiveWritingRole(admin, 'admin', session);
  const event = await Event.findOne({ _id: id, deletedAt: null }).session(session).lean();
  if (!event) throw missing();
  const scope = event.parentEvent ? { _id: event._id } : { $or: [{ _id: event._id }, { parentEvent: event._id }] };
  const events = await Event.find(scope).select('_id status organizationKind parentEvent').sort('_id').session(session).lean();
  if (events.some(row => active.has(row.status))) throw fail(409, 'Etkinliğin açık oturumlarını kapattıktan sonra sil.');
  for (const row of events) await requireArchiveScope(row, admin, session);
  const ids = events.map(row => row._id);
  const related = { $in: ids };
  const records = Object.values(mongoose.models).filter(model => model.modelName.startsWith('LiveWriting') && model.schema.path('event'))
    .map(model => [model.collection, model.schema.path('seriesEvent') ? { $or: [{ event: related }, { seriesEvent: related }] } : { event: related }]);
  const sets = [[Event.collection, scope], ...records,
    [LiveWritingSubmissionGate.collection, { _id: { $in: ids.map(id => new RegExp(`^${id}:`)) } }],
    [Feedback.collection, { workshopEvent: related }], [Note.collection, { 'liveWritingSource.event': related }],
    [Notification.collection, { liveWritingEvent: related }],
  ].sort(([left], [right]) => left.name.localeCompare(right.name));
  const files = new Map();
  const digest = createHash('sha256');
  let bytes = 0;
  for (const [collection, filter] of sets) {
    const chunks = [];
    const cursor = collection.find(filter, { session, sort: { _id: 1 }, maxTimeMS: 20_000 });
    for await (const row of cursor) {
      const line = `${ejson(row)}\n`;
      bytes += Buffer.byteLength(line);
      if (bytes > maxBytes) throw fail(413, 'Yedek boyut sınırı aşıldı. Silme işlemi başlatılmadı.');
      chunks.push(line);
    }
    const content = chunks.join('');
    files.set(`${collection.name}.ejsonl`, content);
    digest.update(collection.name).update('\0').update(content).update('\0');
  }
  return { event, sets, ids, files, hash: digest.digest('hex') };
}

export async function downloadDeletionBackup(req, res) {
  const id = req.params.id, admin = String(req.user.id);
  await prepareLiveWritingIndexes();
  const { files, hash } = await mongoose.connection.transaction(session => snapshot(id, admin, session));
  const zip = new JSZip();
  for (const [name, content] of files) zip.file(name, content);
  zip.file('yedek.json', JSON.stringify({ version: 1, event: id, format: 'MongoDB Extended JSON Lines', sha256: hash, createdAt: new Date() }, null, 2));
  const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const payload = Buffer.from(JSON.stringify({ id, admin, hash, expires: Date.now() + lifetime })).toString('base64url');
  res.append('Access-Control-Expose-Headers', 'Content-Disposition, X-Workshop-Backup');
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="atolye-yedek-${id}.zip"`,
    'X-Workshop-Backup': `${payload}.${sign(payload).toString('base64url')}` });
  res.send(data);
}

export async function deleteBackedUpWorkshop(id, admin, receipt) {
  const expected = readReceipt(receipt, id, admin);
  await prepareLiveWritingIndexes();
  return mongoose.connection.transaction(async session => {
    const { hash, event, ids, sets } = await snapshot(id, admin, session);
    if (hash !== expected) throw released();
    await lockMeetupBetaChange(event, session);
    const events = sets.find(([collection]) => collection === Event.collection);
    const result = await events[0].deleteMany(events[1], { session });
    if (result.deletedCount !== ids.length) throw released();
    for (const [collection, filter] of sets) {
      if (collection !== Event.collection) await collection.deleteMany(filter, { session });
    }
    await Event.updateMany({ followUpFrom: { $in: ids } }, { $unset: { followUpFrom: 1 } }, { session });
  });
}
