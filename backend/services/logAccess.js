import User from "../models/User.js";
import Work from "../models/Work.js";
import { matureFilter, readerContext } from './matureAccess.js';
import { hasBlockedCharacter } from "./publicCharacter.js";

export const visibleJournal = { moderationHold: { $ne: true } };

export function logWorkPopulation(viewerId) {
  return { path: 'relatedWork', select: '_id title coverImage', match: { ...matureFilter(), $or: [
    { status: 'published', isAnonymous: { $ne: true } },
    ...(viewerId ? [{ user: viewerId }] : []),
  ] } };
}

export async function validateLogWork(id, viewerId) {
  if (!id) return;
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id) || !await Work.exists({ _id: id, user: viewerId })) {
    throw Object.assign(new Error('Yalnızca kendi eserini günlüğüne bağlayabilirsin.'), { status: 400 });
  }
}

export async function canReadLog(log, viewerId) {
  if (!log || log.moderationHold) return false;
  const viewer = readerContext.getStore();
  if (viewerId && String(viewer?.id) === String(viewerId) && hasBlockedCharacter(viewer, log.author)) return false;
  if (log.visibility === "public") return true;
  if (!viewerId) return false;
  if (String(log.author) === String(viewerId)) return true;
  if (log.visibility !== "followers") return false;
  const account = await User.findById(viewerId).select("following +blockedCharacters").lean();
  return !hasBlockedCharacter(account, log.author) && (account?.following?.some(id => String(id) === String(log.author)) ?? false);
}
