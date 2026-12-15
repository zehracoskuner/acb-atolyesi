import { Router } from 'express';
import ensureAuth, { optionalAuth } from '../middlewares/ensureAuth.js';
import { activeOrganizationScope, contestTournamentEnabled, isolatedLiveWritingTest, liveWritingContestEnabled, requireLiveWritingEventsEnabled, requireLiveWritingResultExtras } from '../config/liveWritingEvents.js';
import Event from '../models/LiveWritingEvent.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import Text from '../models/LiveWritingText.js';
import { participationCommands } from '../../shared/liveWritingEvents.js';
import { readLiveRoom, readOwnLiveText, updateOwnLiveText } from '../services/liveWritingRoom.js';
import rateLimit from 'express-rate-limit';
import {
  changeOwnShowcase, changeOwnVisibility, copyOwnWritingToNote, listOwnWritingArchive, readLiveWritingResults, readLiveWritingShowcase,
  readOwnPersonalResult, readOwnPublicationPreferences, readOwnWritingArchive, readOwnWritingSharePreview, withdrawAllOwnPublications,
} from '../services/liveWritingPrivacy.js';
import { acceptLiveReviewAgreement, listOwnLiveReviewLinks, markOwnReviewReturn, readLiveWritingAssignment, readLiveWritingReviews, recordLiveReviewTechnicalIssue, reportLiveWritingFeedback,
  requestExtraReview, saveLiveWritingReview } from '../services/liveWritingReviews.js';
import { readOwnAchievements, updateOwnAchievement } from '../services/liveWritingAchievements.js';
import { changeLeaderboardConsent, readLeaderboard, readOfficialWorkshopText } from '../services/liveWritingLeaderboard.js';
import { refreshLiveEvent } from '../services/liveWritingTimeline.js';
import { requestWorkshopSession } from '../services/liveWritingSessions.js';
import { readWorkshopLobby, recentCancelledWorkshop } from '../services/liveWritingLobby.js';
import { readResultAppearance, updateResultAppearance } from '../services/liveWritingResultAppearance.js';
import { copyOwnRecoveryToNote, listOwnWorkshopWorks, readOwnWorkshopWork } from '../services/liveWritingWorks.js';
import { readPilotHighlight } from '../services/liveWritingReviewResults.js';
import { activeContestNotices, readContestReading, reportContestReading, requestContestReading, submitContestReading, withdrawContestReadingConsent } from '../services/liveWritingContest.js';
import {
  fail, listAnnouncements, memberAnnouncement, participantCommand, publicEvents, readParticipationSnapshot, requireManagedWorkshopStorage, validId,
} from '../services/liveWritingParticipation.js';

export function pageNumber(value = '1') {
  if (typeof value !== 'string' || !/^\d{1,4}$/.test(value) || +value < 1) throw fail(400, 'Geçerli bir sayfa girin.');
  return +value;
}

export function liveWritingHandler(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ message: error.message });
      return next(error);
    }
  };
}

const router = Router();
const liveRoomLimit = rateLimit({ windowMs: 60_000, limit: 80, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => req.user.id, message: { message: 'Canlı yazı istekleri için biraz bekleyin.' } });
router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
router.get('/publication-preferences', ensureAuth, liveWritingHandler(async (req, res) => {
  res.json(await readOwnPublicationPreferences(req.user.id));
}));
router.patch('/publication-preferences', ensureAuth, liveRoomLimit, liveWritingHandler(async (req, res) => {
  if (req.body?.allowed !== false) throw fail(400, 'Yayımları kapatmak için işlemi onaylayın.');
  res.json(await withdrawAllOwnPublications(req.user.id));
}));
router.patch('/:id/leaderboard-consent', (req, _res, next) => next(req.body?.allowed === false ? undefined : 'route'),
  ensureAuth, liveRoomLimit, liveWritingHandler(async (req, res) => {
    res.json(await changeLeaderboardConsent(req.params.id, req.user.id, req.body));
  }));
router.use(requireLiveWritingEventsEnabled, requireManagedWorkshopStorage);
router.use('/:id', (req,res,next) => {
  if (!validId(req.params.id)) return next();
  if (!isolatedLiveWritingTest()) {
    const hidden = () => res.status(404).json({ message: 'Etkinlik bulunamadı.' });
    return Event.findOne({ _id: req.params.id, deletedAt: null, ...publicEvents, ...activeOrganizationScope() }).select('status parentEvent').lean()
      .then(event => {
        if (!event) return hidden();
        if (event.status !== 'draft') return next();
        if (!event.parentEvent) return hidden();
        // A participant assigned to a pending session can still review or decline their assignment.
        return optionalAuth(req, res, error => {
          if (error) return next(error);
          if (!req.user) return hidden();
          return Participant.exists({ event: event._id, user: req.user.id, status: { $in: ['reserved', 'offered', 'confirmed'] } })
            .then(assigned => assigned ? next() : hidden(), next);
        });
      }, next);
  }
  if (contestTournamentEnabled()) return next();
  Event.exists({ _id:req.params.id, contestPolicy:true }).then(test => test ? res.status(404).json({ message:'Etkinlik bulunamadı.' }) : next(),next);
});
router.get('/:id/showcase', liveWritingHandler(async (req, res) => {
  res.json(await readLiveWritingShowcase(req.params.id, pageNumber(req.query.page)));
}));
router.get('/:id/leaderboard', requireLiveWritingResultExtras, liveWritingHandler(async (req, res) =>
  res.json(await readLeaderboard(req.params.id, req.query.format === 'summary'))));
router.get('/:id/leaderboard/text/:ref', requireLiveWritingResultExtras, liveWritingHandler(async (req, res) =>
  res.json(await readOfficialWorkshopText(req.params.id, req.params.ref))));
router.get('/:id/highlight', liveWritingHandler(async (req,res) => res.json(await readPilotHighlight(req.params.id))));
router.get('/pinned', optionalAuth, liveWritingHandler(async (req, res) => {
  const now = new Date();
  const [{ items }, recentParticipationId, reviews, resultNotice, featured, incident, contests, contestResult] = await Promise.all([
    listAnnouncements(req.user?.id, now), recentCancelledWorkshop(req.user?.id, now), listOwnLiveReviewLinks(req.user?.id, now),
    Event.findOne({ ...publicEvents, pilotReview: true, organizationKind: 'meetup', deletedAt: null, status: 'completed',
      pilotResultNoticeAt: { $type:'date' }, $expr: { $eq: ['$resultsPublication.version', '$reviewResultVersion'] } })
      .sort({ pilotResultNoticeAt: -1 }).select('name eventNumber sessionNumber').lean(),
    Event.findOne({ ...publicEvents, status: { $ne: 'draft' }, pilotReview:true, organizationKind:'meetup', deletedAt:null, 'pilotHighlight.at':{$type:'date'} })
      .sort({ 'pilotHighlight.at':-1 }).select('_id').lean(),
    Event.findOne({ ...publicEvents, status: { $ne: 'draft' }, deletedAt:null, 'technicalNotice.feed':true,
      ...(!contestTournamentEnabled() && { contestPolicy:{ $ne:true } }),
      ...(!liveWritingContestEnabled() && { organizationKind:{$ne:'contest'} }) })
      .sort({ 'technicalNotice.at':-1 }).select('name eventNumber technicalNotice.message').lean(),
    activeContestNotices(now),
    contestTournamentEnabled() ? Event.findOne({ ...publicEvents, contestPolicy:true, deletedAt:null, status:{ $in:['results_published','completed'] },
      'leaderboardPublication.publishedAt':{$type:'date'}, $expr:{ $eq:['$leaderboardPublication.version','$reviewResultVersion'] } })
      .sort({ 'leaderboardPublication.publishedAt':-1 }).select('name eventNumber seriesNumber sessionNumber contestWithoutTrophy').lean() : null,
  ]);
  const item = items.find(row => row.participation && row.participation.status !== 'withdrawn') ?? items[0] ?? null;
  const includeAnnouncements = req.query.announcements === '1' && !!req.user;
  const canOpen = !!(resultNotice && req.user && await Text.exists({ event:resultNotice._id, user:req.user.id,
    withdrawnAt:null, invalidAt:null, reviewGroup:{ $type:'number' } }));
  const highlight = featured ? await readPilotHighlight(String(featured._id)).catch(error => {
    if (error.status !== 404) throw error;
    return null;
  }) : null;
  res.json({ item, recentParticipationId, reviews, highlight, incident, contests, contestResult,
    ...(includeAnnouncements && { announcements:item ? [item, ...items.filter(row => row.id !== item.id)] : [] }),
    resultNotice: resultNotice && { ...resultNotice, canOpen } });
}));
router.use('/:id/submission', (req, res, next) => {
  // Capture the time after the body has been parsed, before authentication and
  // queue delays. No client-supplied time or partial upload is eligible.
  if (req.method === 'PUT') res.locals.liveSubmissionReceivedAt = new Date();
  next();
});
router.use(ensureAuth);
router.get('/result-appearance', liveWritingHandler(async (req, res) => res.json(await readResultAppearance(req.user.id))));
router.patch('/result-appearance', liveWritingHandler(async (req, res) => res.json(await updateResultAppearance(req.user.id, req.body))));
router.get('/', liveWritingHandler(async (req, res) => {
  res.json(await listAnnouncements(req.user.id, new Date(), pageNumber(req.query.page)));
}));
router.get('/archive', liveWritingHandler(async (req, res) => {
  const { organization, page, view } = req.query;
  if (organization !== undefined && !['meetup', 'contest', 'all'].includes(organization)) throw fail(400, 'Geçersiz organizasyon türü.');
  if (view !== undefined && view !== 'works') throw fail(400, 'Geçersiz arşiv görünümü.');
  res.json(await (view === 'works' ? listOwnWorkshopWorks(req.user.id, organization, pageNumber(page))
    : listOwnWritingArchive(req.user.id, pageNumber(page), organization)));
}));

const read = liveWritingHandler(async (req, res) => {
  await refreshLiveEvent(req.params.id);
  const item = await readParticipationSnapshot(req.params.id, (event, session, now) => memberAnnouncement(event, req.user.id, session, now),
    { scope: publicEvents, project: '-scoring -history' });
  res.json(req.route.path.endsWith('/participation') ? { participation: item.participation, scheduleVersion: item.scheduleVersion } : { item });
});
router.use('/:id', (req, res, next) => {
  if (liveWritingContestEnabled() || !/^[a-f\d]{24}$/i.test(req.params.id)) return next();
  Event.exists({ _id: req.params.id, organizationKind: 'contest', status: { $nin: ['completed','results_published','cancelled'] } })
    .then(hidden => hidden ? res.status(404).json({ message: 'Etkinlik bulunamadı.' }) : next(), next);
});
router.get('/:id', read);
router.get('/:id/participation', read);
router.post('/:id/session-request', liveWritingHandler(async (req, res) => {
  res.json(await requestWorkshopSession(req.params.id, req.user.id, req.body));
}));
for (const action of participationCommands) {
  router.post(`/:id/participation/${action}`, liveWritingHandler(async (req, res) => {
    res.json(await participantCommand(req.params.id, req.user.id, action, req.body));
  }));
}

router.get('/:id/lobby', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await readWorkshopLobby(req.params.id, req.user.id, req.query.room === '1'));
}));
router.post('/:id/community/assignment', liveRoomLimit, liveWritingHandler(async (req,res) => {
  res.json(await requestContestReading(req.params.id,req.user.id,req.body));
}));
router.put('/:id/community/:assignment', liveRoomLimit, liveWritingHandler(async (req,res) => {
  res.json(await submitContestReading(req.params.id,req.user.id,req.params.assignment,req.body));
}));
router.get('/:id/community/:assignment', liveRoomLimit, liveWritingHandler(async (req,res) => {
  res.json(await readContestReading(req.params.id,req.user.id,req.params.assignment));
}));
router.post('/:id/community/:assignment/report', liveRoomLimit, liveWritingHandler(async (req,res) => {
  res.json(await reportContestReading(req.params.id,req.user.id,req.params.assignment,req.body));
}));
router.delete('/:id/community-consent', liveRoomLimit, liveWritingHandler(async (req,res) => {
  res.json(await withdrawContestReadingConsent(req.params.id,req.user.id));
}));
router.patch('/:id/visibility', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await changeOwnVisibility(req.params.id, req.user.id, req.body));
}));
router.put('/:id/showcase', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await changeOwnShowcase(req.params.id, req.user.id, req.body));
}));
router.get('/:id/reviews', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await readLiveWritingReviews(req.params.id, req.user.id));
}));
router.get('/:id/reviews/:assignment', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await readLiveWritingAssignment(req.params.id, req.user.id, req.params.assignment));
}));
router.put('/:id/reviews/:assignment', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await saveLiveWritingReview(req.params.id, req.user.id, req.params.assignment, req.body));
}));
router.post('/:id/reviews/extra', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await requestExtraReview(req.params.id, req.user.id, req.body));
}));
router.post('/:id/reviews/agreement', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await acceptLiveReviewAgreement(req.params.id, req.user.id, req.body));
}));
router.post('/:id/reviews/technical', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await recordLiveReviewTechnicalIssue(req.params.id, req.user.id));
}));
router.post('/:id/reviews/return', liveRoomLimit, liveWritingHandler(async (req, res) => {
  await markOwnReviewReturn(req.params.id, req.user.id);
  res.json({ opened: true });
}));
router.post('/:id/reviews/:assignment/report', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await reportLiveWritingFeedback(req.params.id, req.user.id, req.params.assignment, req.body));
}));
router.get('/:id/results', liveWritingHandler(async (req, res) => {
  res.json(await readLiveWritingResults(req.params.id, req.user.id));
}));
router.get('/:id/personal-result', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await readOwnPersonalResult(req.params.id, req.user.id));
}));
router.patch('/:id/leaderboard-consent', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await changeLeaderboardConsent(req.params.id, req.user.id, req.body));
}));
router.get('/:id/achievements', requireLiveWritingResultExtras, liveWritingHandler(async (req, res) => res.json(await readOwnAchievements(req.params.id, req.user.id))));
router.patch('/:id/achievements/:achievement', requireLiveWritingResultExtras, liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await updateOwnAchievement(req.params.id, req.params.achievement, req.user.id, req.body));
}));
router.get('/:id/archive', liveWritingHandler(async (req, res) => {
  res.json(await readOwnWritingArchive(req.params.id, req.user.id));
}));
router.get('/:id/archive/work', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await readOwnWorkshopWork(req.params.id, req.user.id));
}));
router.post('/:id/archive/recovery-note', liveRoomLimit, liveWritingHandler(async (req, res) => {
  const result = await copyOwnRecoveryToNote(req.params.id, req.user.id, req.body?.key);
  res.status(result.created ? 201 : 200).json(result);
}));
router.post('/:id/archive/share-preview', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await readOwnWritingSharePreview(req.params.id, req.user.id, req.body));
}));
router.post('/:id/archive/note', liveRoomLimit, liveWritingHandler(async (req, res) => {
  const result = await copyOwnWritingToNote(req.params.id, req.user.id);
  res.status(result.created ? 201 : 200).json(result);
}));
router.get('/:id/room', liveRoomLimit, liveWritingHandler(async (req, res) => res.json(await readLiveRoom(req.params.id, req.user.id))));
router.get('/:id/text', liveRoomLimit, liveWritingHandler(async (req, res) => res.json(await readOwnLiveText(req.params.id, req.user.id))));
for (const [path, action] of Object.entries({ writer: 'claim', draft: 'save', submission: 'submit', recovery: 'recover' })) {
  router.put(`/:id/${path}`, liveRoomLimit, liveWritingHandler(async (req, res) => {
    res.json(await updateOwnLiveText(req.params.id, req.user.id, action, req.body,
      action === 'submit' ? res.locals.liveSubmissionReceivedAt : undefined));
  }));
}
router.delete('/:id/submission', liveRoomLimit, liveWritingHandler(async (req, res) => {
  res.json(await updateOwnLiveText(req.params.id, req.user.id, 'withdraw'));
}));

export default router;
