import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingSubmissionGate as Gate, LiveWritingSubmissionReceipt as Receipt } from '../models/LiveWritingSubmissionReceipt.js';
import { numberSettings } from '../config/liveWritingEvents.js';
import { liveTextByteLimit, normalizeLiveText, validateLiveText } from '../../shared/liveWriting.js';
import { lockActiveAccount } from './accountWrites.js';

const transaction = { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' };
const allowed = ['writing', 'writing_paused', 'submission'];
const stripeCount = 8;
const gateId = (event, stripe) => `${String(event).toLowerCase()}:${stripe}`;
export const checkedInWriter = (event, user) => ({ event, user, status: 'confirmed', 'attendance.at': { $type: 'date' } });
export function submissionPaused(event, at) {
  return (event.status === 'writing_paused' && event.pausedAt <= at) ||
    event.history?.findLast(row => ['pause', 'resume'].includes(row.action) && row.at <= at)?.action === 'pause';
}
export function submissionWindow(event, at) {
  if (event.finalizedAt || !allowed.includes(event.status) || submissionPaused(event, at)) return null;
  if (at >= event.writingStartedAt && at < event.writingEndsAt) return 'early';
  if (at >= event.writingEndsAt && at < event.submissionEndsAt) return 'technical';
  return null;
}
function sampleFor(event, text) {
  return { text, ...validateLiveText(text, event.settings?.maxWords ?? numberSettings.maxWords.default) };
}
function eligible(event, row, command, sample) {
  if (!row || row.submission || row.withdrawnAt || !sample.valid || row.writerId !== command.writerId ||
      row.revision !== command.revision) return null;
  const kind = submissionWindow(event, command.receivedAt);
  return kind === 'early' || (kind === 'technical' && row.timely?.text === sample.text) ? kind : null;
}

export function applySubmission(row, sample, receivedAt, kind) {
  const copy = kind === 'technical' ? row.timely.toObject() :
    { text: sample.text, words: sample.words, savedAt: receivedAt, revision: row.revision + 1 };
  if (kind === 'early') { row.revision++; row.draft = copy; row.timely = copy; }
  row.submission = { ...copy, submittedAt: receivedAt, kind };
}

export async function stageLiveSubmission(eventId, user, body, receivedAt) {
  if (body?.confirmed !== true || typeof body.text !== 'string' || body.text.includes('\0') ||
      Buffer.byteLength(body.text, 'utf8') > liveTextByteLimit ||
      typeof body.writerId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.writerId) ||
      !Number.isSafeInteger(body.revision) || body.revision < 0) return null;
  const command = { event: eventId, user, writerId: body.writerId, revision: body.revision, text: normalizeLiveText(body.text), receivedAt };
  const filter = { event: eventId, user };
  const scope = { _id: eventId, deletedAt: null, writingStartedAt: { $lte: receivedAt }, submissionEndsAt: { $gt: receivedAt },
    finalizedAt: null, status: { $in: allowed } };
  const stripe = parseInt(String(user).slice(-2), 16) % stripeCount;
  if (!await LiveWritingEvent.exists(scope)) {
    // A retry after the deadline can finish its own, already accepted receipt.
    // Only the previously authenticated payload and server timestamp are used.
    return Receipt.findOne({ ...filter, writerId: command.writerId, revision: command.revision, text: command.text }).lean();
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await mongoose.connection.transaction(async session => {
        await lockActiveAccount(user, session);
        const gate = await Gate.findOneAndUpdate({ _id: gateId(eventId, stripe) }, { $inc: { sequence: 1 } }, { session, new: true, upsert: true }).lean();
        if (gate.sealed) return null;
        const event = await LiveWritingEvent.findOne(scope).select('-exercise -scoring').session(session).lean();
        if (!event || !await Participant.exists(checkedInWriter(eventId, user)).session(session)) return null;
        const row = await LiveWritingText.findOne(filter).select('writerId revision submission withdrawnAt timely.text').session(session).lean();
        if (!eligible(event, row, command, sampleFor(event, command.text))) return null;
        const pending = await Receipt.findOne(filter).session(session).lean();
        if (pending) {
          if (pending.revision !== command.revision || pending.writerId !== command.writerId || pending.text !== command.text) {
            throw Object.assign(new Error('Önceki tesliminiz işleniyor. Durumu yenileyin.'), { status: 409 });
          }
          return pending;
        }
        const [receipt] = await Receipt.create([command], { session });
        return receipt.toObject();
      }, transaction);
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?._id || attempt === 2) throw error;
    }
  }
}

// The event mutation has already acquired its write lock. Sealing shares the
// gate write with intake, so a racing committed receipt is visible on retry.
export async function settleLiveSubmissions(event, session, at) {
  await Gate.bulkWrite(Array.from({ length: stripeCount }, (_, stripe) => ({ updateOne: {
    filter: { _id: gateId(event._id, stripe) }, update: { $set: { sealed: true } }, upsert: true,
  } })), { session });
  const cursor = Receipt.find({ event: event._id }).sort('_id').session(session).lean().cursor({ batchSize: 20 });
  try {
    for await (const command of cursor) {
      const row = await LiveWritingText.findOne({ event: event._id, user: command.user }).session(session);
      if (!row || !await Participant.exists(checkedInWriter(event._id, command.user)).session(session)) continue;
      const sample = sampleFor(event, command.text);
      const kind = eligible(event, row, command, sample);
      if (kind) applySubmission(row, sample, command.receivedAt, kind);
      else if (row.recovery.length < 3 && ![row.draft?.text, row.timely?.text, row.submission?.text].includes(sample.text)) {
        const key = createHash('sha256').update(sample.text).digest('hex');
        if (!row.recovery.some(entry => entry.key === key)) {
          row.recovery.push({ key, text: sample.text, words: sample.words, savedAt: at, revision: row.revision, kind: 'device' });
        }
      }
      if (row.isModified()) await row.save({ session });
    }
  } finally { await cursor.close(); }
  await Receipt.deleteMany({ event: event._id }, { session });
}
