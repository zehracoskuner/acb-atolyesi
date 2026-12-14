import Notification from "../models/Notification.js";
import Log from "../models/Log.js";
import Work from "../models/Work.js";
import Chapter from "../models/Chapter.js";
import LiveWritingEvent from '../models/LiveWritingEvent.js';
import { canReadLog } from "../services/logAccess.js";
import { notificationCutoff } from "../config/notificationRetention.js";
import { liveWritingFeedbackNotification, liveWritingFeedbackText } from '../config/liveWritingNotifications.js';
import { liveWritingEventsEnabled, liveWritingResultExtrasEnabled } from '../config/liveWritingEvents.js';
import { releasedAwardEventIds } from '../services/liveWritingAchievements.js';

export const getNotifications = async (req, res) => {
  try {
    const userId = req.user.id;
    const eventNotice = req.query.eventNotice;
    if (eventNotice !== undefined && (typeof eventNotice !== 'string' || !/^[a-f\d]{24}$/i.test(eventNotice))) {
      return res.status(400).json({ message:'Bildirim kimliği geçersiz.' });
    }
    const requested = Number(req.query.limit ?? 30);
    const limit = Number.isSafeInteger(requested) && requested > 0 ? Math.min(100, requested) : 30;
    // TTL deletion runs asynchronously; expired items must already be absent
    // from both clients' inbox and unread count while MongoDB catches up.
    const active = { recipient: userId, createdAt: { $gt: notificationCutoff() }, sender: { $nin: req.user.blockedCharacters || [] } };
    const workshopTypes = [liveWritingFeedbackNotification, 'live_writing_session'];
    const workshopEnabled = liveWritingEventsEnabled();
    if (!workshopEnabled) active.type = { $nin:workshopTypes };
    const selection = req.query.unread === '1' ? { ...active, read:false } : { ...active };
    if (eventNotice !== undefined) {
      selection._id = eventNotice;
      if (workshopEnabled) selection.type = { $in:workshopTypes };
      else return res.json({ items:[], unreadCount:await Notification.countDocuments({ ...active, read:false }) });
    }

    const [notifications, unreadCount] = await Promise.all([
      Notification.find(selection)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit)
        .populate("sender", "username kullaniciAdi avatarUrl")
        .lean(),
      Notification.countDocuments({ ...active, read: false }),
    ]);

    // Preserve log IDs for existing clients; only expose previews the recipient may read.
    const contextual = notifications.filter(n => n.type !== liveWritingFeedbackNotification);
    const references = field => [...new Set(contextual.map(n => n[field]).filter(Boolean).map(String))];
    const awardEvents = liveWritingResultExtrasEnabled()
      ? notifications.filter(n => n.type === liveWritingFeedbackNotification && n.liveWritingEvent).map(n => n.liveWritingEvent)
      : [];
    const resultEvents = notifications.filter(n => n.type === liveWritingFeedbackNotification && n.liveWritingEvent).map(n => n.liveWritingEvent);
    const [logs, works, chapters, awardedEvents, organizations] = await Promise.all([
      Log.find({ _id: { $in: references("log") } }).select("content author visibility createdAt moderationHold").lean(),
      Work.find({ _id: { $in: references("work") } }).select("title user status isAnonymous publishedChapterIds contentWarning").lean(),
      Chapter.find({ _id: { $in: references("chapter") } }).select("title order work status moderationHold").lean(),
      releasedAwardEventIds(userId, awardEvents),
      resultEvents.length ? LiveWritingEvent.find({ _id: { $in: resultEvents }, organizationKind: { $in: ['meetup', 'contest'] } })
        .select('organizationKind').lean() : [],
    ]);
    const contexts = new Map();
    await Promise.all(logs.map(async log => {
      if (await canReadLog(log, userId)) contexts.set(String(log._id), {
        preview: log.content.slice(0, 160), createdAt: log.createdAt, author: String(log.author),
      });
    }));
    const worksById = new Map(works.map(work => [String(work._id), work]));
    const chaptersById = new Map(chapters.map(chapter => [String(chapter._id), chapter]));
    const organizationByEvent = new Map(organizations.map(event => [String(event._id), event.organizationKind]));
    const items = notifications.map(n => {
      if (n.type === 'live_writing_session') return { _id:n._id,type:n.type,text:n.text,sender:null,
        liveWritingEventId:n.liveWritingEvent,liveWritingNoticeKind:n.liveWritingNoticeKind,createdAt:n.createdAt,read:n.read };
      if (n.type === liveWritingFeedbackNotification) {
        const organization = organizationByEvent.get(String(n.liveWritingEvent));
        const text = awardedEvents.has(String(n.liveWritingEvent)) ? 'Yazı atölyesi sonuçların hazır. Bir atölye başarısı kazandın!' :
          organization ? n.text : liveWritingFeedbackText;
        return { _id: n._id, type: n.type, text, sender: null,
          ...(organization && { liveWritingOrganizationKind: organization }),
          liveWritingEventId: n.liveWritingEvent, createdAt: n.createdAt, read: n.read };
      }
      const work = worksById.get(String(n.work));
      const chapter = chaptersById.get(String(n.chapter));
      const management = n.type.startsWith("chapter_");
      const ownsWork = work && String(work.user) === String(userId);
      const staff = management && ["admin", "moderator"].includes(req.user.role) && !ownsWork;
      const canManage = management && (ownsWork || staff);
      const consent = !n.inlineCommentId || !work?.contentWarning || req.user.matureAcknowledgements?.some(id => String(id) === String(work._id));
      const visibleWork = work && consent && (canManage || work.status === "published");
      const visibleChapter = visibleWork && chapter && String(chapter.work) === String(work._id) &&
        (canManage || chapter.status === "published" && !chapter.moderationHold && work.publishedChapterIds?.some(id => String(id) === String(chapter._id)));
      const logContext = n.log ? contexts.get(String(n.log)) || null : undefined;
      const unavailable = n.log && !logContext || n.work && !visibleWork || n.chapter && !visibleChapter ||
        management && !canManage || ["follow", "new_registration"].includes(n.type) && !n.sender ||
        n.type === "new_registration" && req.user.role !== "admin";
      const sender = unavailable || n.type === "new_chapter" && work?.isAnonymous ? null : n.sender;
      const moderationDecision = ["comment_removed", "warning"].includes(n.type);
      const text = unavailable && !moderationDecision ? "Bu bildirimdeki içerik artık erişilebilir değil."
        : n.type === "report_update" ? n.text.replace(/^Başvuru [a-f\d]{24}:\s*/i, "Başvurunuz: ") : n.text;
      return {
        ...n, sender, text,
        ...(unavailable ? { passageId: undefined, inlineCommentId: undefined } : {}),
        work: visibleWork ? { _id: work._id, title: work.title } : null,
        chapter: visibleChapter ? { _id: chapter._id, title: chapter.title, order: chapter.order } : null,
        ...(n.log ? { logContext } : {}),
        ...(unavailable ? { unavailable: true } : {}),
        ...(staff && visibleWork ? { adminReview: req.user.role === "admin" } : {}),
      };
    });
    res.json({ items, unreadCount });
  } catch (err) {
    console.error("getNotifications hatası:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
};

export const markRead = async (req, res) => {
  try {
    await Notification.updateOne(
      { _id: req.params.id, recipient: req.user.id },
      // 🔥 DÜZELTME 2: isRead yerine read
      { read: true }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Sunucu hatası" });
  }
};

export const markAllRead = async (req, res) => {
  try {
    await Notification.updateMany(
      // 🔥 DÜZELTME 3: isRead yerine read
      { recipient: req.user.id, read: false },
      { read: true }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Sunucu hatası" });
  }
};
