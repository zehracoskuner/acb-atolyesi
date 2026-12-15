import { Router } from 'express';
import mongoose from 'mongoose';
import Feedback from '../models/Feedback.js';
import requireRole from '../middlewares/requireRole.js';
import { writeLimiter } from '../middlewares/rateLimiter.js';
import { textField } from '../services/reportWorkflow.js';
import Event from '../models/LiveWritingEvent.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { isolatedLiveWritingTest, requireLiveWritingEventsEnabled } from '../config/liveWritingEvents.js';
import { requireManagedWorkshopStorage } from '../services/liveWritingParticipation.js';
import { lockActiveAccount } from '../services/accountWrites.js';
import { meetupBetaChoices, meetupBetaQuestions } from '../../shared/liveWritingOrganization.js';

const router = Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  return req.user ? next() : res.status(401).json({ message: 'Giriş gerekli.' });
});
const handle = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (e) { res.status(e.status || 500).json({ message: e.status ? e.message : 'İşlem tamamlanamadı.' }); }
};
router.post('/', writeLimiter, (req, res, next) => {
  if (req.body?.workshopEvent === undefined || isolatedLiveWritingTest()) return next();
  return requireLiveWritingEventsEnabled(req, res, () => requireManagedWorkshopStorage(req, res, next));
}, handle(async (req, res) => {
  const { kind, subject, message, workshopEvent, workshopAnswers } = req.body;
  if (!['suggestion', 'complaint'].includes(kind)) return res.status(400).json({ message: 'Öneri veya şikâyet seçin.' });
  if (workshopEvent !== undefined) {
    const answers = workshopAnswers ?? {};
    const copy = typeof message === 'string' ? message.trim() : '';
    if (!mongoose.isValidObjectId(workshopEvent) || kind !== 'suggestion' || !answers || typeof answers !== 'object' || Array.isArray(answers) ||
        Object.entries(answers).some(([key, value]) => !Object.hasOwn(meetupBetaQuestions, key) || !Object.hasOwn(meetupBetaChoices, value)) ||
        copy.length > 4000 || (!copy && !Object.keys(answers).length)) return res.status(400).json({ message: 'En az bir yanıt veya öneri girin.' });
    const item = await mongoose.connection.transaction(async session => {
      const author = req.user.id;
      await lockActiveAccount(author, session);
      const event = await Event.findOne({ _id: workshopEvent, organizationKind: 'meetup', beta: true, deletedAt: null,
        announcedAt: { $type: 'date' } }).select('eventNumber').session(session).lean();
      if (!event || !await Participant.exists({ event: workshopEvent, user: author, 'attendance.at': { $type: 'date' } }).session(session)) {
        throw Object.assign(new Error('Beta katılımı bulunamadı.'), { status: 404 });
      }
      return Feedback.findOneAndUpdate({ author, workshopEvent }, { $set: { kind, subject: `Birlikte Yazıyoruz Beta · ${event.eventNumber}`,
        message: copy, workshopAnswers: answers } }, { session, upsert: true, new: true });
    });
    return res.status(201).json({ id: item._id, status: item.status });
  }
  const item = await Feedback.create({ author: req.user.id, kind, subject: textField(subject, 160), message: textField(message, 4000) });
  res.status(201).json({ id: item._id, status: item.status });
}));
router.get('/', requireRole('admin'), handle(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const filter = {};
  if (req.query.status && req.query.status !== 'all') {
    if (!['new', 'reviewing', 'closed'].includes(req.query.status)) return res.status(400).json({ message: 'Geçersiz durum.' });
    filter.status = req.query.status;
  }
  if (req.query.kind && req.query.kind !== 'all') {
    if (!['suggestion', 'complaint'].includes(req.query.kind)) return res.status(400).json({ message: 'Geçersiz tür.' });
    filter.kind = req.query.kind;
  }
  const [items, total] = await Promise.all([
    Feedback.find(filter).sort({ createdAt: -1 }).skip((page - 1) * 20).limit(20).populate('author', 'kullaniciAdi email').lean(),
    Feedback.countDocuments(filter),
  ]);
  res.json({ items, total, pages: Math.ceil(total / 20) });
}));
router.patch('/:id', requireRole('admin'), handle(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !['new', 'reviewing', 'closed'].includes(req.body.status)) return res.status(400).json({ message: 'Geçersiz işlem.' });
  const item = await Feedback.findByIdAndUpdate(req.params.id, { $set: { status: req.body.status, handledBy: req.user.id } }, { new: true, runValidators: true });
  if (!item) return res.status(404).json({ message: 'Geri bildirim bulunamadı.' });
  res.json({ id: item._id, status: item.status });
}));
export default router;
