import Notification from '../models/Notification.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingResult as Result } from '../models/LiveWritingReview.js';
import { liveWritingFeedbackNotification, liveWritingFeedbackText } from '../config/liveWritingNotifications.js';

export async function writeLiveWritingResultNotices(event, version, at, session, winners) {
  const filter = { event: event._id };
  const resultSubmissions = winners ?? await Result.distinct('submission', { ...filter, version }).session(session);
  const submissions = await Text.find({ ...filter, _id: { $in: resultSubmissions } }).select('user').session(session).lean();
  const notices = submissions.map(text => ({ updateOne: {
    filter: { type: liveWritingFeedbackNotification, recipient: text.user, liveWritingEvent: event._id },
    update: event.organizationKind
      ? { $set: { liveWritingSubmission: text._id, text: version > 1 ? 'Yazı atölyesi kişisel sonucun güncellendi.' : liveWritingFeedbackText,
        createdAt: at, updatedAt: at, read: false } }
      : { $setOnInsert: { liveWritingSubmission: text._id, text: liveWritingFeedbackText, createdAt: at, updatedAt: at } },
    upsert: true, timestamps: false,
  } }));
  if (notices.length) await Notification.bulkWrite(notices, { session });
}
