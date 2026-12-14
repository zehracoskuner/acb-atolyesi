import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { contestTournamentEnabled } from '../config/liveWritingEvents.js';
import LiveWritingText from '../models/LiveWritingText.js';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import { activeReviewStatuses, LiveWritingResult as Result, LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import Note from '../models/Note.js';
import { publicExercise } from './liveWritingCatalog.js';
import { countLiveWords } from '../../shared/liveWriting.js';
import { workshopCanEndForTechnical } from '../../shared/liveWritingOrganization.js';
import { fail, missing, mutateEvent, publicEvents, readParticipationSnapshot } from './liveWritingParticipation.js';
import { resultsArePublished } from './liveWritingVisibility.js';
import { writeWorkshopOriginalNote } from './liveWritingPrivacy.js';
import { regularFeedback } from './liveWritingReviews.js';
import { settleLiveSubmissions } from './liveWritingSubmission.js';
import { lockMeetupBetaChange } from './liveWritingMeetupBeta.js';
import { writeWorkshopPhaseNotice } from './liveWritingSessionNotices.js';

const modern = { ...publicEvents, organizationKind: { $in: ['meetup', 'contest'] } };
const finalStages = ['reviewing', 'review_paused', 'review_complete', 'results_review', 'results_published', 'completed', 'cancelled'];
const original = (event, text) => event.status !== 'cancelled' &&
  !!text.submission?.text && !text.withdrawnAt && (!event.reviewPoolAt || text.reviewGroup > 0);
const openResult = event => resultsArePublished(event) && event.resultsPublication.version === event.reviewResultVersion;
const eventSummary = event => ({ id: String(event._id), name: event.name, eventNumber: event.eventNumber, seriesNumber: event.seriesNumber,
  sessionNumber: event.sessionNumber, organizationKind: event.organizationKind, startsAt: event.startsAt, timeZone: event.timeZone, beta: !!event.beta });

export async function listOwnWorkshopWorks(user, organization, page) {
  const limit = 25;
  const events = await LiveWritingText.aggregate([
    { $match: { user: new mongoose.Types.ObjectId(user),
      $or: [{ 'submission.text': { $type: 'string', $ne: '' } }, { 'recovery.0': { $exists: true } },
        { 'draft.text': { $type: 'string', $ne: '' } }, { 'timely.text': { $type: 'string', $ne: '' } }] } },
    { $lookup: { from: LiveWritingEvent.collection.name, localField: 'event', foreignField: '_id', as: 'event',
      pipeline: [{ $match: { ...modern, deletedAt: null, status: { $in: finalStages }, ...(!contestTournamentEnabled() && { contestPolicy:{ $ne:true } }),
        ...(organization && organization !== 'all' && { organizationKind: organization }) } },
      { $project: { name: 1, eventNumber: 1, seriesNumber: 1, sessionNumber: 1, organizationKind: 1, startsAt: 1, timeZone: 1,
        beta: 1, pilotReview:1, status: 1, reviewPoolAt: 1, reviewsFinalizedAt: 1, resultsPublication: 1, reviewResultVersion: 1 } }] } },
    { $unwind: '$event' },
    { $set: { hasOriginal: { $and: [
      { $ne: ['$event.status', 'cancelled'] }, { $ne: [{ $ifNull: ['$submission.text', ''] }, ''] },
      { $eq: [{ $ifNull: ['$withdrawnAt', null] }, null] },
      { $or: [{ $eq: [{ $ifNull: ['$event.reviewPoolAt', null] }, null] }, { $gte: ['$reviewGroup', 1] }] },
    ] } } },
    { $match: { $or: [{ hasOriginal: true }, { 'recovery.0': { $exists: true } }, { 'submission.text': { $type: 'string', $ne: '' } },
      { $and: [{ 'event.status': 'cancelled' }, { $or: [{ 'draft.text': { $type: 'string', $ne: '' } }, { 'timely.text': { $type: 'string', $ne: '' } }] }] }] } },
    { $sort: { 'event.startsAt': -1, 'event._id': 1 } },
    { $skip: (page - 1) * limit }, { $limit: limit + 1 },
    { $lookup: { from: Note.collection.name, localField: '_id', foreignField: 'liveWritingSource.submission', as: 'workCopy',
      pipeline: [{ $match: { user: new mongoose.Types.ObjectId(user) } }, { $project: { _id: 1 } }] } },
    { $lookup: { from: Result.collection.name, localField: '_id', foreignField: 'submission', as: 'result',
      let: { event: '$event._id', version: '$event.resultsPublication.version' },
      pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$event', '$$event'] }, { $eq: ['$version', '$$version'] }] } } },
        { $project: { _id: 1 } }, { $limit: 1 }] } },
    { $project: { event: 1, hasOriginal: 1, words: '$submission.words', workCopy: { $first: '$workCopy._id' },
      hasResult: { $gt: [{ $size: '$result' }, 0] } } },
  ]);
  return { items: events.slice(0, limit).map(row => ({ ...eventSummary(row.event), original: row.hasOriginal,
    ...(row.hasOriginal && row.words != null && { words: row.words }),
    result: !row.hasOriginal ? 'recovery' : row.hasResult && openResult(row.event) ? 'ready' : 'pending',
    ...(row.workCopy && { noteId: String(row.workCopy) }) })), nextPage: events.length > limit ? page + 1 : null };
}

function recoveries(event, row) {
  const candidates = [...(row.recovery ?? []), ...(!original(event, row) ? [row.submission] : []),
    ...(event.status === 'cancelled' ? [row.timely, row.draft] : [])];
  const unique = new Map();
  for (const copy of candidates) {
    if (!copy?.text?.trim()) continue;
    const key = createHash('sha256').update(copy.text).digest('hex');
    if (!unique.has(key)) unique.set(key, { key, text: copy.text, words: copy.words ?? countLiveWords(copy.text), savedAt: copy.savedAt ?? copy.submittedAt });
  }
  return [...unique.values()];
}

async function ownWork(event, user, session) {
  if (!finalStages.includes(event.status)) throw missing();
  const row = await LiveWritingText.findOne({ event: event._id, user }).session(session).lean();
  if (!row) throw missing();
  return row;
}

export function readOwnWorkshopWork(id, user) {
  return readParticipationSnapshot(id, async (event, session) => {
    const row = await ownWork(event, user, session);
    const copies = recoveries(event, row);
    const manuscript = original(event, row) ? { text: row.submission.text, words: row.submission.words ?? countLiveWords(row.submission.text) } : null;
    const technicalNotes = event.technicalEnd ? await Note.find({ user, 'liveWritingSource.event':event._id, 'liveWritingSource.technical':true })
      .select('title').sort('createdAt').session(session).lean() : [];
    if (!manuscript && !copies.length && !technicalNotes.length) throw missing();
    const ready = !!manuscript && openResult(event) &&
      !!await Result.exists({ event: event._id, submission: row._id, version: event.resultsPublication.version }).session(session);
    const reason = event.closedWithoutResults?.reason ?? event.technicalEnd?.reason;
    const feedback = reason ? (await Review.find({ event:event._id, submission:row._id, status:'completed', recordedAt:{$type:'date'},
      invalidatedAt:null, hiddenAt:null }).select('feedback feedbackParts').session(session).lean()).map(regularFeedback).filter(Boolean) : [];
    return { event: eventSummary(event), manuscript, copies, ready, reason, feedback,
      technicalNotes:technicalNotes.map(note => ({ id:String(note._id), title:note.title })), exercise: row.draft || row.submission || row.recovery?.length
      ? publicExercise(event) : null };
  }, { scope: modern, project: '-history' });
}

export async function saveWorkshopTechnicalNote(event, row, value, session) {
  if (!value?.trim()) return null;
  const sha = createHash('sha256').update(value).digest('hex');
  const submission = !row.withdrawnAt && row.submission?.text === value ? row._id : null;
  const filter = { user:row.user, 'liveWritingSource.event':event._id };
  const keyed = await Note.findOne({ ...filter, 'liveWritingSource.recoveryKey':sha }).select('_id').session(session).lean();
  const original = submission && !keyed && await Note.findOne({ ...filter, 'liveWritingSource.submission':submission })
    .select('_id content').session(session).lean();
  const existing = keyed || (original?.content === value && original);
  if (existing) {
    await Note.updateOne({ _id:existing._id, user:row.user }, { $set:{ 'liveWritingSource.technical':true,
      'liveWritingSource.recoveryKey':sha } }, { session, timestamps:false });
    return String(existing._id);
  }
  const [note] = await Note.create([{ user:row.user, title:`${event.name} #${event.eventNumber} · Oturum ${event.sessionNumber ?? 1} · Teknik kurtarma`,
    content:value, liveWritingSource:{ event:event._id, recoveryKey:sha, technical:true, ...(submission && !original && { submission }) } }], { session });
  return String(note._id);
}

export function manageWorkshopIncident(id, by, body) {
  const { action, revision, feed } = body ?? {};
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!['save','publish','end'].includes(action) || !Number.isSafeInteger(revision) || message.length > 1800 ||
      (action === 'end' ? !reason || reason.length > 500 : !message || typeof feed !== 'boolean')) {
    throw fail(400, 'Geçerli bir açıklama, işlem ve kayıt sürümü girin.');
  }
  return mutateEvent(id, async (event, session, at) => {
    if (action === 'end' && event.technicalEnd) return { status:event.status, revision:event.revision };
    if (event.revision !== revision) throw fail(409, 'Etkinlik değişti. Güncel durumu açın.');
    const fields = {};
    if (action === 'end') {
      if (!workshopCanEndForTechnical(event.status) || resultsArePublished(event)) {
        throw fail(409, 'Bu aşamada oturum teknik nedenle sonlandırılamaz.');
      }
      if (event.writingStartedAt && !event.finalizedAt) await settleLiveSubmissions(event, session, at);
      await lockMeetupBetaChange(event, session);
      const texts = await LiveWritingText.find({ event:event._id }).session(session).lean();
      for (const row of texts) {
        const copies = new Set([!row.withdrawnAt && row.submission?.text, row.draft?.text ?? row.timely?.text, row.recovery?.at(-1)?.text].filter(Boolean));
        for (const text of copies) await saveWorkshopTechnicalNote(event, row, text, session);
      }
      await Review.updateMany({ event:event._id, status:{ $in:activeReviewStatuses } }, { $set:{ status:'cancelled' } }, { session });
      Object.assign(fields, { status:'cancelled', technicalEnd:{ at, reason }, reviewClosedAt:event.reviewClosedAt ?? at,
        nextLiveActionAt:null, reconcileAt:null, registrationClosedAt:at, pilotHighlight:null, pilotResultNoticeAt:null });
      await writeWorkshopPhaseNotice({ ...event, ...fields }, 'technical_end', at, session);
    } else {
      fields.technicalDraft = { message, feed };
      if (action === 'publish') {
        fields.technicalNotice = { message, feed, at };
        await writeWorkshopPhaseNotice({ ...event, ...fields }, 'technical_message', at, session);
      }
    }
    await LiveWritingEvent.updateOne({ _id:event._id }, { $set:fields, $inc:{ revision:1 },
      $push:{ history:{ action:`incident_${action}`, by, at, reason:reason || undefined, from:event.status, to:fields.status ?? event.status } } }, { session });
    return { status:fields.status ?? event.status, revision:event.revision + 1 };
  }, { scope:modern });
}

export function copyOwnRecoveryToNote(id, user, key) {
  if (typeof key !== 'string' || (key !== 'original' && !/^[a-f\d]{64}$/.test(key))) throw fail(400, 'Çalışma kopyası anahtarı geçersiz.');
  return mutateEvent(id, async (event, session) => {
    const row = await ownWork(event, user, session);
    if (key === 'original') {
      if (!original(event, row)) throw missing();
      return writeWorkshopOriginalNote(event, row, user, session);
    }
    const copy = recoveries(event, row).find(item => item.key === key);
    if (!copy) throw missing();
    const existing = await Note.findOne({ user, 'liveWritingSource.event': event._id, 'liveWritingSource.recoveryKey': key })
      .select('_id').session(session).lean();
    if (existing) return { noteId: String(existing._id), created: false };
    const [note] = await Note.create([{ user, title: `${event.name} · Kurtarma kopyası`, content: copy.text,
      liveWritingSource: { event: event._id, recoveryKey: key } }], { session });
    return { noteId: String(note._id), created: true };
  }, { scope: modern, user });
}
