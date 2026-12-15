import mongoose from 'mongoose';
import { randomInt } from 'node:crypto';
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import { LiveWritingInvitation as Invitation, LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import User from '../models/User.js';
import {
  adminTransitions, booleanSettings, canEditEvent, canTransition, defaultTimeZone, eventBuckets,
  contestCapacity, contestLimits, contestTournamentEnabled, eventTypes, liveWritingContestEnabled, liveWritingResultExtrasEnabled, meetupPilotEnabled, numberSettings, recommendedAttendance, scoringV1,
} from '../config/liveWritingEvents.js';
import { contentHash, effectiveExerciseReveal, eventExercise, exerciseRevealConfig, randomWorkshopExercise } from './liveWritingCatalog.js';
import { completedMeetups, organizationInfo, parseOrganization } from './liveWritingOrganization.js';
import { classifyMeetupAnnouncement, lockMeetupBetaChange, readMeetupBetaProgress } from './liveWritingMeetupBeta.js';
import { constructiveReviewNotice, defaultWorkshopWelcome, meetupPilotDefaults, workshopOrganizations } from '../../shared/liveWritingOrganization.js';
import { requireSeparatePilotSlot } from './liveWritingSessions.js';
import { automaticEventSchedule, confirmationSchedule, parseEventSchedule, requireFutureSchedule, workshopListDeadlineReached } from './liveWritingSchedule.js';
import {
  announcement, attendanceStatus, committedSeats, eventFilter, eventSelect, fail, lockEvent, missing, mutateEvent, participationStats,
  prepareLiveWritingIndexes, readParticipationSnapshot, reconcileSeats, resetParticipants, scheduleVersion, validRequestId,
} from './liveWritingParticipation.js';
import { participationLabels } from '../../shared/liveWritingEvents.js';
import { exerciseCategories, exerciseLevels } from '../../shared/writingExercises.ts';
import { liveEnabled, nextLiveAction, refreshLiveEvent, workshopAdoptsLegacyFlow } from './liveWritingTimeline.js';
import { auditLiveWritingAccess } from './liveWritingAdminAccess.js';
import { requireArchiveScope } from './liveWritingStaffAccess.js';
import { LiveWritingModerator } from '../models/LiveWritingAdministration.js';
import { settleLiveSubmissions } from './liveWritingSubmission.js';
import { removePilotStartReminder, writeWorkshopPhaseNotice } from './liveWritingSessionNotices.js';
import { activeReviewStatuses, LiveWritingReview } from '../models/LiveWritingReview.js';
import { allocateEventNumber } from './liveWritingNumbers.js';
import { plainResultTheme, resultTheme, resultThemeAvailable, resultThemes } from '../../shared/liveWritingResultThemes.js';

const conflict = () => fail(409, 'Etkinlik değişti. Güncel bilgileri açıp yeniden deneyin.');
const scheduleKeys = ['timeZone', 'startsAt', 'registrationOpensAt', 'registrationClosesAt'];
const organizerFields = ['type','rankingEnabled','trophyEnabled','criterionAwardsEnabled','betaExtended'];
const scheduleOf = event => Object.fromEntries(scheduleKeys.map(key => [key, event[key]]));
const previousSchedule = event => ({ ...scheduleOf(event),
  confirmationOpensAt: event.confirmation?.opensAt, confirmationClosesAt: event.confirmation?.closesAt });

function text(value, label, max, required = true) {
  if (!required && value === undefined) return '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw fail(400, `${label} ${required ? 'boş bırakılamaz ve ' : ''}${max} karakteri geçemez.`);
  }
  return value.trim();
}

function parseConfig(body, previous) {
  if (typeof body?.type !== 'string' || !Object.hasOwn(eventTypes, body.type)) throw fail(400, 'Geçerli bir etkinlik türü seçin.');
  const scored = body.type === 'scored';
  const input = body.settings === undefined ? {} : body.settings;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'Etkinlik ayarları geçersiz.');
  if (['anonymousReview', 'adminApprovesResults'].some(key => input[key] !== undefined && typeof input[key] !== 'boolean')) {
    throw fail(400, 'Etkinlik ayarları geçersiz.');
  }
  const settings = {};
  const meetup = (body.organizationKind ?? previous?.organizationKind) === 'meetup';
  const contestPolicy = previous ? previous.contestPolicy === true : body.organizationKind === 'contest' && contestTournamentEnabled();
  const contestSettings = {};
  if (contestPolicy) {
    for (const [key,field] of Object.entries(contestLimits)) {
      const value = body.contestSettings?.[key] ?? previous?.contestSettings?.[key] ?? field.default;
      if (!Number.isInteger(value) || value < field.min || value > field.max) throw fail(400, 'Yarışma değerlendirme koşulları geçersiz.');
      contestSettings[key] = value;
    }
    if (contestSettings.ideal < contestSettings.minimum) throw fail(400, 'İdeal hedef asgari sayının altında olamaz.');
  }
  for (const [key, field] of Object.entries(numberSettings)) {
    if (field.scoredOnly && !scored) continue;
    const value = input[key] === undefined ? (meetup ? meetupPilotDefaults[key] ?? field.default : field.default) : input[key];
    const max = contestPolicy && key === 'totalCapacity' ? contestCapacity : field.max;
    if (!Number.isInteger(value) || value < field.min || value > max) {
      throw fail(400, `${field.label}, ${field.min} ile ${field.max} arasında bir tam sayı olmalı.`);
    }
    settings[key] = value;
  }
  for (const [key, label] of Object.entries(booleanSettings)) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw fail(400, `${label} ayarı geçersiz.`);
    settings[key] = input[key] ?? true;
  }
  if (!meetup && !contestPolicy && (settings.targetReviews >= settings.groupCapacity || (scored && settings.minRankingReviews > settings.targetReviews))) {
    throw fail(400, 'Hedef değerlendirme sayısı grup kapasitesinden küçük olmalı. Sıralama için gereken sayı hedefi aşamaz.');
  }
  const publicCategory = text(body.publicCategory, 'Genel kategori', 30, false);
  const publicLevel = text(body.publicLevel, 'Zorluk seviyesi', 30, false);
  if ((publicCategory && !Object.hasOwn(exerciseCategories, publicCategory)) ||
      (publicLevel && !Object.hasOwn(exerciseLevels, publicLevel))) throw fail(400, 'Genel kategori veya zorluk seviyesi geçersiz.');
  const organization = parseOrganization(body, previous);
  const automaticFlow = !!organization.organizationKind && (previous ? previous.automaticFlow === true : body.automaticFlow === true);
  if (contestPolicy) Object.assign(organization, { rankingEnabled:true, trophyEnabled:true, criterionAwardsEnabled:false });
  const schedule = automaticFlow ? automaticEventSchedule(body, defaultTimeZone, previous) : parseEventSchedule(body, defaultTimeZone);
  const oldReveal = previous?.exerciseReveal;
  const revealInput = body.exerciseReveal ?? (oldReveal && { ...oldReveal, ...(oldReveal.at && { at: oldReveal.at.toISOString() }) });
  return {
    ...organization, ...(automaticFlow && { automaticFlow }),
    ...(contestPolicy && { contestPolicy:true, contestSettings }),
    ...(organization.organizationKind === 'meetup' && { welcomeMessage: text(
      body.welcomeMessage ?? previous?.welcomeMessage ?? defaultWorkshopWelcome, 'Karşılama mesajı', 2500) }),
    ...(organization.organizationKind && { exerciseReveal: automaticFlow ? { mode: 'start' } : exerciseRevealConfig(revealInput, schedule.startsAt) }),
    name: text(body.name === undefined || body.name === '' ? workshopOrganizations[organization.organizationKind]?.name : body.name, 'Etkinlik adı', 120),
    shortDescription: text(body.shortDescription ?? (automaticFlow ? '' : undefined), 'Kısa açıklama', 300, !automaticFlow),
    description: text(body.description, 'Ayrıntılı açıklama', 5000, false),
    type: body.type,
    publicCategory, publicLevel,
    ...schedule,
    settings,
  };
}

function row(event) {
  const { _id, eventNumber, name, shortDescription, type, status, startsAt, timeZone, updatedAt } = event;
  return { _id, eventNumber, name, shortDescription, type, status, startsAt, timeZone, updatedAt, ...organizationInfo(event) };
}

function detail(event) {
  const { description, settings, exercise, scoring, createdBy, createdAt, history, resultsPublication, revision } = event;
  const editableSettings = Object.fromEntries(Object.entries(settings ?? {}).filter(([key]) =>
    Object.hasOwn(numberSettings, key) || Object.hasOwn(booleanSettings, key)));
  return {
    ...row(event), ...scheduleOf(event), description, settings: editableSettings, exercise, scoring, createdBy, createdAt,
    pilotReview: !!event.pilotReview, welcomeMessage: event.organizationKind === 'meetup' ? event.welcomeMessage ?? defaultWorkshopWelcome : undefined,
    contestPolicy:event.contestPolicy, contestSettings:event.contestSettings, contestWithoutTrophy:event.contestWithoutTrophy,
    technicalDraft: event.technicalDraft, technicalNotice: event.technicalNotice, technicalEnd: event.technicalEnd,
    resultsPublication, revision, history, publicCategory: event.publicCategory, publicLevel: event.publicLevel,
    reviewResultVersion: event.reviewResultVersion, reviewsFinalizedAt: event.reviewsFinalizedAt,
    ...(event.organizationKind && { constructiveNoticeVersion: constructiveReviewNotice.version,
      resultThemeId: resultTheme(event.resultThemeId)?.id ?? plainResultTheme }),
    reviewEnabled: liveEnabled(), resultExtrasEnabled: liveWritingResultExtrasEnabled(),
    exerciseReveal: event.exerciseReveal, exerciseRevealedAt: event.exerciseRevealedAt,
    leaderboardPublication: event.leaderboardPublication,
    confirmation: event.confirmation, followUpFrom: event.followUpFrom, invitationsPreparedAt: event.invitationsPreparedAt,
    scheduleVersion: scheduleVersion(event), announcedAt: event.announcedAt, approvedAt: event.approvedAt,
    registrationClosedAt: event.registrationClosedAt,
    automaticFlow: event.automaticFlow === true,
    canEdit: canEditEvent(event), canDelete: event.status === 'draft' && !event.hasActivity,
    actions: Object.entries(adminTransitions).filter(([action, target]) => (!event.automaticFlow || action !== 'approve') && !event.finalizedAt && (canTransition(event, target) ||
      (target === 'announced' && event.status === 'approved' && !event.announcedAt))).map(([action]) => action),
  };
}

async function load(id, includeDeleted = false) {
  const filter = eventFilter(id);
  if (includeDeleted) delete filter.deletedAt;
  const event = await LiveWritingEvent.findOne(filter).lean();
  if (!event) throw missing();
  return event;
}

function requireRevision(event, revision) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw fail(400, 'Geçerli bir kayıt sürümü gerekli.');
  if (event.revision !== revision) throw conflict();
}

async function update(event, change, entry, session, safeguards = {}) {
  const current = await LiveWritingEvent.findOneAndUpdate(
    { _id: event._id, deletedAt: null, revision: event.revision, status: event.status, ...safeguards },
    { ...change, $inc: { ...change.$inc, revision: 1 }, $push: { history: entry } },
    { session, new: true, runValidators: true },
  ).lean();
  if (!current) throw conflict();
  return current;
}

export async function listEvents(bucket, page, organization) {
  if (typeof bucket !== 'string' || !Object.hasOwn(eventBuckets, bucket)) throw fail(400, 'Geçerli bir etkinlik bölümü seçin.');
  if (typeof page !== 'string' || !/^\d{1,5}$/.test(page) || +page < 1) throw fail(400, 'Geçerli bir sayfa girin.');
  const limit = 25;
  if (organization !== undefined && !Object.hasOwn(workshopOrganizations, organization)) throw fail(400, 'Geçerli bir organizasyon türü seçin.');
  const endedLiveSession = { organizationKind: { $in:['meetup','contest'] }, writingStartedAt: { $type:'date' },
    status: { $in:eventBuckets.active.statuses }, ...workshopListDeadlineReached(new Date()) };
  const status = { status: { $in: eventBuckets[bucket].statuses } };
  const lifecycle = bucket === 'completed' ? { $or:[status, endedLiveSession] } :
    bucket === 'active' ? { ...status, $nor:[endedLiveSession] } : status;
  const filter = { deletedAt: null, ...lifecycle, ...(organization && { organizationKind: organization }) };
  const [items, total] = await Promise.all([
    LiveWritingEvent.find(filter).select('eventNumber name shortDescription type status startsAt timeZone updatedAt organizationKind seriesNumber sessionNumber parentEvent beta')
      .sort({ startsAt: 1, _id: 1 }).skip((+page - 1) * limit).limit(limit).lean(),
    LiveWritingEvent.countDocuments(filter),
  ]);
  return { items: items.map(row), page: +page, pages: Math.max(1, Math.ceil(total / limit)) };
}

export async function readEvent(id) {
  await refreshLiveEvent(id);
  return readParticipationSnapshot(id, async (event, session, at) => {
    const stats = await participationStats(event, session, at);
    const betaProgress = event.organizationKind === 'meetup' ? await readMeetupBetaProgress(session) : undefined;
    return { ...detail(event), stats, preview: announcement(event, stats, at, true),
      ...(betaProgress && {
        betaProgress, completedMeetups: await completedMeetups(session), completedBetaMeetups: betaProgress.completed,
      }),
      canManageParticipation: canEditEvent(event) && event.startsAt > at,
      preparedInvitations: event.followUpFrom ? await Invitation.countDocuments({ event: event._id }).session(session) : 0 };
  });
}

export const readStats = id => readParticipationSnapshot(id, participationStats, { project: eventSelect });

export async function setEventResultTheme(id, body, by) {
  const themeId = body?.themeId;
  if (!resultThemeAvailable(themeId)) throw fail(400, 'Bu sonuç teması kullanılamıyor.');
  return mutateEvent(id, async (event, session, at) => {
    if (!event.organizationKind) throw missing();
    requireRevision(event, body.revision);
    const previousResultThemeId = resultTheme(event.resultThemeId)?.id ?? plainResultTheme;
    if (previousResultThemeId === themeId) return { themeId };
    await update(event, { $set: { resultThemeId: themeId } },
      { action: 'result_theme', by, at, previousResultThemeId, resultThemeId: themeId }, session);
    return { themeId };
  }, { user: by });
}

export async function createEvent(body, by, now = new Date(), sourceId) {
  if (!validRequestId(body?.requestId)) {
    throw fail(400, 'Geçerli bir taslak istek kimliği gerekli.');
  }
  const config = parseConfig(body);
  const requestId = body.requestId.toLowerCase();
  const requestHash = contentHash({ ...config, exerciseId: body.exerciseId, customExercise: body.customExercise, confirmation: body.confirmation, sourceId });
  await prepareLiveWritingIndexes();
  const existing = () => LiveWritingEvent.findOne({ requestId }).select('+requestHash').lean();
  const replay = event => {
    if (String(event.createdBy) !== by || event.requestHash !== requestHash) throw fail(409, 'Taslak istek kimliği daha önce kullanıldı.');
    if (event.deletedAt) throw fail(410, 'Bu istekle oluşturulan taslak silinmiş.');
    return { item: detail(event), created: false };
  };
  const prior = await existing();
  if (prior) return replay(prior);

  requireFutureSchedule(config, now, config.automaticFlow ? { timeZone: config.timeZone, registrationOpensAt: config.registrationOpensAt } : undefined);
  const source = sourceId ? await load(sourceId) : null;
  if (source && (!source.announcedAt || +source.startsAt === +config.startsAt)) {
    throw fail(409, 'Yedekler için duyurulmuş bir etkinlikten farklı bir başlangıç zamanı seçin.');
  }
  const confirmation = config.automaticFlow ? undefined : confirmationSchedule(config, body.confirmation, now);
  const exercise = config.automaticFlow && !body.exerciseId && !body.customExercise
    ? randomWorkshopExercise(now) : eventExercise(body, now);
  const themes = config.automaticFlow ? resultThemes.filter(({ id }) => resultThemeAvailable(id)) : [];
  try {
    const event = await mongoose.connection.transaction(async session => (await LiveWritingEvent.create([{
      ...config, exercise, confirmation, ...(themes.length && { resultThemeId: themes[randomInt(themes.length)].id }),
      ...(config.type === 'scored' && { scoring: scoringV1 }),
      ...(config.organizationKind === 'meetup' && meetupPilotEnabled() && { pilotReview: true }),
      ...(source && { followUpFrom: source._id }),
      eventNumber: await allocateEventNumber(session),
      ...(config.organizationKind && { seriesNumber: await allocateEventNumber(session, config.organizationKind), sessionNumber: 1 }),
      createdBy: by, requestId, requestHash, history: [{ action: 'created', by, at: now, to: 'draft' }],
    }], { session }))[0], { writeConcern: { w: 'majority' } });
    return { item: detail(event.toObject()), created: true };
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.requestId) throw error;
    const prior = await existing();
    if (!prior) throw error;
    return replay(prior);
  }
}

export async function editEvent(id, body, by, now = new Date()) {
  return mutateEvent(id, async (event, session, at) => {
    requireRevision(event, body?.revision);
    if (!canEditEvent(event) || (event.startsAt <= at && (event.status !== 'gathering' || event.exercise))) {
      throw fail(409, 'Bu aşamada etkinlik ve egzersiz değiştirilemez.');
    }
    const config = parseConfig(body, event);
    if (event.contestPolicy && (event.announcedAt || event.parentEvent) && contentHash(config.contestSettings) !== contentHash(event.contestSettings)) {
      throw fail(409, 'Duyurulmuş yarışmanın değerlendirme koşulları kilitli.');
    }
    if (event.pilotReview) {
      if (event.parentEvent) await lockEvent(String(event.parentEvent), session);
      await requireSeparatePilotSlot({ ...event, ...config }, session);
    }
    requireFutureSchedule(config, at, config.automaticFlow ? { ...event, timeZone: config.timeZone, registrationOpensAt: config.registrationOpensAt } : event);
    const scheduleChanged = contentHash(scheduleOf(config)) !== contentHash(scheduleOf(event));
    if (scheduleChanged && event.status !== 'draft') throw fail(409, 'Yeni tarih için erteleme işlemini, son başvuru için katılım ayarlarını kullanın.');
    if (event.status !== 'draft' && config.settings.totalCapacity !== event.settings.totalCapacity) {
      throw fail(409, 'Kontenjanı katılım ayarlarından değiştirin.');
    }
    if (event.followUpFrom && scheduleChanged) {
      const source = await LiveWritingEvent.findById(event.followUpFrom).select('startsAt').session(session).lean();
      if (source && +source.startsAt === +config.startsAt) throw fail(409, 'Yedekler için farklı başlangıç zamanı seçin.');
    }
    const exercise = body.exerciseId || body.customExercise || !config.automaticFlow
      ? eventExercise({ ...body, organizationKind: event.organizationKind }, at, event.exercise)
      : body.randomizeExercise === true || !event.exercise
        ? randomWorkshopExercise(at, event.exercise ? [event.exercise.id] : [])
        : event.exercise;
    const exerciseChanged = exercise?.contentHash !== event.exercise?.contentHash;
    const revealChanged = contentHash(config.exerciseReveal ?? null) !== contentHash(event.exerciseReveal ?? null);
    const revealAt = effectiveExerciseReveal(event);
    if ((exerciseChanged || revealChanged) && (event.exerciseRevealedAt || (event.exercise && event.announcedAt && revealAt && at >= revealAt))) {
      throw fail(409, 'Açıklanmış egzersiz ve açıklama zamanı kilitli.');
    }
    const organizerChanged = organizerFields.some(key => config[key] !== event[key]);
    const renamed = config.name !== event.name;
    if (event.parentEvent && renamed) throw fail(409, 'Seri adını ana etkinlikten değiştirin.');
    if (event.organizationKind && (event.announcedAt || event.parentEvent) && organizerChanged) {
      throw fail(409, 'Duyurulmuş puanlama ve ödül koşulları kilitli.');
    }
    const children = { parentEvent:event._id, deletedAt:null };
    if (event.organizationKind && renamed &&
        await LiveWritingEvent.exists({ ...children, writingStartedAt: { $type:'date' } }).session(session)) {
      throw fail(409, 'Yazma başlamış bir oturumun seri adı değiştirilemez.');
    }
    const reason = text(body.reason, 'Değişiklik gerekçesi', 500, !event.automaticFlow && event.status !== 'draft');
    const scoring = event.scoring || scoringV1;
    const nextAt = nextLiveAction({ ...event, ...config });
    const current = await update(event, {
      $set: { ...config, exercise, ...(config.type === 'scored' && { scoring }),
        ...(nextAt && { nextLiveActionAt: nextAt }),
        ...(!event.automaticFlow && (scheduleChanged || !event.confirmation) && { confirmation: confirmationSchedule(config, body.confirmation, at) }) },
      ...(config.type === 'unscored' && { $unset: { scoring: 1 } }),
    }, {
      action: 'edited', by, at, reason,
      ...(exerciseChanged && { previousExercise: event.exercise }),
      ...(scheduleChanged && { previousSchedule: previousSchedule(event) }),
    }, session);
    if (event.organizationKind && !event.parentEvent && (organizerChanged || renamed)) {
      await LiveWritingEvent.updateMany(organizerChanged ? { ...children, status:'draft' } : children, {
        $set: { ...(renamed && { name:config.name }), ...(organizerChanged && {
          ...Object.fromEntries(organizerFields.map(key => [key, config[key]])), ...(config.type === 'scored' && { scoring }),
        }) },
        ...(organizerChanged && config.type === 'unscored' && { $unset: { scoring:1 } }), $inc: { revision:1 },
      }, { session });
    }
    return detail(current);
  }, { now });
}

export async function changeEventStatus(id, body, by, now) {
  if (['cancel', 'postpone'].includes(body?.action)) await refreshLiveEvent(id, now);
  return mutateEvent(id, async (event, session, at) => {
    requireRevision(event, body?.revision);
    if (event.finalizedAt) throw fail(409, 'Teslim havuzu kesinleşti.');
    if (typeof body.action !== 'string' || !Object.hasOwn(adminTransitions, body.action)) throw fail(400, 'Geçerli bir yönetici işlemi seçin.');
    const target = adminTransitions[body.action];
    if (target === 'announced' && event.organizationKind === 'contest' && (!liveWritingContestEnabled() || (event.contestPolicy && !contestTournamentEnabled()))) {
      throw fail(409, 'Kalem Ustaları yayımı yönetici açılış kararı bekliyor.');
    }
    if (event.parentEvent && ['approved','announced'].includes(target) && !event.announcedAt) {
      throw fail(409, 'Önce ana etkinliği duyurun.');
    }
    const publishApproved = target === 'announced' && event.status === 'approved' && !event.announcedAt;
    if (!publishApproved && !canTransition(event, target)) throw fail(409, 'Bu aşamada istenen durum değişikliğine izin verilmiyor.');
    const rescheduling = target === 'postponed';
    const automatic = event.automaticFlow || (!!event.organizationKind && workshopAdoptsLegacyFlow() && (rescheduling || target === 'announced'));
    const next = publishApproved || (automatic && ['announced', 'postponed'].includes(target)) ? 'approved' : target;
    const reason = text(body.reason, 'İşlem gerekçesi', 500, !automatic && !rescheduling);
    const fields = { status: next, ...(automatic && { automaticFlow:true }) };
    let committed;
    if (!rescheduling && (next === 'announced' || next === 'approved')) {
      if (event.startsAt <= at) throw fail(409, 'Etkinlik başlangıç zamanı geçmiş.');
      if (!automatic) fields.confirmation = event.confirmation ?? confirmationSchedule(event, undefined, at);
    }
    if (target === 'announced') {
      if (automatic && !event.automaticFlow) fields.registrationClosesAt = new Date(+event.startsAt - 60_000);
      if ((fields.registrationClosesAt ?? event.registrationClosesAt) <= at) throw fail(409, 'Duyuru için gelecekte bir son başvuru zamanı belirleyin.');
      fields.announcedAt = event.announcedAt ?? at;
      if (automatic) {
        if (!event.exercise) fields.exercise = randomWorkshopExercise(at);
        fields.approvedAt = at;
      }
      if (!event.parentEvent && event.organizationKind === 'meetup' && !event.announcedAt) {
        fields.beta = await classifyMeetupAnnouncement(session);
        if (meetupPilotEnabled()) fields.pilotReview = true;
        if (event.pilotReview || fields.pilotReview) fields.pilotAnnouncementDelivery = { at, done:false };
      }
      if (!event.parentEvent && event.organizationKind) {
        const scope = { parentEvent: event._id, deletedAt: null, announcedAt: null };
        const announced = { announcedAt: at, ...(fields.beta !== undefined && { beta: fields.beta }),
          ...(fields.pilotReview && { pilotReview: true }) };
        if (automatic) {
          const sessions = await LiveWritingEvent.find(scope).session(session).lean();
          for (const child of sessions) {
            const plan = { ...announced, automaticFlow:true, approvedAt: at, status: 'approved' };
            await LiveWritingEvent.updateOne({ _id: child._id }, { $set: { ...plan, nextLiveActionAt: nextLiveAction({ ...child, ...plan }) },
              $inc: { revision: 1 } }, { session });
          }
        } else await LiveWritingEvent.updateMany(scope, { $set: announced }, { session });
      }
      if (publishApproved && !event.approvedAt) {
        fields.approvedAt = event.history.findLast(entry => entry.action === 'approve')?.at ?? at;
      }
    }
    if (!automatic && event.invitationsPreparedAt && (target === 'announced' ||
      (target === 'approved' && event.status === 'postponed' && event.announcedAt))) {
      fields.priorityStartsAt = new Date(Math.max(+event.registrationOpensAt, +at));
      fields.priorityUntil = priorityDeadline(fields.priorityStartsAt, event.registrationClosesAt, fields.confirmation.priorityMinutes);
    }
    if (target === 'approved') {
      if (fields.confirmation.closesAt <= at) throw fail(409, 'Kesin katılım için gelecekte bir son onay zamanı belirleyin.');
      committed = await committedSeats(event, session);
      if (committed < (event.settings.recommendedMinimumParticipants ?? recommendedAttendance) && body.allowSmall !== true) {
        throw fail(409, 'Önerilen katılımcı sayısının altında. Küçük etkinlik onayı gerekiyor.');
      }
      fields.approvedAt = at;
    }
    if (rescheduling) {
      const schedule = automatic ? automaticEventSchedule(body, event.timeZone, event) : parseEventSchedule(body, event.timeZone);
      requireFutureSchedule(schedule, at, automatic ? { timeZone: schedule.timeZone, registrationOpensAt: schedule.registrationOpensAt } :
        { timeZone: event.timeZone, registrationOpensAt: event.registrationOpensAt });
      const publicReason = text(body.publicReason, 'Katılımcılara açıklama', 240, false);
      if (+schedule.startsAt === +event.startsAt || event.writingStartedAt) throw fail(409, 'Erteleme için farklı bir başlangıç zamanı seçin.');
      if (event.followUpFrom) {
        const source = await LiveWritingEvent.findById(event.followUpFrom).select('startsAt').session(session).lean();
        if (source && +source.startsAt === +schedule.startsAt) throw fail(409, 'Yedekler için farklı başlangıç zamanı seçin.');
      }
      Object.assign(fields, schedule, { postponedFromStartsAt: event.startsAt, scheduleVersion: scheduleVersion(event) + 1,
        publicScheduleChange: { previousTimeZone: event.timeZone, reason: publicReason }, lobbyAnnouncement:null,
        ...(!automatic && { confirmation: confirmationSchedule({ ...event, ...schedule }, body.confirmation, at) }),
        approvedAt: automatic ? at : null, gatheringOpenedAt: null, registrationClosedAt: null, priorityStartsAt: null, priorityUntil: null, reconcileAt: null });
      if (!automatic) await resetParticipants(event, session, at);
      else {
        await Participant.updateMany({ event: event._id, 'attendance.at': { $exists: true } },
          { $unset: { attendance: 1, roomEnteredAt: 1, lastSeenAt: 1 } }, { session });
        if (!event.automaticFlow) await Participant.updateMany({ event:event._id, status:{ $in:['reserved','offered'] } }, {
          $set:{ status:'confirmed', confirmedAt:at, statusChangedAt:at }, $unset:{ offerExpiresAt:1 },
        }, { session });
      }
      await removePilotStartReminder(event, session);
    }
    if (next === 'cancelled') {
      await removePilotStartReminder(event, session);
      await lockMeetupBetaChange(event, session);
      if (event.writingStartedAt && !event.finalizedAt) await settleLiveSubmissions(event, session, at);
      Object.assign(fields, { registrationClosedAt: at, reconcileAt: null });
      if (['reviewing', 'review_paused'].includes(event.status)) {
        Object.assign(fields, { reviewClosedAt: at, reviewPausedAt: null });
        await LiveWritingReview.updateMany({ event: event._id, status: { $in: [...activeReviewStatuses, 'reassign'] } },
          { $set: { status: 'cancelled' } }, { session });
      }
    }
    if ((event.pilotReview || fields.pilotReview) && ['announced','approved','postponed'].includes(target)) {
      if (event.parentEvent) await lockEvent(String(event.parentEvent), session);
      await requireSeparatePilotSlot({ ...event, ...fields }, session);
    }
    const nextAt = nextLiveAction({ ...event, ...fields });
    if (nextAt) fields.nextLiveActionAt = nextAt;
    const current = await update(event, { $set: fields, ...(!nextAt && { $unset: { nextLiveActionAt: 1 } }) }, { action: body.action, by, at, from: event.status, to: next, reason,
      committedSeats: committed, ...(rescheduling && { previousSchedule: previousSchedule(event) }) }, session);
    await reconcileSeats(current, session, at);
    if (rescheduling || next === 'cancelled') {
      await writeWorkshopPhaseNotice(current,rescheduling ? automatic ? 'rescheduled' : 'recheck' : 'cancelled',at,session);
    }
    return detail(current);
  }, { now });
}

export async function manageParticipation(id, body, by, now) {
  return mutateEvent(id, async (event, session, at) => {
    requireRevision(event, body?.revision);
    if (event.startsAt <= at || !canEditEvent(event)) throw fail(409, 'Katılım ayarları bu aşamada değiştirilemez.');
    const reason = text(body.reason, 'İşlem gerekçesi', 500, !event.automaticFlow);
    const fields = {};
    const action = body.action;
    if (action === 'close_registration') fields.registrationClosedAt = at;
    else if (action === 'registration_deadline') {
      const schedule = parseEventSchedule({ ...localSchedule(event), registrationClosesAt: body.registrationClosesAt }, event.timeZone);
      if (schedule.registrationClosesAt <= at) throw fail(400, 'Son başvuru zamanı gelecekte olmalı.');
      fields.registrationClosesAt = schedule.registrationClosesAt;
      if (event.priorityStartsAt && event.priorityUntil > at) {
        fields.priorityUntil = priorityDeadline(event.priorityStartsAt, fields.registrationClosesAt, event.confirmation.priorityMinutes);
      }
    } else if (action === 'confirmation') {
      if (event.automaticFlow) throw fail(409, 'Bu etkinliğin katılımı otomatik yönetiliyor.');
      fields.confirmation = confirmationSchedule(event, body.confirmation, at);
      if (event.priorityStartsAt && event.priorityUntil > at) {
        fields.priorityUntil = priorityDeadline(event.priorityStartsAt, event.registrationClosesAt, fields.confirmation.priorityMinutes);
      }
    } else if (action === 'capacity') {
      const { min } = numberSettings.totalCapacity;
      const max = event.contestPolicy ? contestCapacity : numberSettings.totalCapacity.max;
      if (!Number.isInteger(body.capacity) || body.capacity < min || body.capacity > max) throw fail(400, `Kontenjan ${min}–${max} arasında olmalı.`);
      await reconcileSeats(event, session, at);
      if (body.capacity < await committedSeats(event, session)) throw fail(409, 'Ayrılan koltuklardan daha düşük bir kontenjan seçilemez.');
      fields['settings.totalCapacity'] = body.capacity;
    } else if (action !== 'admit_waitlist') {
      throw fail(400, 'Geçerli bir katılım işlemi seçin.');
    }
    const current = await update(event, { $set: fields }, { action, by, at, reason,
      ...(action === 'capacity' && { previousCapacity: event.settings.totalCapacity, capacity: body.capacity }),
      ...(['confirmation', 'registration_deadline'].includes(action) && { previousSchedule: previousSchedule(event) }) }, session);
    const moved = await reconcileSeats(current, session, at);
    return { item: detail(current), moved };
  }, { now });
}

export async function prepareInvitations(id, body, by, now) {
  return mutateEvent(id, async (event, session, at) => {
    requireRevision(event, body?.revision);
    if (event.status !== 'draft' || !event.followUpFrom || event.startsAt <= at) throw fail(409, 'Davetler gelecekteki ilişkili bir taslakta hazırlanabilir.');
    const reason = text(body.reason, 'İşlem gerekçesi', 500);
    const source = await lockEvent(String(event.followUpFrom), session, undefined, eventSelect);
    if (+event.startsAt === +source.startsAt) throw fail(409, 'Yedekler için farklı bir başlangıç zamanı seçin.');
    await reconcileSeats(source, session, at);
    await Invitation.deleteMany({ event: event._id }, { session });
    let rank = 0;
    let lastOrder = 0;
    for (;;) {
      const rows = await Participant.find({ event: source._id, status: 'waitlisted', queueOrder: { $gt: lastOrder } })
        .select('user queueOrder').sort('queueOrder').limit(200).session(session).lean();
      if (!rows.length) break;
      await Invitation.insertMany(rows.map(row => ({ event: event._id, user: row.user, sourceRank: ++rank, preparedAt: at })), { session });
      lastOrder = rows.at(-1).queueOrder;
    }
    const current = await update(event, { $set: { invitationsPreparedAt: rank ? at : null } },
      { action: 'prepare_invitations', by, at, reason }, session);
    return { item: detail(current), prepared: rank };
  }, { now });
}

function priorityDeadline(start, registrationClosesAt, minutes) {
  return new Date(Math.min(+registrationClosesAt, +start + minutes * 60_000));
}

export async function listParticipants(id, { page = 1, status, search = '', admin }) {
  if (typeof search !== 'string' || search.length > 80 ||
      (status != null && (typeof status !== 'string' || (status !== '' && !Object.hasOwn(participationLabels, status))))) {
    throw fail(400, 'Geçerli bir arama veya katılım durumu girin.');
  }
  const limit = 25;
  return readParticipationSnapshot(id, async (event, session, now) => {
    const filter = { event: event._id, ...(status && { status }) };
    if (admin && (event.reviewPoolAt || event.reviewStartedAt)) await requireArchiveScope(event, admin, session);
    const query = search.trim();
    const stages = [{ $match: filter }, { $sort: { queueOrder: 1 } }];
    const byUser = { $lookup: { from: User.collection.name, localField: 'user', foreignField: '_id',
      pipeline: [{ $project: { _id: 0, kullaniciAdi: 1 } }], as: 'account' } };
    if (query) {
      const safe = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      stages.push(byUser, { $match: { $or: [{ 'account.kullaniciAdi': { $regex: safe, $options: 'i' } },
        { $expr: { $eq: [{ $toString: '$user' }, query.toLowerCase()] } }] } });
    }
    const [result] = await Participant.aggregate([...stages, { $facet: {
      total: [{ $count: 'count' }],
      items: [{ $skip: (page - 1) * limit }, { $limit: limit }, ...(!query ? [byUser] : []), { $project: {
        _id: 0, userId: { $toString: '$user' }, username: { $first: '$account.kullaniciAdi' },
        status: 1, firstRequestedAt: 1, firstQueueOrder: 1, requestedAt: 1, queueOrder: 1, statusChangedAt: 1,
        confirmedAt: 1, attendance: 1, offerExpiresAt: 1, withdrawnAt: 1, joinCount: 1,
      } }],
    } }]).session(session);
    const total = result.total[0]?.count ?? 0;
    const items = result.items.map(row => ({ ...row, attendanceStatus: attendanceStatus(event, row, now) }));
    if (admin) await auditLiveWritingAccess(event._id, admin, 'participants', page, items.map(item => item.userId), session);
    return { items, page, pages: Math.max(1, Math.ceil(total / limit)), total };
  }, { project: eventSelect });
}

function localSchedule(event) {
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: event.timeZone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' });
  return Object.fromEntries(scheduleKeys.slice(1).map(key => [key, clock.format(event[key]).replace(' ', 'T')]));
}

export async function deleteDraft(id, revision, by, now = new Date()) {
  const event = await load(id, true);
  if (event.deletedAt) {
    if (revision === event.revision - 1) return;
    throw missing();
  }
  requireRevision(event, revision);
  if (event.automaticFlow) throw fail(409, 'Etkinliği silmeden önce bilgisayarına bir ZIP yedeği indir.');
  if (event.status !== 'draft' || event.hasActivity) throw fail(409, 'Yalnızca gerçek kaydı bulunmayan taslaklar silinebilir.');
  await mutateEvent(id, async (current, session, at) => {
    requireRevision(current, revision);
    await lockMeetupBetaChange(current, session);
    await Invitation.deleteMany({ event: current._id }, { session });
    await LiveWritingModerator.deleteMany({ event: current._id }, { session });
    await update(current, {
      $set: { deletedAt: at },
      $unset: { name: 1, shortDescription: 1, description: 1, type: 1, timeZone: 1, startsAt: 1,
        registrationOpensAt: 1, registrationClosesAt: 1, exercise: 1, settings: 1, scoring: 1,
        confirmation: 1, publicCategory: 1, publicLevel: 1, followUpFrom: 1, invitationsPreparedAt: 1 },
    }, { action: 'deleted', by, at, from: 'draft' }, session, { hasActivity: false });
  }, { now });
}
