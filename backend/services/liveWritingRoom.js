import { createHash, randomBytes } from 'node:crypto';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingSubmissionReceipt as Receipt } from '../models/LiveWritingSubmissionReceipt.js';
import { LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import { liveTextByteLimit, liveWritingStages as liveStages, normalizeLiveText, validateLiveText } from '../../shared/liveWriting.js';
import { mutateEvent, readParticipationSnapshot, validRequestId } from './liveWritingParticipation.js';
import { availableLiveActions, liveConflict, liveEnabled, liveError, liveSetting, liveStartMode, refreshLiveEvent } from './liveWritingTimeline.js';
import { applySubmission, checkedInWriter, stageLiveSubmission, submissionPaused, submissionWindow } from './liveWritingSubmission.js';
import { publicExercise } from './liveWritingCatalog.js';
import { workshopLobbyPresenceSince } from './liveWritingSchedule.js';
import Note from '../models/Note.js';
import { saveWorkshopTechnicalNote } from './liveWritingWorks.js';

const recentMilliseconds = 30_000;
const heartbeatMilliseconds = 12_000;
const missing = () => liveError(404, 'Yazma odası bulunamadı.');
const newCode = () => `Metin ${randomBytes(8).toString('hex').toUpperCase()}`;
const canWrite = (event, at) => event.status === 'writing' && at < event.writingEndsAt;

async function authorize(id, user, session) {
  const row = await Participant.findOne(checkedInWriter(id, user)).select('status attendance lastSeenAt enteredWritingAt').session(session ?? null).lean();
  if (!row) throw missing();
  return row;
}

async function recordPresence(member, event, at, session) {
  const cutoff = new Date(+at - heartbeatMilliseconds);
  const entered = canWrite(event, at) && !member.enteredWritingAt;
  if (!liveStages.includes(event.status) || event.finalizedAt || (!entered && member.lastSeenAt > cutoff)) return;
  await Participant.updateOne({ _id: member._id, status: 'confirmed',
    $or: [{ lastSeenAt: { $lte: cutoff } }, { lastSeenAt: null }, ...(entered ? [{ enteredWritingAt: null }] : [])] },
  { $max: { lastSeenAt: at }, ...(entered && { $min: { enteredWritingAt: at } }) }, { session });
}

function timeline(event, at) {
  const { name, status, startsAt, revision, timeZone, writingStartedAt, writingEndsAt, pausedAt, submissionEndsAt, finalizedAt,
    extendedMinutes = 0, pausedMilliseconds = 0 } = event;
  return { id: String(event._id), name, status, startsAt, revision, timeZone, writingStartedAt, writingEndsAt, submissionEndsAt, pausedAt,
    technicalNotice:event.technicalNotice?.message, ...(event.technicalEnd && { technicalEnd:'Oturum teknik bir aksaklık nedeniyle sonlandırıldı.' }),
    finalizedAt, extendedMinutes, pausedMilliseconds, serverTime: at.toISOString(),
    writingMinutes: liveSetting(event, 'writingMinutes'), reviewMinutes: liveSetting(event, 'reviewMinutes'), maxWords: liveSetting(event, 'maxWords') };
}

function revealed(event) {
  return liveStages.includes(event.status) ? publicExercise(event) : null;
}

export async function readLiveRoom(id, user, now) {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw missing();
  const member = await authorize(id, user);
  const event = await refreshLiveEvent(id, now);
  if (!event.approvedAt || (!liveStages.includes(event.status) && !event.writingStartedAt)) throw missing();
  const at = now ?? new Date();
  const [, checkedIn, ownWriter] = await Promise.all([
    recordPresence(member, event, at),
    Participant.countDocuments({ event: id, status: 'confirmed', 'attendance.at': { $type: 'date' } }),
    LiveWritingText.findOne({ event: id, user }).select('writerId revision -_id').lean(),
  ]);
  const reviewAccess = !!(event.finalizedAt && event.reviewPoolAt && !(event.contestPolicy && event.contestCommunityAt) &&
    await Review.exists({ event:id, reviewer:user, status:{ $in:['pending','reading','draft','completed','expired'] } }));
  return { ...timeline(event, at), participant: { status: member.status, attendance: member.attendance }, checkedIn, exercise: revealed(event),
    organizationKind: event.organizationKind, seriesNumber: event.seriesNumber, eventNumber: event.eventNumber,
    sessionNumber: event.sessionNumber, beta: !!event.beta, reviewAccess,
    writer: { writerId: ownWriter?.writerId ?? null, revision: ownWriter?.revision ?? 0 } };
}

function ownText(row, event) {
  if (!row) return { revision: 0, writerId: null, draft: null, submission: null, recovery: [], withdrawnAt: null };
  const { revision, writerId, draft, submission, recovery, withdrawnAt, invalidAt, timely } = row;
  return { revision, writerId, draft, recovery, invalidAt, withdrawnAt: withdrawnAt ?? null,
    timely: timely ? { revision: timely.revision, savedAt: timely.savedAt } : null,
    submission: submission ? { ...submission, anonymousCode: row.anonymousCode, eligible: !withdrawnAt && event.status !== 'cancelled' } : null };
}

export async function readOwnLiveText(id, user) {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw missing();
  await authorize(id, user);
  await refreshLiveEvent(id);
  return readParticipationSnapshot(id, async (event, session) => {
    await authorize(id, user, session);
    const text = ownText(await LiveWritingText.findOne({ event:id, user }).session(session).lean(), event);
    const note = event.technicalEnd && await Note.findOne({ user, 'liveWritingSource.event':event._id, 'liveWritingSource.technical':true })
      .select('_id').session(session).lean();
    return { ...text, ...(note && { technicalNoteId:String(note._id) }) };
  }, { project: '-exercise -scoring -history' });
}

function version(body) {
  if (!validRequestId(body?.writerId) || !Number.isSafeInteger(body.revision) || body.revision < 0) {
    throw liveError(400, 'Geçerli bir yazma oturumu ve taslak sürümü gerekli.');
  }
}

function content(body, event) {
  if (typeof body?.text !== 'string' || Buffer.byteLength(body.text, 'utf8') > liveTextByteLimit || body.text.includes('\0')) {
    throw liveError(400, 'Metin okunamadı veya kayıt boyutu sınırını aşıyor.');
  }
  const text = normalizeLiveText(body.text);
  return { text, ...validateLiveText(text, liveSetting(event, 'maxWords')) };
}

function recoveryEntry(row, sample, at, kind, preserveDraft = false) {
  if (!preserveDraft && (row.draft?.text === sample.text || row.timely?.text === sample.text || row.submission?.text === sample.text)) return null;
  if (!sample.text.trim()) return null;
  const key = createHash('sha256').update(sample.text).digest('hex');
  if (row.recovery.some(item => item.key === key)) return null;
  if (row.recovery.length >= 3) throw liveError(409, 'Sunucuda üç farklı kurtarma kaydı var. Yeni metni cihazınızda saklayın.');
  return { key, text: sample.text, words: sample.words, savedAt: at, revision: row.revision, kind };
}

export async function updateOwnLiveText(id, user, action, body, now) {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw missing();
  const submitting = action === 'submit';
  let receivedAt = submitting ? now ?? new Date() : undefined;
  const receipt = submitting ? await stageLiveSubmission(id, user, body, receivedAt) : null;
  if (receipt) receivedAt = receipt.receivedAt;
  if (!submitting) {
    await authorize(id, user);
    await refreshLiveEvent(id, now);
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await mutateEvent(id, async (event, session, at) => {
        const member = await authorize(id, user, session);
        const filter = { event: event._id, user };
        let row = await LiveWritingText.findOne(filter).session(session);
        if (receipt) await Receipt.deleteOne({ _id: receipt._id }, { session });
        if (['claim', 'save'].includes(action) && await Receipt.exists(filter).session(session)) throw liveConflict();
        if (!event.writingStartedAt) throw liveConflict();
        if (action === 'claim') {
          version(body);
          const preservingDraft = body.preserveDraft === true;
          if (row?.writerId === body.writerId && !preservingDraft) return { text: ownText(row.toObject(), event) };
          if (!canWrite(event, at) || row?.submission || row?.withdrawnAt || body.revision !== (row?.revision ?? 0)) throw liveConflict();
          await recordPresence(member, event, at, session);
          row ??= new LiveWritingText({ ...filter, anonymousCode: newCode() });
          if (preservingDraft && row.draft) {
            const copy = recoveryEntry(row, row.draft, at, 'device', true);
            if (copy) row.recovery.push(copy);
          }
          row.writerId = body.writerId;
          row.revision++;
        } else if (action === 'withdraw') {
          if (row?.withdrawnAt) return { text: ownText(row.toObject(), event) };
          if (event.finalizedAt || !(liveStages.includes(event.status) || event.status === 'cancelled')) throw liveConflict();
          row ??= new LiveWritingText({ ...filter, anonymousCode: newCode() });
          row.withdrawnAt = at;
        } else {
          const sample = content(body, event);
          if (action === 'recover' && event.technicalEnd && sample.text.trim()) {
            row ??= new LiveWritingText({ ...filter, anonymousCode:newCode() });
            if (row.recovery.length < 3) {
              const copy = recoveryEntry(row, sample, at, 'device');
              if (copy) { row.recovery.push(copy); await row.save({ session }); }
            }
            const technicalNoteId = await saveWorkshopTechnicalNote(event, row, sample.text, session);
            return { text:{ ...ownText(row.toObject(), event), technicalNoteId }, outcome:'recovery' };
          }
          if (action !== 'recover') version(body);
          if (action === 'submit' && body.confirmed !== true) throw liveError(400, 'Nihai teslim onayı gerekiyor.');
          if (action === 'submit' && row?.submission?.text === sample.text && !row.withdrawnAt) return { text: ownText(row.toObject(), event), outcome: row.submission.kind };
          const paused = submitting && submissionPaused(event, receivedAt);
          const window = submitting && submissionWindow(event, receivedAt);
          const timely = window === 'early';
          const tolerance = window === 'technical';
          if (submitting && row?.submission && (timely || tolerance)) throw liveConflict();
          if (action === 'save' && row?.writerId === body.writerId && row?.draft?.text === sample.text) {
            return { text: ownText(row.toObject(), event), outcome: 'saved' };
          }
          if (action !== 'recover' && row?.writerId !== body.writerId) throw liveConflict();
          const active = (submitting ? timely : canWrite(event, at)) && !row?.submission && !row?.withdrawnAt;
          const technical = tolerance && !row?.withdrawnAt && !row?.submission && row?.timely?.text === sample.text;
          if ((active || technical) && action !== 'recover' && row.revision !== body.revision) throw liveConflict();
          if (action !== 'recover' && (submitting ? paused : event.status === 'writing_paused')) throw liveConflict();
          if (action === 'save' && active) {
            row.revision++;
            row.draft = { text: sample.text, words: sample.words, savedAt: at, revision: row.revision };
            if (sample.valid) row.timely = row.draft.toObject();
            else row.invalidAt = at;
            await row.save({ session });
            return { text: ownText(row.toObject(), event), outcome: 'saved' };
          }
          if (action === 'submit' && (active || technical) && sample.valid) {
            applySubmission(row, sample, receivedAt, technical ? 'technical' : 'early');
            await row.save({ session });
            return { text: ownText(row.toObject(), event), outcome: row.submission.kind };
          }
          row ??= new LiveWritingText({ ...filter, anonymousCode: newCode() });
          const lateSubmission = tolerance;
          const kind = !sample.valid ? 'invalid' : lateSubmission ? 'late_submission'
            : (event.writingEndsAt && at >= event.writingEndsAt) ? 'after_deadline' : 'device';
          const entry = recoveryEntry(row, sample, at, kind);
          if (entry) row.recovery.push(entry);
          if (!sample.valid && !row.invalidAt) row.invalidAt = at;
          await row.save({ session });
          return { text: ownText(row.toObject(), event), outcome: !sample.valid ? 'invalid' : lateSubmission ? 'late_recovery' : 'recovery' };
        }
        await row.save({ session });
        return { text: ownText(row.toObject(), event) };
      }, { now, user, ...(submitting && { project: '-exercise -scoring' }) });
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?.anonymousCode || attempt === 3) throw error;
    }
  }
}

export async function adminLiveRoom(id, now) {
  await refreshLiveEvent(id, now);
  return readParticipationSnapshot(id, async (event, session, at) => {
    const count = condition => ({ $sum:{ $cond:[condition,1,0] } });
    const confirmed = { $eq:['$status','confirmed'] };
    const confirmedWithDate = field => ({ $and:[confirmed,{ $eq:[{ $type:field },'date'] }] });
    const [participation] = await Participant.aggregate([
      { $match:{ event:event._id } },
      { $group:{ _id:null, applications:{ $sum:1 },
        assigned:count({ $in:['$status',['reserved','offered','confirmed','expired']] }),
        awaitingReconfirmation:count({ $and:[{ $in:['$status',['reserved','offered']] },
          { $or:[!!event.postponedFromStartsAt,{ $ne:[{ $ifNull:['$previousSession',null] },null] }] }] }),
        confirmed:count(confirmed), attendance:count(confirmedWithDate('$attendance.at')),
        roomEntered:count(confirmedWithDate('$roomEnteredAt')), enteredWriting:count(confirmedWithDate('$enteredWritingAt')),
        inWaitingRoom:count({ $and:[confirmed, { $in:[event.status, ['approved','gathering']] },
          { $eq:[{ $type:'$roomEnteredAt' },'date'] }, { $eq:[{ $ifNull:['$enteredWritingAt',null] },null] },
          { $gte:['$lastSeenAt', workshopLobbyPresenceSince(at)] }] }),
        recentlyConnected:count({ $and:[confirmed,{ $gte:['$lastSeenAt',new Date(+at-recentMilliseconds)] }] }),
      } },
      { $project:{ _id:0 } },
    ]).session(session);
    const texts = await LiveWritingText.find({ event: event._id })
      .select('draft.savedAt timely.savedAt submission.kind withdrawnAt invalidAt recovery.kind').session(session).lean();
    const lastDraftAt = texts.reduce((latest, row) => Math.max(latest, +(row.draft?.savedAt ?? 0)), 0);
    const submissions = texts.filter(row => row.submission && !row.withdrawnAt && event.status !== 'cancelled');
    return { ...timeline(event, at), enabled: liveEnabled(), mode: liveStartMode(event), rankingDisabled: event.rankingDisabled ?? false,
      exerciseRevealed:!!publicExercise(event), lastDraftAt: lastDraftAt ? new Date(lastDraftAt) : null,
      ...(event.organizationKind && event.announcedAt && ['approved','gathering'].includes(event.status) && {
        canAnnounceToLobby:true, lobbyAnnouncement:event.lobbyAnnouncement,
      }),
      actions: [...availableLiveActions(event, at), ...(!event.finalizedAt && liveStages.includes(event.status) ? ['cancel'] : [])],
      stats: {
        applications:0, assigned:0, awaitingReconfirmation:0, roomEntered:0, confirmed:0, attendance:0, enteredWriting:0,
        recentlyConnected:0, inWaitingRoom:0, ...participation,
        writingEligible: ['gathering','writing','writing_paused'].includes(event.status)
          ? participation?.attendance ?? 0 : 0,
        early: texts.filter(row => row.submission?.kind === 'early').length,
        drafts: texts.filter(row => row.draft?.savedAt).length,
        timelyDrafts: texts.filter(row => row.timely?.savedAt).length,
        eligible: submissions.length,
        invalid: texts.filter(row => row.invalidAt).length,
        late: texts.filter(row => row.submission?.kind === 'technical' || row.recovery?.some(entry => entry.kind === 'late_submission')).length,
        recovery: texts.filter(row => row.recovery?.length).length,
      },
    };
  }, { project: '-scoring -history', now });
}
