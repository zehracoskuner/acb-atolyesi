import mongoose from 'mongoose';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import { workshopTitle } from '../../shared/liveWritingOrganization.js';

const sequence = new mongoose.Schema({ _id: String, last: Number }, { versionKey: false });
export const LiveWritingSequence = mongoose.model('LiveWritingSequence', sequence);
const counter = { _id: 'events' };

export function liveWritingEventLabel(event) {
  return workshopTitle(event);
}

export async function allocateEventNumber(session, organization) {
  const filter = organization ? { _id: `series:${organization}` } : counter;
  const { last } = await LiveWritingSequence.findOneAndUpdate(filter, { $inc: { last: 1 } }, { upsert: true, new: true, session }).lean();
  if (!Number.isSafeInteger(last)) throw new RangeError('Etkinlik numarası üst sınırına ulaşıldı.');
  return last;
}

export async function ensureEventNumber(event, session) {
  if (event.eventNumber) return event.eventNumber;
  const eventNumber = await allocateEventNumber(session);
  await LiveWritingEvent.collection.updateOne({ _id: event._id, eventNumber: null }, { $set: { eventNumber } }, { session });
  return eventNumber;
}

export async function prepareEventNumbers() {
  const highest = await LiveWritingEvent.findOne({ eventNumber: { $type: 'number' } }).sort({ eventNumber: -1 })
    .select('eventNumber').lean();
  await LiveWritingSequence.updateOne(counter, { $max: { last: highest?.eventNumber ?? 0 } }, { upsert: true });
  const missing = { eventNumber: null };
  const legacy = LiveWritingEvent.find(missing).sort({ createdAt: 1, _id: 1 }).select('_id').lean().cursor();
  for await (const { _id } of legacy) {
    await mongoose.connection.transaction(async session => {
      const event = await LiveWritingEvent.findOne({ _id, ...missing }).select('eventNumber').session(session).lean();
      if (event) await ensureEventNumber(event, session);
    });
  }
}
