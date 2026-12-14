import mongoose from "mongoose";
import { matureFilter } from "./matureAccess.js";
import Log from "../models/Log.js";
import Work from "../models/Work.js";
import Chapter from "../models/Chapter.js";
import User from "../models/User.js";
import ChapterLike from "../models/ChapterLike.js";
import CharacterProfile from "../models/CharacterProfile.js";
import { CHARACTER_ACCOUNT } from "../config/accountTypes.js";
import { logCommentCounts } from "./logCommentCounts.js";
import { visibleJournal } from "./logAccess.js";

const PAGE_SIZE = 15;
const publicWork = { status: "published", isAnonymous: { $ne: true } };
const workFields = { _id: 1, title: 1, coverImage: 1 };

export function parseFeedQuery(query) {
  const scope = query.scope ?? "public";
  const page = query.page ?? "1";
  // Released Android APKs add a WHATWG-fetch cache timestamp to GET URLs.
  const cacheStamp = query._;
  if (Object.keys(query).some(key => !["scope", "page", "cursor", "_"].includes(key)) ||
      (cacheStamp !== undefined && (typeof cacheStamp !== "string" || !/^\d{1,16}$/.test(cacheStamp))) ||
      !["public", "following", "mixed"].includes(scope) || typeof page !== "string" ||
      !/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page)) || Number(page) > 100000) {
    throw Object.assign(new Error("Geçersiz akış kapsamı veya sayfa."), { status: 400 });
  }
  let cursor;
  if (query.cursor !== undefined) {
    try {
      if (typeof query.cursor !== 'string' || query.cursor.length > 300 || query.page !== undefined) throw new Error();
      cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString());
      if (cursor.scope !== scope || !['log', 'chapter'].includes(cursor.type) ||
          !mongoose.isObjectIdOrHexString(cursor.id) || typeof cursor.at !== 'string' || !Number.isFinite(Date.parse(cursor.at))) throw new Error();
    } catch { throw Object.assign(new Error('Geçersiz akış devam noktası.'), { status: 400 }); }
  }
  return { scope, page: Number(page), cursor };
}

export async function readFeed({ viewerId, blockedCharacters = [], scope = 'public', page = 1, cursor, activeCharactersOnly = false }) {
  const charactersOnly = scope === "characters";
  const viewer = scope === "following" || scope === "mixed" ? await User.findById(viewerId).select("following").lean() : null;
  const following = viewer?.following || [];
  const logFilter = scope === "following"
    ? { author: { $in: following }, visibility: { $in: ["public", "followers"] } }
    : scope === 'mixed' ? { $or: [{ visibility: 'public' }, { author: { $in: [...following, new mongoose.Types.ObjectId(viewerId)] }, visibility: 'followers' }] }
    : { visibility: "public" };
  // Merge before paginating: no per-source cap, no lost items beyond page four.
  const pipeline = [
    { $match: { ...logFilter, ...visibleJournal } },
    ...(blockedCharacters.length ? [{ $match: { author: { $nin: blockedCharacters } } }] : []),
    { $lookup: { from: CharacterProfile.collection.name, localField: "author", foreignField: "user", as: "character",
      pipeline: [{ $project: { _id: 0, status: 1, displayName: 1, characterName: 1, work: 1 } }] } },
    { $match: { "character.status": { $ne: "archived" } } },
    ...(charactersOnly ? [
      { $match: activeCharactersOnly ? { "character.status": "active" } : { "character.0": { $exists: true } } },
      { $lookup: { from: User.collection.name, localField: "author", foreignField: "_id", as: "characterUser",
        pipeline: [{ $match: { accountType: CHARACTER_ACCOUNT } }, { $project: { _id: 1 } }] } },
      { $match: { "characterUser.0": { $exists: true } } },
    ] : []),
    { $project: { _id: 1, type: { $literal: "log" }, author: 1, createdAt: 1, content: 1, mentions: 1,
      character: { $first: "$character" },
      visibility: 1, relatedWork: 1, likeCount: { $size: { $ifNull: ["$likes", []] } },
      likedByMe: viewerId ? { $in: [new mongoose.Types.ObjectId(viewerId), { $ifNull: ["$likes", []] }] } : { $literal: false } } },
  ];
  if (scope !== "public" && following.length) pipeline.push({ $unionWith: {
    coll: Chapter.collection.name,
    pipeline: [
      { $match: { status: "published", moderationHold: { $ne: true } } },
      { $lookup: { from: Work.collection.name, localField: "work", foreignField: "_id", as: "book",
        pipeline: [{ $match: { ...publicWork, ...matureFilter(), user: { $in: following } } }, { $project: { ...workFields, user: 1, publishedChapterIds: 1 } }] } },
      { $unwind: "$book" },
      { $match: { $expr: { $in: ["$_id", { $ifNull: ["$book.publishedChapterIds", []] }] } } },
      { $project: { _id: 1, type: { $literal: "chapter" }, createdAt: { $ifNull: ['$firstPublishedAt', '$createdAt'] }, author: "$book.user",
        publicationDateEstimated: { $or: [{ $eq: [{ $ifNull: ['$firstPublishedAt', null] }, null] }, { $eq: ['$publicationDateEstimated', true] }] },
        publishedChapterIds: '$book.publishedChapterIds',
        chapter: { _id: "$_id", title: "$title", order: '$order' },
        work: { _id: "$book._id", title: "$book.title", coverImage: "$book.coverImage" } } },
    ],
  } });
  if (cursor) pipeline.push({ $match: { $or: [
    { createdAt: { $lt: new Date(cursor.at) } },
    { createdAt: new Date(cursor.at), _id: { $lt: new mongoose.Types.ObjectId(cursor.id) } },
    { createdAt: new Date(cursor.at), _id: new mongoose.Types.ObjectId(cursor.id), type: { $gt: cursor.type } },
  ] } });
  pipeline.push(
    { $sort: { createdAt: -1, _id: -1, type: 1 } },
    { $facet: { count: [{ $count: "total" }], items: [
      { $skip: (page - 1) * PAGE_SIZE }, { $limit: PAGE_SIZE },
      // Calculate reader-visible numbering only for this page, excluding drafts
      // and held/unlisted chapters. Never expose the work's internal index.
      { $lookup: { from: Chapter.collection.name, let: { ids: { $ifNull: ['$publishedChapterIds', []] }, order: '$chapter.order', id: '$_id' }, as: 'preceding',
        pipeline: [{ $match: { status: 'published', moderationHold: { $ne: true }, $expr: { $and: [
          { $in: ['$_id', '$$ids'] }, { $or: [{ $lt: ['$order', '$$order'] }, { $and: [{ $eq: ['$order', '$$order'] }, { $lt: ['$_id', '$$id'] }] }] },
        ] } } }, { $count: 'count' }] } },
      { $set: { chapter: { $cond: [{ $eq: ['$type', 'chapter'] }, { $mergeObjects: ['$chapter', { order: { $add: [1, { $ifNull: [{ $arrayElemAt: ['$preceding.count', 0] }, 0] }] } }] }, '$$REMOVE'] } } },
      { $unset: ['preceding', 'publishedChapterIds'] },
      { $lookup: { from: User.collection.name, localField: "author", foreignField: "_id", as: "author",
        pipeline: [{ $project: { _id: 1, kullaniciAdi: 1, avatarUrl: 1, accountType: 1 } }] } },
      { $set: { author: { $ifNull: [{ $arrayElemAt: ["$author", 0] }, null] } } },
      { $lookup: { from: Work.collection.name, localField: "relatedWork", foreignField: "_id", as: "relatedWork",
        pipeline: [{ $match: { ...publicWork, ...matureFilter() } }, { $project: workFields }] } },
      { $set: { relatedWork: { $ifNull: [{ $arrayElemAt: ["$relatedWork", 0] }, null] } } },
      ...(charactersOnly ? [{ $lookup: { from: Work.collection.name, localField: "character.work", foreignField: "_id", as: "characterWork",
        pipeline: [{ $match: { status: "published", ...matureFilter() } }, { $project: workFields }] } }] : []),
    ] } },
  );
  const [result] = await Log.aggregate(pipeline);
  const items = result?.items || [];
  const commentCounts = await logCommentCounts(items.filter(item => item.type === "log"), blockedCharacters);
  const total = result?.count?.[0]?.total || 0;
  const authorIds = [...new Map(items.filter(item => item.author?._id && item.author.accountType !== CHARACTER_ACCOUNT)
    .map(item => [String(item.author._id), item.author._id])).values()];
  // One batch for the visible authors; anonymous titles never enter this response.
  const shelves = !charactersOnly && authorIds.length ? await Work.aggregate([
    { $match: { ...publicWork, ...matureFilter(), user: { $in: authorIds } } },
    { $sort: { updatedAt: -1, _id: -1 } },
    { $group: { _id: "$user", total: { $sum: 1 }, works: { $push: { _id: "$_id", title: "$title", coverImage: "$coverImage" } } } },
    { $project: { total: 1, works: { $slice: ["$works", 3] } } },
  ]) : [];
  const shelfMap = new Map(shelves.map(shelf => [String(shelf._id), { works: shelf.works, total: shelf.total }]));
  const chapterIds = items.filter(item => item.type === "chapter").map(item => item._id);
  const likes = chapterIds.length ? await ChapterLike.aggregate([
    { $match: { chapter: { $in: chapterIds } } },
    { $group: { _id: "$chapter", count: { $sum: 1 }, mine: { $max: { $cond: [{ $eq: ["$user", new mongoose.Types.ObjectId(viewerId)] }, 1, 0] } } } },
  ]) : [];
  const likeMap = new Map(likes.map(like => [String(like._id), like]));
  return { items: items.map(({ character, author, characterWork, ...item }) => {
    const { accountType, ...identity } = author || {};
    const fictional = accountType === CHARACTER_ACCOUNT;
    const displayName = character?.displayName || character?.characterName || identity.kullaniciAdi;
    return { ...item,
      author: fictional ? { ...identity, displayName } : author ? identity : null,
      ...(charactersOnly && fictional ? { fictionalCharacter: { name: displayName, work: characterWork?.[0] ?? null } } : {}),
      ...(item.type === "log" ? { commentCount: commentCounts.get(String(item._id)) ?? 0 } : {}),
      ...(item.type === "chapter" ? { likeCount: likeMap.get(String(item._id))?.count || 0, likedByMe: !!likeMap.get(String(item._id))?.mine } : {}),
      ...(!fictional && !charactersOnly ? { authorShelf: shelfMap.get(String(author?._id)) || { works: [], total: 0 } } : {}),
    };
  }),
    scope, page, total, hasMore: page * PAGE_SIZE < total, isEmpty: total === 0,
    nextCursor: page * PAGE_SIZE < total && items.length ? Buffer.from(JSON.stringify({ scope,
      at: items.at(-1).createdAt.toISOString(), id: String(items.at(-1)._id), type: items.at(-1).type })).toString('base64url') : null,
    followingCount: following.length,
    history: { logs: 'retained-records', logRetentionDays: 365, chapters: 'all-published' } };
}

export async function readLatestWork(viewerId) {
  // Draft saves do not necessarily touch Work.updatedAt; include the last saved chapter.
  const [work] = await Work.aggregate([
    { $match: { user: new mongoose.Types.ObjectId(viewerId) } },
    { $project: { ...workFields, updatedAt: 1, status: 1 } },
    { $lookup: { from: Chapter.collection.name, localField: "_id", foreignField: "work", as: "lastChapter",
      pipeline: [
        { $project: { workedAt: { $ifNull: ["$savedAt", "$updatedAt"] } } },
        { $sort: { workedAt: -1 } }, { $limit: 1 },
      ] } },
    { $set: { lastWorkedAt: { $max: ["$updatedAt", { $arrayElemAt: ["$lastChapter.workedAt", 0] }] } } },
    { $sort: { lastWorkedAt: -1, _id: -1 } }, { $limit: 1 },
    { $project: { ...workFields, status: 1, lastWorkedAt: 1 } },
  ]);
  return work || null;
}
