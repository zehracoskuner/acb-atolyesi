import mongoose from 'mongoose';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import LiveWritingText from '../models/LiveWritingText.js';
import User from '../models/User.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingModerator as Moderator, LiveWritingModerationCase as Case } from '../models/LiveWritingAdministration.js';
import { LiveWritingReview as Review } from '../models/LiveWritingReview.js';
import { fail, missing, mutateEvent, publicEvents, readParticipationSnapshot, validId, validRequestId } from './liveWritingParticipation.js';
import { requireIndependentReview, requireLiveWritingRole, staffParticipation } from './liveWritingStaffAccess.js';
import { advanceLiveWritingReviews, applyReviewModeration, reviewAdminActions } from './liveWritingReviewResults.js';
import { applyChange, availableLiveActions, manualLiveChange, refreshLiveEvent } from './liveWritingTimeline.js';
import { reviewPatterns } from './liveWritingReviewAdmin.js';
import { lateFeedbackText, regularFeedback } from './liveWritingReviews.js';

const permissions = ['pause','resume','extend'];
const history = (action, by, at, reason) => ({ action, by, at, reason });
const textOnlyReport = row => !!row.reports?.length && row.reports.every(report => report.kind === 'text');
const caseKind = row => textOnlyReport(row) ? 'text' : 'review';
const reasonInput = input => {
  if (typeof input !== 'string' || !input.trim() || input.length > 500) throw fail(400, 'En fazla 500 karakterlik bir gerekçe gerekiyor.');
  return input.trim();
};

async function requireAssignment(event, user, session) {
  await requireLiveWritingRole(user, 'moderator', session);
  const assignment = await Moderator.findOne({ event: event._id, user }).session(session).lean();
  if (!assignment) throw missing();
  return assignment;
}

export async function assignedLiveWritingEvents(user, page) {
  await requireLiveWritingRole(user, 'moderator');
  const limit = 15;
  const assignments = await Moderator.find({ user }).select('event').sort('event').skip((page - 1) * limit).limit(limit + 1).lean();
  const items = await LiveWritingEvent.find({ _id: { $in: assignments.slice(0, limit).map(row => row.event) },
    deletedAt: null, ...publicEvents }).select('name eventNumber status').sort('startsAt').lean();
  return { items, nextPage: assignments.length > limit ? page + 1 : null };
}

export function readEventModerators(id, admin, page, search) {
  if (search !== undefined && (typeof search !== 'string' || search.length > 64)) throw fail(400, 'Geçersiz kullanıcı adı.');
  return readParticipationSnapshot(id, async (event, session) => {
    await requireLiveWritingRole(admin, 'admin', session);
    const limit = 15;
    const assigned = await Moderator.find({ event: event._id }).sort('_id').skip((page - 1) * limit).limit(limit + 1).session(session).lean();
    const users = await User.find({ _id: { $in: assigned.slice(0, limit).map(row => row.user) } }).select('kullaniciAdi role').session(session).lean();
    const identities = new Map(users.map(row => [String(row._id), row]));
    const candidates = search?.trim() ? await User.find({ role: 'moderator',
      kullaniciAdi: { $regex: `^${search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, $options: 'i' } })
      .select('kullaniciAdi').sort('kullaniciAdi').limit(15).session(session).lean() : [];
    return { items: assigned.slice(0, limit).map(row => ({ user: String(row.user), username: identities.get(String(row.user))?.kullaniciAdi,
      active: identities.get(String(row.user))?.role === 'moderator', ...Object.fromEntries(permissions.map(key => [key, !!row[key]])) })),
      candidates: candidates.map(row => ({ user: String(row._id), username: row.kullaniciAdi })), nextPage: assigned.length > limit ? page + 1 : null };
  });
}

export function changeEventModerator(id, admin, user, body) {
  if (!validId(user) || !['assign','revoke'].includes(body?.action) ||
      permissions.some(key => body[key] !== undefined && typeof body[key] !== 'boolean')) throw fail(400, 'Geçersiz moderatör işlemi.');
  const reason = reasonInput(body.reason);
  return mutateEvent(id, async (event, session, at) => {
    await requireLiveWritingRole(admin, 'admin', session);
    const filter = { event: event._id, user };
    const changes = Object.fromEntries(permissions.map(key => [key, body[key] === true]));
    const old = await Moderator.findOne(filter).session(session).lean();
    if (body.action === 'assign') {
      await requireLiveWritingRole(user, 'moderator', session);
      if (old && permissions.every(key => !!old[key] === changes[key])) return { changed: false };
      await Moderator.updateOne(filter, { $set: changes }, { session, upsert: true });
    } else {
      if (!old) return { changed: false };
      await Moderator.deleteOne(filter, { session });
      await Case.updateMany({ event: event._id, assignedTo: user, status: 'reviewing' },
        { $set: { status: 'open' }, $unset: { assignedTo: 1 }, $push: { history: history('release', admin, at, reason) } }, { session });
    }
    await LiveWritingEvent.updateOne({ _id: event._id }, { $push: { history: {
      ...history(body.action === 'revoke' ? 'moderator_revoke' : old ? 'moderator_permissions' : 'moderator_assign', admin, at, reason),
      subject: user, permissions: body.action === 'assign' ? changes : undefined,
    } } }, { session });
    return { changed: true };
  });
}

const caseShape = (row, item, text, details, actor) => {
  const data = { assignment: row.assignment, code: text?.anonymousCode, group: row.group, kind: item?.kind,
    textOnly: textOnlyReport(row),
    claimedByMe: item?.assignedTo && String(item.assignedTo) === String(actor),
    status: item?.status ?? 'open', invalid: !!row.invalidatedAt, reports: (row.reports ?? []).map(({ kind, reason, at }) => ({ kind, reason, at })),
    hidden: !!row.hiddenAt, lateHidden: !!row.lateHiddenAt, recordedAt: row.recordedAt };
  if (details) Object.assign(data, { ...(row.reports?.some(report => report.kind === 'text') && { text:text?.submission?.text }),
    feedback: row.recordedAt ? regularFeedback(row) : null, lateFeedback: lateFeedbackText(row),
    feedbackParts: row.recordedAt ? row.feedbackParts : undefined, lateFeedbackParts: row.lateFeedback?.parts,
    scores: row.recordedAt ? row.scores : [], history: item?.history?.map(({ action, at, reason, version }) => ({ action, at, reason, version })) ?? [] });
  return data;
};

export function readLiveWritingModeration(id, user, { admin = false, page, assignment, view = 'cases' }) {
  if (!['cases','assignments','participants','suspicious'].includes(view)) throw fail(400, 'Geçersiz moderasyon görünümü.');
  if (assignment && !validRequestId(assignment)) throw missing();
  return readParticipationSnapshot(id, async (event, session, at) => {
    const assigned = admin ? (await requireLiveWritingRole(user, 'admin', session), null) : await requireAssignment(event, user, session);
    const base = { event: event._id }, limit = 15, offset = (page - 1) * limit;
    const { group, participant } = await staffParticipation(event, user, session);
    const groupScope = group == null ? {} : { group: { $ne: group } };
    const out = { name: event.name, status: event.status, revision: event.revision,
      stats: await Participant.aggregate([{ $match: base }, { $group: { _id: '$status', count: { $sum: 1 } } }]).session(session),
      assigned: await Review.countDocuments(base).session(session),
      incomplete: await Review.countDocuments({ ...base, status: { $in: ['pending','reading','draft','expired'] } }).session(session),
      actions: assigned && !participant ? permissions.filter(action => assigned[action] &&
        (availableLiveActions(event, at).includes(action) || reviewAdminActions(event, at).includes(action))) : [] };
    if (view === 'participants') {
      const items = await LiveWritingText.find({ ...base, 'submission.submittedAt': { $type: 'date' },
        ...(group != null && { reviewGroup: { $ne: group } }) }).select('anonymousCode reviewGroup submission.kind withdrawnAt invalidAt')
        .sort('_id').skip(offset).limit(limit + 1).session(session).lean();
      out.nextPage = items.length > limit ? page + 1 : null;
      out.items = items.slice(0, limit).map(row => ({ code: row.anonymousCode, group: row.reviewGroup, status: row.withdrawnAt || row.invalidAt ? 'invalid' : row.submission.kind }));
      return out;
    }
    const fields = 'assignment submission group reviewer recordedAt reports hiddenAt lateHiddenAt invalidatedAt status';
    const scoped = { ...base, ...groupScope, reviewer: { $ne: user } };
    if (assignment) {
      const row = await Review.findOne({ ...scoped, assignment }).select(`${fields} scores feedback feedbackParts lateFeedback.text lateFeedback.parts`).session(session).lean();
      if (!row) throw missing();
      await requireIndependentReview(event, row, user, session);
      const item = await Case.findOne({ ...base, review: row._id, kind:caseKind(row) }).session(session).lean();
      if (!item && !row.reports?.length) throw missing();
      const text = await LiveWritingText.findOne({ _id: row.submission, ...base })
        .select(row.reports?.some(report => report.kind === 'text') ? 'anonymousCode submission.text' : 'anonymousCode').session(session).lean();
      return { ...out, item: caseShape(row, item, text, true, user) };
    }
    const match = { ...base, ...groupScope, reviewer: { $ne: new mongoose.Types.ObjectId(user) } };
    let flags = new Map();
    if (view === 'suspicious') {
      const texts = await LiveWritingText.find({ ...base, 'submission.text': { $type: 'string' }, user: { $ne: user },
        ...(group != null && { reviewGroup: { $ne: group } }) }).select('user').session(session).lean();
      const reviewed = await Review.find({ ...scoped, submission: { $in: texts.map(row => row._id) }, recordedAt: { $type: 'date' } })
        .select('submission reviewer recordedAt scores feedback feedbackParts').sort('_id').limit(12001).session(session).lean();
      if (reviewed.length > 12000) throw fail(413, 'Örüntü incelemesi etkinlik kayıt sınırını aşıyor.');
      flags = Map.groupBy(reviewPatterns(reviewed, texts, event.scoring), row => row.actor);
      match.reviewer = { $in: [...flags.keys()].map(id => new mongoose.Types.ObjectId(id)) };
      match.recordedAt = { $type: 'date' };
    }
    const rows = await Review.aggregate([{ $match: match },
      { $sort: { _id: 1 } }, { $project: Object.fromEntries(fields.split(' ').map(field => [field, 1])) },
      ...(view === 'cases' ? [{ $lookup: { from: Case.collection.name, localField: '_id', foreignField: 'review',
        pipeline: [{ $match: base }, { $project: { status: 1, kind: 1, assignedTo: 1 } }], as: 'case' } },
      { $match: { $or: [{ 'case.0': { $exists: true } }, { 'reports.0': { $exists: true } }] } }] : []),
      { $skip: offset }, { $limit: limit + 1 }]).session(session);
    const texts = await LiveWritingText.find({ ...base, _id: { $in: rows.map(row => row.submission) }, user: { $ne: user },
      ...(group != null && { reviewGroup: { $ne: group } }) }).select('anonymousCode').session(session).lean();
    const byText = new Map(texts.map(row => [String(row._id), row]));
    out.items = rows.slice(0, limit).filter(row => byText.has(String(row.submission))).map(row => ({
      ...caseShape(row, row.case?.find(item => item.kind === caseKind(row)), byText.get(String(row.submission)), false, user), reviewStatus: row.status,
      ...(view === 'suspicious' && { signals: (flags.get(String(row.reviewer)) ?? []).map(({ kind, count }) => ({ kind, count })) }),
    }));
    return { ...out, nextPage: rows.length > limit ? page + 1 : null };
  }, { scope: publicEvents });
}

export function updateLiveWritingCase(id, user, assignment, body, admin = false) {
  const action = body?.action;
  const modActions = ['open','claim','note','hide','hide_late','propose'];
  const restore = ['restore','restore_late'].includes(action);
  if (!validRequestId(assignment) || !(admin ? [...modActions,'accept','reject','restore','restore_late'] : modActions).includes(action)) {
    throw fail(400, 'Geçersiz vaka işlemi.');
  }
  const reason = reasonInput(body.reason);
  return mutateEvent(id, async (event, session, at) => {
    if (admin) await requireLiveWritingRole(user, 'admin', session);
    else await requireAssignment(event, user, session);
    const row = await Review.findOne({ event: event._id, assignment }).select('reviewer group submission feedback feedbackParts lateFeedback.text lateFeedback.parts recordedAt invalidatedAt hiddenAt lateHiddenAt reports').session(session).lean();
    if (!row) throw missing();
    await requireIndependentReview(event, row, user, session);
    const filter = { event: event._id, review: row._id, kind:caseKind(row) };
    const item = await Case.findOne(filter).session(session).lean();
    if (!restore && item && ['accepted','rejected'].includes(item.status)) throw fail(409, 'Bu vaka kapatılmış.');
    if (action === 'open' && item) return { status: item.status };
    if (!item && !row.reports?.length && action !== 'open') throw missing();
    const textOnly = textOnlyReport(row);
    if (textOnly && !['open','claim','note','reject'].includes(action)) throw fail(409, 'Bu vaka anonim metin bildirimiyle ilgilidir.');
    const oldStatus = item?.status ?? 'open';
    let status = oldStatus, version, set = {};
    if (action === 'claim') {
      const holder = item?.assignedTo && await User.findById(item.assignedTo).select('role').session(session).lean();
      const active = holder?.role === 'admin' || (holder?.role === 'moderator' &&
        await Moderator.exists({ event: event._id, user: item.assignedTo }).session(session));
      if (oldStatus !== 'open' && !(oldStatus === 'reviewing' && (!active || String(item.assignedTo) === String(user)))) throw fail(409, 'Vaka başka bir incelemede.');
      status = 'reviewing'; set = { assignedTo: user };
    }
    if (['note','hide','hide_late','propose'].includes(action) &&
        (oldStatus !== 'reviewing' || (!admin && String(item.assignedTo) !== String(user)))) throw fail(409, 'Vakayı önce incelemeye alın.');
    if (action === 'hide' || action === 'hide_late') {
      if (action === 'hide' ? !row.recordedAt || !regularFeedback(row) : !lateFeedbackText(row)) throw missing();
      await applyReviewModeration(event, row, user, action, reason, session, at);
    }
    if (restore) {
      const field = action === 'restore' ? 'hiddenAt' : 'lateHiddenAt';
      if (!item || !row[field]) throw fail(409, 'Bu vakada kaldırılabilecek bir gizleme yok.');
      await Review.updateOne({ _id: row._id }, { $unset: { [field]: 1 }, $push: { moderation: history(action, user, at, reason) } }, { session });
    }
    if (action === 'propose') {
      if (!row.recordedAt || row.invalidatedAt) throw fail(409, 'Bu değerlendirme iptal önerisine uygun değil.');
      status = 'proposed';
    }
    if (textOnly && action === 'reject' && oldStatus === 'reviewing') {
      await Review.updateOne({ _id:row._id }, { $set:{ textReportDismissedAt:at } }, { session });
      status = 'rejected';
    } else if (action === 'accept' || action === 'reject') {
      const proposer = item?.history?.findLast(entry => entry.action === 'propose')?.by;
      if (oldStatus !== 'proposed' || [item.assignedTo, proposer].some(actor => String(actor) === String(user))) {
        throw fail(409, 'Kararı başka bir yetkili yönetici vermeli.');
      }
      if (action === 'accept') ({ version } = await applyReviewModeration(event, row, user, 'invalidate', reason, session, at));
      status = action === 'accept' ? 'accepted' : 'rejected';
    }
    await Case.updateOne(filter, { $set: { ...set, status }, $push: { history: { ...history(action, user, at, reason), version } } }, { session, upsert: true });
    return { status, version };
  }, { scope: publicEvents });
}

export async function moderateLiveWritingEvent(id, user, body) {
  const action = body?.action;
  if (action !== 'technical' && !permissions.includes(action)) throw fail(400, 'Geçersiz etkinlik işlemi.');
  const reason = reasonInput(body.reason);
  const authorize = async (event, session) => {
    const assignment = await requireAssignment(event, user, session);
    if (action === 'technical') return;
    if (!assignment[action] || (await staffParticipation(event, user, session)).participant) {
      throw fail(403, 'Bu işlem için etkinliğe katılmamış yetkili gerekiyor.');
    }
  };
  // Validate event scope before triggering the same deadline settlement as the admin flow.
  await readParticipationSnapshot(id, authorize, { scope: publicEvents, project: 'status' });
  const latest = action === 'technical' ? null : await refreshLiveEvent(id);
  if (latest && ['reviewing','review_paused'].includes(latest.status)) return advanceLiveWritingReviews(id, user, body, undefined, authorize);
  return mutateEvent(id, async (event, session, at) => {
    await authorize(event, session);
    if (action === 'technical') {
      await LiveWritingEvent.updateOne({ _id: event._id }, { $push: { history: history('moderator_technical', user, at, reason) },
        ...(event.pilotReview && ['writing','writing_paused','submission','reviewing','review_paused'].includes(event.status) && {
          $set: { reviewHoldAt: at }, $inc: { revision: 1 },
        }) }, { session });
      return { status: event.status, revision: event.revision };
    }
    if (event.revision !== body.revision) throw fail(409, 'Etkinlik sürümü değişti.');
    const updated = await applyChange(event, manualLiveChange(event, body, user, at), session);
    if (!updated) throw fail(409, 'Etkinlik sürümü değişti.');
    return { status: updated.status, revision: updated.revision };
  }, { scope: publicEvents });
}
