import User from '../models/User.js';
import LiveWritingText from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { fail } from './liveWritingParticipation.js';

export async function requireLiveWritingRole(user, role, session) {
  if (!await User.exists({ _id: user, role }).session(session ?? null)) {
    throw fail(403, 'Bu işlem için güncel yönetim yetkisi gerekiyor.');
  }
}

export async function staffParticipation(event, user, session) {
  const text = await LiveWritingText.findOne({ event: event._id, user }).select('reviewGroup').session(session).lean();
  const participant = text || await Participant.exists({ event: event._id, user,
    $or: [{ enteredWritingAt: { $type: 'date' } }, { status: 'confirmed' }] }).session(session);
  return { participant: !!participant, group: text?.reviewGroup };
}

export async function requireArchiveScope(event, user, session, requestedGroup) {
  const { participant, group } = await staffParticipation(event, user, session);
  if (participant && (!event.resultsPublication?.publishedAt ||
      event.resultsPublication.version !== event.reviewResultVersion ||
      group == null || requestedGroup == null || group === requestedGroup)) {
    throw fail(403, 'Bu kimlikli inceleme için etkinliğe katılmamış bir yönetici gerekiyor.');
  }
  return participant;
}

export async function requireIndependentReview(event, row, user, session) {
  const { group } = await staffParticipation(event, user, session);
  const text = await LiveWritingText.findOne({ _id: row.submission, event: event._id }).select('user reviewGroup')
    .session(session).lean();
  if (String(row.reviewer) === String(user) || String(text?.user) === String(user) ||
      (group != null && (group === row.group || group === text?.reviewGroup))) {
    throw fail(403, 'Bu kayıt için ilgili gruba katılmamış başka bir yetkili gerekiyor.');
  }
}
