import { serializeWorkAuthor } from "./publicWork.js";

export const characterWorkPopulation = {
  path: "work", select: "title coverImage isAnonymous user", match: { status: "published" },
  populate: { path: "user", select: "kullaniciAdi avatarUrl" },
};

export function publicCharacter(profile, username) {
  const work = profile?.work;
  return {
    name: profile?.displayName || profile?.characterName || username,
    work: work ? {
      _id: work._id, title: work.title, coverImage: work.coverImage || null,
      isAnonymous: !!work.isAnonymous, author: serializeWorkAuthor(work),
    } : null,
  };
}

export function hasBlockedCharacter(viewer, id) {
  return viewer?.blockedCharacters?.some(blocked => String(blocked) === String(id)) ?? false;
}
