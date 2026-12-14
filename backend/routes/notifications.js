import readerAccess from "../middlewares/readerAccess.js";
// routes/notifications.js
import { Router } from "express";
import auth from "../middlewares/ensureAuth.js";
import * as ctrl from "../controllers/notificationsController.js";
import webPush from './webPush.js';
import Work from '../models/Work.js';
import NotificationPreference from '../models/NotificationPreference.js';
import { preferenceId } from '../services/notificationPreferences.js';
import { listNotificationSettings } from '../services/notificationSettings.js';
import { writeLimiter } from '../middlewares/rateLimiter.js';
import { workshopAnnouncementPreference } from '../../shared/liveWritingOrganization.js';

const router = Router();
router.use(readerAccess);
router.use('/push', webPush);

const preferenceTarget = /^(work|chapter|log):([a-f\d]{24})$/i;
router.get('/preferences', auth, async (req, res, next) => {
  const section = req.query.section === 'works' ? 'works' : 'threads';
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    return res.status(400).json({ message: 'Sayfa numarası geçersiz.' });
  }
  const refs = section === 'threads' && typeof req.query.recent === 'string'
    ? [...new Set(req.query.recent.toLowerCase().split(',').slice(0, 12))] : [];
  const recent = refs.flatMap(ref => {
    const match = preferenceTarget.exec(ref);
    return match ? [{ kind: match[1], id: match[2] }] : [];
  });
  try { res.json(await listNotificationSettings(req.user.id, { section, page, recent })); }
  catch (error) { next(error); }
});

function preference(req, res, next) {
  const { kind, id } = req.params;
  if ((!['chapters', 'work', 'chapter', 'log'].includes(kind) && !(kind === 'workshop' && id === workshopAnnouncementPreference)) || !/^[a-f\d]{24}$/i.test(id)) {
    return res.status(400).json({ message: 'Bildirim tercihi geçersiz.' });
  }
  next();
}
router.get('/preferences/:kind/:id', auth, preference, async (req, res, next) => {
  try {
    const value = await NotificationPreference.findById(preferenceId(req.user.id, req.params.kind, req.params.id)).lean();
    res.json({ enabled: value?.enabled ?? (req.params.kind === 'workshop' ? true : null) });
  } catch (error) { next(error); }
});
router.put('/preferences/:kind/:id', auth, writeLimiter, preference, async (req, res, next) => {
  const { kind, id } = req.params;
  const enabled = req.body?.enabled;
  if (enabled !== null && typeof enabled !== 'boolean') return res.status(400).json({ message: 'Bildirim tercihi geçersiz.' });
  const _id = preferenceId(req.user.id, kind, id);
  try {
    if (kind === 'chapters' && enabled !== null && !await Work.exists({ _id: id, status: 'published' })) {
      return res.status(404).json({ message: 'Eser bulunamadı.' });
    }
    if (enabled === null) await NotificationPreference.deleteOne({ _id });
    else await NotificationPreference.updateOne({ _id }, { $set: { enabled }, $setOnInsert: { user: req.user.id, kind, target: id } }, { upsert: true });
    res.json({ enabled });
  } catch (error) { next(error); }
});

router.get("/",           auth, ctrl.getNotifications);
router.patch("/read-all", auth, ctrl.markAllRead);
router.patch("/:id/read", auth, ctrl.markRead);

export default router;
