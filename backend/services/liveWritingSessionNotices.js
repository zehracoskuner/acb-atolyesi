import Notification from '../models/Notification.js';
import Event from '../models/LiveWritingEvent.js';
import User from '../models/User.js';
import Text from '../models/LiveWritingText.js';
import NotificationPreference from '../models/NotificationPreference.js';
import { humanAccounts } from '../config/accountTypes.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { contentHash } from './liveWritingCatalog.js';
import { fail, mutateEvent, validId, validRequestId } from './liveWritingParticipation.js';
import { workshopTitle, workshopAnnouncementPreference } from '../../shared/liveWritingOrganization.js';
import { requireLiveWritingRole } from './liveWritingStaffAccess.js';
import { currentOfficialPublication, readLeaderboardConsent } from './liveWritingVisibility.js';
import { contestTournamentEnabled } from '../config/liveWritingEvents.js';
import { workshopListDeadline, workshopLobbyPresenceSince } from './liveWritingSchedule.js';

const audiences = {
  applicants: null, assigned: null, confirmed: ['confirmed'], reconsider: ['reserved','offered'], waitlisted: ['waitlisted'],
};
const writingTime = event => new Intl.DateTimeFormat('tr-TR', { day:'numeric', month:'long', hour:'2-digit', minute:'2-digit',timeZone:event.timeZone }).format(event.startsAt);
const texts = {
  contest_results: event => `${workshopTitle(event)} · Resmî yarışma sonuçları açıklandı.`,
  pilot_announcement: event => `${workshopTitle(event)} · Yeni buluşma duyurusu Akış’ta.`,
  pilot_highlight: event => `${workshopTitle(event)} · Öne çıkan metin Akış’ta.`,
  live_finished: event => `${workshopTitle(event)} · Canlı değerlendirme süresi bitti. Kapanış seçeneklerini inceleyin.`,
  review_target: event => `${workshopTitle(event)} · Metinler değerlendirme hedefine ulaştı. Kapanış seçeneklerini inceleyin.`,
  review_time_up: event => `${workshopTitle(event)} · 24 saatlik değerlendirme penceresi kapandı. Sonuç kararını verin.`,
  without_results: event => `${workshopTitle(event)} · Buluşma sonuç açıklanmadan tamamlandı. ${event.closedWithoutResults.reason}`,
  technical_end: event => `${workshopTitle(event)} · Teknik aksaklık nedeniyle oturum sonlandırıldı. Kurtarma durumunu Atölye Çalışmalarım’dan kontrol edebilirsin.`,
  technical_message: event => `${workshopTitle(event)} · ${event.technicalNotice.message}`,
  lobby_announcement: event => `${workshopTitle(event)} · ${event.lobbyAnnouncement.message}`,
  start_soon: event => `${workshopTitle(event)} · Oturum 10 dakika içinde başlayacak.`,
  reminder: event => `${workshopTitle(event)} · Oturum saati ${writingTime(event)}.`,
  series_reminder: event => `${workshopTitle(event)} · Güncel oturum saatini Akış’taki duyurudan görebilirsin.`,
  recheck: event => `${workshopTitle(event)} · Yeni oturum saati ${writingTime(event)}. Katılımını yeniden onaylayabilirsin.`,
  rescheduled: event => `${workshopTitle(event)} · Yeni oturum saati ${writingTime(event)}. Başvurun geçerli.`,
  cancelled: event => `${workshopTitle(event)} iptal edildi.`,
  confirmed: event => `${workshopTitle(event)} · ${writingTime(event)} oturumuna katılımın onaylandı.`,
  offer: event => `${workshopTitle(event)} · Oturum için yer açıldı. Teklifi Akış’taki duyurudan açabilirsin.`,
  gather: event => `${workshopTitle(event)} · Toplanma odası açıldı.`,
  start: event => `${workshopTitle(event)} · Yazma oturumu başladı.`,
  reveal: event => `${workshopTitle(event)} · Egzersiz açıklandı. Duyurudan görebilirsin.`,
  review_open: event => `${workshopTitle(event)} · Anonim değerlendirme başladı.`,
  late: event => `${workshopTitle(event)} · Metnin için yeni bir geç geri bildirim var.`,
};

export async function notifyWorkshopAdmins(event, kind, at, session) {
  const users = await User.distinct('_id', { ...humanAccounts, role:'admin' }).session(session);
  await writeWorkshopNotice(event, users, kind, `${event._id}:${kind}`, at, session);
}

export async function processWorkshopAnnouncements(now) {
  const deliveries = [['pilotAnnouncementDelivery','pilot_announcement'], ['pilotHighlightDelivery','pilot_highlight']];
  if (contestTournamentEnabled()) deliveries.push(['contestResultDelivery','contest_results']);
  for (const [field, kind] of deliveries) {
    const pending = { ...(kind === 'contest_results' ? { contestPolicy:true } : { pilotReview:true }), deletedAt:null, [`${field}.done`]:false };
    const events = await Event.find(pending).sort(`${field}.at _id`).limit(10).select('_id').lean();
    for (const { _id } of events) await mutateEvent(String(_id), async (event, session) => {
      const job = event[field];
      let valid = event.status !== 'cancelled';
      if (kind === 'pilot_announcement') valid = valid && !['completed','results_published'].includes(event.status);
      if (kind === 'contest_results') valid = valid && currentOfficialPublication(event)?.version === job.version;
      if (kind === 'pilot_highlight') {
        const text = event.pilotHighlight && await Text.findOne({ _id:event.pilotHighlight.submission, event:_id, withdrawnAt:null }).select('user').session(session).lean();
        const member = text && await Participant.findOne({ event:_id, user:text.user }).session(session).lean();
        valid = valid && String(job.submission) === String(text?._id) && !!member && readLeaderboardConsent(member,event).allowed;
      }
      const users = valid ? await User.find({ ...humanAccounts, role:{ $ne:'banned' }, ...(job.cursor && { _id:{ $gt:job.cursor } }) })
        .sort('_id').limit(250).select('_id').session(session).lean() : [];
      const ids = users.map(user => user._id);
      const muted = ids.length ? new Set((await NotificationPreference.distinct('user', { user:{ $in:ids }, kind:'workshop',
        target:workshopAnnouncementPreference, enabled:false }).session(session)).map(String)) : new Set();
      await writeWorkshopNotice(event, ids.filter(user => !muted.has(String(user))), kind,
        `${_id}:${kind}${job.submission ? `:${job.submission}` : job.version ? `:${job.version}` : ''}`, now, session);
      await Event.updateOne({ _id }, { $set:{ [`${field}.done`]:users.length < 250,
        ...(users.length && { [`${field}.cursor`]:ids.at(-1) }) } }, { session, timestamps:false });
    }, { now, scope:pending }).catch(error => { if (error.status !== 404) throw error; });
  }
}

export async function processPilotStartNotices(now) {
  const tenMinutes = 10 * 60_000;
  const valid = { pilotReview: true, organizationKind: 'meetup', deletedAt: null,
    announcedAt: { $type: 'date' }, approvedAt: { $type: 'date' }, status: { $in: ['approved','gathering','writing'] } };
  const due = await Event.find({ ...valid, startsAt: { $gt: now, $lte: new Date(+now + tenMinutes) },
    $expr: { $ne: [{ $ifNull: ['$reminderScheduleVersion', 0] }, { $ifNull: ['$scheduleVersion', 1] }] } })
    .sort('startsAt').limit(100).select('_id').lean();
  await Promise.all(due.map(({ _id }) => mutateEvent(String(_id), async (event, session) => {
    const remaining = +event.startsAt - +now;
    const version = event.scheduleVersion ?? 1;
    if (remaining > tenMinutes || remaining <= 0 || event.reminderScheduleVersion === version) return;
    const users = await Participant.distinct('user', { event: _id, status: 'confirmed' }).session(session);
    await writeWorkshopNotice(event, users, 'start_soon', `${_id}:start_soon:${version}`, now, session);
    await Event.updateOne({ _id }, { $set: { reminderScheduleVersion: version } }, { session, timestamps: false });
  }, { now, scope: valid }).catch(error => { if (error.status !== 404) throw error; })));
}

export async function removePilotStartReminder(event, session, recipient) {
  if (!event.pilotReview || event.writingStartedAt) return;
  await Notification.deleteMany({ liveWritingEvent: event._id, liveWritingNoticeKey: `${event._id}:start_soon:${event.scheduleVersion ?? 1}`,
    ...(recipient && { recipient }) }, { session });
}

export async function writeWorkshopNotice(event, users, type, noticeKey, at, session) {
  if (!event.organizationKind || !users.length) return 0;
  const text = texts[type](event);
  const writes = users.map(recipient => ({ updateOne:{
    filter:{ recipient,liveWritingNoticeKey:noticeKey },
    update:{ $setOnInsert:{ liveWritingEvent:event._id,liveWritingNoticeKind:type,type:'live_writing_session',
      ...(type !== 'technical_message' && { text }), createdAt:at,updatedAt:at },
      ...(type === 'technical_message' && { $set:{ text } }) },
    upsert:true,timestamps:false,
  } }));
  const result = await Notification.bulkWrite(writes,{session});
  return result.upsertedCount;
}

export async function writeWorkshopPhaseNotice(event,type,at,session) {
  if (!event.organizationKind || !event.announcedAt) return;
  const users = await Participant.distinct('user',{event:event._id,status:{ $in: ['review_open','gather','start','reveal'].includes(type) ?
    ['confirmed'] : ['confirmed','reserved','offered','waitlisted'] }, ...(type === 'review_open' && {'attendance.at':{$type:'date'}})}).session(session);
  await writeWorkshopNotice(event,users,type,`${event._id}:${type}:${event.scheduleVersion ?? 1}`,at,session);
}

export function announceToWorkshopLobby(id, by, body) {
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!validRequestId(body?.requestId) || !message || message.length > 600) throw fail(400, 'En fazla 600 karakterlik bir oda duyurusu yaz.');
  const requestId = body.requestId.toLowerCase();
  return mutateEvent(id, async (event, session, at) => {
    await requireLiveWritingRole(by, 'admin', session);
    const hash = contentHash(message);
    const previous = event.history.find(row => row.action === 'lobby_announcement' && row.requestId === requestId);
    if (previous) {
      if (previous.requestHash !== hash) throw fail(409, 'Bu duyuru isteği daha önce kullanıldı.');
      return { count:previous.count };
    }
    if (!event.organizationKind || !event.announcedAt || !event.approvedAt || !['approved','gathering'].includes(event.status) || at >= workshopListDeadline(event)) {
      throw fail(409, 'Duyuru bekleme odası aşamasında gönderilebilir.');
    }
    const lobbyAnnouncement = { message, at };
    const users = await Participant.distinct('user', { event:event._id, status:'confirmed', roomEnteredAt:{ $type:'date' },
      enteredWritingAt:null, lastSeenAt:{ $gte:workshopLobbyPresenceSince(at) } }).session(session);
    const count = await writeWorkshopNotice({ ...event, lobbyAnnouncement }, users, 'lobby_announcement', `${id}:lobby:${requestId}`, at, session);
    await Event.updateOne({ _id:event._id }, { $set:{ lobbyAnnouncement }, $inc:{ revision:1 },
      $push:{ history:{ action:'lobby_announcement', by, at, requestId, requestHash:hash, count } } }, { session });
    return { count };
  }, { user:by, project:'' });
}

export function sendWorkshopSessionNotice(id,by,body) {
  if (!validRequestId(body?.requestId) || !Object.hasOwn(audiences,body.audience) ||
      (body.audience !== 'applicants' && !validId(body.sessionId))) throw fail(400,'Alıcı grubunu ve oturumu seçin.');
  return mutateEvent(id,async (event,session,at)=>{
    await requireLiveWritingRole(by, 'admin', session);
    if (!event.organizationKind || event.parentEvent || !event.announcedAt) throw fail(409,'Duyurulmuş ana etkinlik gerekiyor.');
    const hash = contentHash([body.audience,body.sessionId]);
    const previous = event.history.find(row => row.action === 'session_notice' && row.requestId === body.requestId);
    if (previous) {
      if (previous.requestHash !== hash) throw fail(409,'Bildirim istek kimliği daha önce kullanıldı.');
      return { count:previous.count };
    }
    let scope = event;
    if (body.audience !== 'applicants' && body.sessionId !== id) {
      scope = await Event.findOne({_id:body.sessionId,parentEvent:event._id,deletedAt:null,announcedAt:{$type:'date'}}).session(session).lean();
      if (!scope) throw fail(404,'Oturum bulunamadı.');
    }
    const all = body.audience === 'applicants';
    const users = await Participant.distinct('user',{
      ...(all ? {seriesEvent:event._id} : {event:scope._id}),
      status:audiences[body.audience] ? {$in:audiences[body.audience]} : {$ne:'withdrawn'},
    }).session(session);
    const count = await writeWorkshopNotice(scope,users,all ? 'series_reminder' : 'reminder',`${event._id}:admin:${body.requestId}`,at,session);
    await Event.updateOne({_id:event._id},{$push:{history:{action:'session_notice',by,at,requestId:body.requestId,requestHash:hash,count,
      reason:body.audience } }},{session});
    return { count };
  });
}
