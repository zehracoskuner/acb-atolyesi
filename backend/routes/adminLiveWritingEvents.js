import { Router } from 'express';
import {
  changeEventStatus, createEvent, deleteDraft, editEvent, listEvents, listParticipants, manageParticipation, prepareInvitations, readEvent, readStats,
  setEventResultTheme,
} from '../services/liveWritingEvents.js';
import {
  booleanSettings, contestCapacity, contestLimits, contestTournamentEnabled, defaultTimeZone, eventBuckets, eventStatusLabels, eventTypes, initialTotalCapacity,
  liveWritingAdministrationEnabled, liveWritingEventsEnabled, numberSettings, recommendedAttendance, requireLiveWritingAdministration, requireLiveWritingEventsEnabled, requireLiveWritingResultExtras, scoringV1,
} from '../config/liveWritingEvents.js';
import { readCatalog } from '../services/liveWritingCatalog.js';
import { liveWritingHandler as handle, pageNumber } from './liveWritingEvents.js';
import requireRole from '../middlewares/requireRole.js';
import { adminLiveRoom } from '../services/liveWritingRoom.js';
import { applyManualLiveChange } from '../services/liveWritingTimeline.js';
import { readAdminPrivacyRecords } from '../services/liveWritingAdminAccess.js';
import { advanceLiveWritingReviews, approveLiveWritingAwards, moderateLiveWritingReview } from '../services/liveWritingReviewResults.js';
import { readAdminLiveWritingEvaluation } from '../services/liveWritingReviewAdmin.js';
import { readAdminAchievements } from '../services/liveWritingAchievements.js';
import { previewLeaderboard, publishLeaderboard } from '../services/liveWritingLeaderboard.js';
import { previewDiscoveryContribution } from '../services/liveWritingDiscovery.js';
import { archiveFilters, readArchivePage } from '../services/liveWritingArchiveRows.js';
import { downloadLiveWritingArchive } from '../services/liveWritingArchiveZip.js';
import { deleteBackedUpWorkshop, downloadDeletionBackup } from '../services/liveWritingDeletion.js';
import { changeEventModerator, readEventModerators, readLiveWritingModeration, updateLiveWritingCase } from '../services/liveWritingEventModeration.js';
import { createWorkshopSession, readWorkshopSessions, transferWorkshopSession } from '../services/liveWritingSessions.js';
import { manageWorkshopIncident } from '../services/liveWritingWorks.js';
import { announceToWorkshopLobby, sendWorkshopSessionNotice } from '../services/liveWritingSessionNotices.js';
import { extendMeetupBetaTarget, readMeetupBetaPolicy } from '../services/liveWritingMeetupBeta.js';
import { resultThemeInventory } from '../../shared/liveWritingResultThemes.js';
import { requireManagedWorkshopStorage } from '../services/liveWritingParticipation.js';

const router = Router();
router.use(requireRole('admin'));
router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
router.get('/catalog', handle(async (_req, res) => {
  res.json({ ...readCatalog(), adminAccessEnabled:liveWritingAdministrationEnabled(), memberAccessEnabled:liveWritingEventsEnabled(), defaultTimeZone, eventBuckets, eventStatusLabels, eventTypes, numberSettings, booleanSettings,
    recommendedAttendance, initialTotalCapacity, scoring: scoringV1,
    ...(contestTournamentEnabled() && { tournament:{ capacity:contestCapacity, limits:contestLimits } }) });
}));
router.use(requireLiveWritingAdministration, requireManagedWorkshopStorage);
router.get('/', handle(async (req, res) => {
  res.json(await listEvents(req.query.bucket ?? 'drafts', String(pageNumber(req.query.page)), req.query.organization));
}));
router.get('/meetup-beta', handle(async (_req, res) => res.json(await readMeetupBetaPolicy())));
router.get('/result-themes', requireLiveWritingEventsEnabled, handle(async (_req, res) => res.json({ themes: resultThemeInventory() })));
router.patch('/meetup-beta', handle(async (req, res) => res.json(await extendMeetupBetaTarget(req.user.id, req.body))));
router.post('/', handle(async (req, res) => {
  const result = await createEvent(req.body, req.user.id);
  res.status(result.created ? 201 : 200).json(result);
}));
router.post('/discovery-preview', requireLiveWritingResultExtras, handle(async (req, res) => res.json(await previewDiscoveryContribution(req.body))));
router.get('/:id/sessions', requireLiveWritingEventsEnabled, handle(async (req,res) =>
  res.json(await readWorkshopSessions(req.params.id,req.user.id,pageNumber(req.query.page)))));
router.post('/:id/sessions', requireLiveWritingEventsEnabled, handle(async (req,res) => {
  const result = await createWorkshopSession(req.params.id,req.user.id,req.body);
  res.status(result.created ? 201 : 200).json(result);
}));
router.post('/:id/sessions/transfer', requireLiveWritingEventsEnabled, handle(async (req,res) =>
  res.json(await transferWorkshopSession(req.params.id,req.user.id,req.body))));
router.post('/:id/session-notices', requireLiveWritingEventsEnabled, handle(async (req,res) =>
  res.json(await sendWorkshopSessionNotice(req.params.id,req.user.id,req.body))));
router.post('/:id/lobby-announcement', requireLiveWritingEventsEnabled, handle(async (req, res) =>
  res.json(await announceToWorkshopLobby(req.params.id, req.user.id, req.body))));
router.get('/:id/archive/download', requireLiveWritingEventsEnabled, handle(downloadLiveWritingArchive));
router.get('/:id/deletion-backup', handle(downloadDeletionBackup));
router.post('/:id/purge', handle(async (req, res) => {
  await deleteBackedUpWorkshop(req.params.id, String(req.user.id), req.body?.receipt);
  res.sendStatus(204);
}));
router.get('/:id/archive', requireLiveWritingEventsEnabled, handle(async (req, res) => {
  const { category = 'summary', page, submission, participant, ...filters } = req.query;
  res.json(await readArchivePage(req.params.id, req.user.id,
    { category, page: pageNumber(page), submission, participant, filters: archiveFilters(filters) }));
}));
router.get('/:id/moderators', requireLiveWritingEventsEnabled, handle(async (req, res) => {
  res.json(await readEventModerators(req.params.id, req.user.id, pageNumber(req.query.page), req.query.search));
}));
router.patch('/:id/moderators/:user', requireLiveWritingEventsEnabled, handle(async (req, res) => {
  res.json(await changeEventModerator(req.params.id, req.user.id, req.params.user, req.body));
}));
router.get('/:id/moderation-cases', requireLiveWritingEventsEnabled, handle(async (req, res) => {
  res.json(await readLiveWritingModeration(req.params.id, req.user.id, { admin: true, page: pageNumber(req.query.page),
    assignment: req.query.assignment, view: req.query.view }));
}));
router.post('/:id/moderation-cases/:assignment', requireLiveWritingEventsEnabled, handle(async (req, res) => {
  res.json(await updateLiveWritingCase(req.params.id, req.user.id, req.params.assignment, req.body, true));
}));
router.get('/:id/achievements', requireLiveWritingResultExtras, handle(async (req, res) => {
  res.json(await readAdminAchievements(req.params.id, req.user.id, pageNumber(req.query.page)));
}));
router.post('/:id/achievements', requireLiveWritingResultExtras, handle(async (req, res) => {
  res.json(await approveLiveWritingAwards(req.params.id, req.user.id, req.body));
}));
router.get('/:id/leaderboard', requireLiveWritingResultExtras, handle(async (req, res) => {
  res.json(await previewLeaderboard(req.params.id, req.user.id));
}));
router.post('/:id/leaderboard', requireLiveWritingResultExtras, handle(async (req, res) => {
  res.json(await publishLeaderboard(req.params.id, req.user.id, req.body));
}));
router.get('/:id', handle(async (req, res) => { res.json({ item: await readEvent(req.params.id) }); }));
router.patch('/:id/result-theme', requireLiveWritingEventsEnabled, handle(async (req, res) =>
  res.json(await setEventResultTheme(req.params.id, req.body, req.user.id))));
router.put('/:id', handle(async (req, res) => { res.json({ item: await editEvent(req.params.id, req.body, req.user.id) }); }));
router.delete('/:id', handle(async (req, res) => {
  const queryRevision = typeof req.query.revision === 'string' && /^\d+$/.test(req.query.revision) ? Number(req.query.revision) : undefined;
  await deleteDraft(req.params.id, req.body?.revision ?? queryRevision, req.user.id);
  res.sendStatus(204);
}));
router.get('/:id/participants', handle(async (req, res) => {
  res.json(await listParticipants(req.params.id, {
    page: pageNumber(req.query.page), status: req.query.status, search: req.query.search, admin: req.user.id,
  }));
}));
router.get('/:id/privacy-records', handle(async (req, res) => {
  res.json(await readAdminPrivacyRecords(req.params.id, req.user.id, pageNumber(req.query.page)));
}));
router.post('/:id/reviews', requireLiveWritingEventsEnabled, handle(async (req, res) => {
  res.json(await advanceLiveWritingReviews(req.params.id, req.user.id, req.body));
}));
router.get('/:id/reviews', handle(async (req, res) => {
  res.json(await readAdminLiveWritingEvaluation(req.params.id, req.user.id, {
    view: req.query.view ?? 'groups', page: pageNumber(req.query.page),
    group: req.query.group === undefined ? undefined : pageNumber(req.query.group),
    version: req.query.version === undefined ? undefined : pageNumber(req.query.version),
  }));
}));
router.patch('/:id/reviews/:assignment/moderation', requireLiveWritingEventsEnabled, handle(async (req, res) => {
  res.json(await moderateLiveWritingReview(req.params.id, req.params.assignment, req.user.id, req.body));
}));
router.get('/:id/stats', handle(async (req, res) => {
  res.json({ stats: await readStats(req.params.id) });
}));
router.get('/:id/live', handle(async (req, res) => res.json(await adminLiveRoom(req.params.id))));
router.patch('/:id/incident', requireLiveWritingEventsEnabled, handle(async (req,res) => {
  res.json(await manageWorkshopIncident(req.params.id, req.user.id, req.body));
}));
router.patch('/:id/live', handle(async (req, res) => {
  if (req.body?.action === 'cancel') await changeEventStatus(req.params.id, req.body, req.user.id);
  else await applyManualLiveChange(req.params.id, req.body, req.user.id);
  res.json(await adminLiveRoom(req.params.id));
}));
router.patch('/:id/status', handle(async (req, res) => { res.json({ item: await changeEventStatus(req.params.id, req.body, req.user.id) }); }));
router.post('/:id/participation', handle(async (req, res) => { res.json(await manageParticipation(req.params.id, req.body, req.user.id)); }));
router.post('/:id/follow-ups', handle(async (req, res) => {
  const result = await createEvent(req.body, req.user.id, new Date(), req.params.id);
  res.status(result.created ? 201 : 200).json(result);
}));
router.post('/:id/invitations', handle(async (req, res) => { res.json(await prepareInvitations(req.params.id, req.body, req.user.id)); }));

export default router;
