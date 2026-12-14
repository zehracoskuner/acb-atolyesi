import Work from "../models/Work.js";
import Chapter from "../models/Chapter.js";
import User from "../models/User.js";
import mongoose from "mongoose";
import { humanAccounts } from "../config/accountTypes.js";
import { catalogPresentation } from "../config/explore.js";
import Log from "../models/Log.js";
import { serializePublicWorkCard } from "./publicWork.js";
import { readerContext } from "./matureAccess.js";
import { visibleJournal } from "./logAccess.js";

export function searchText(value) {
  return typeof value === "string" ? value.trim().slice(0, 100) : "";
}
export function literalRegex(value) {
  return new RegExp(searchText(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

export function turkishSearchRegex(term) {
  const escaped = literalRegex(searchText(term).normalize("NFC")).source;
  return new RegExp(escaped.replace(/[iİIı]/g, "[iİIı]"), "i");
}
export function listPage(query = {}, defaultLimit = 20) {
  return { page: Math.min(10000, Math.max(1, parseInt(query.page, 10) || 1)),
    limit: Math.min(50, Math.max(1, parseInt(query.limit, 10) || defaultLimit)) };
}

// Validate both the chapter's owner and its current publication state before
// pagination/counting. The chapter join only returns IDs and publication dates.
export function publishedWorkStages(filter = {}, viewer = readerContext.getStore()) {
  const blocked = (viewer?.blockedCharacters ?? []).filter(id => mongoose.isObjectIdOrHexString(id))
    .map(id => new mongoose.Types.ObjectId(id));
  const visibility = { status: "published", moderationHold: { $ne: true }, "publishedChapterIds.0": { $exists: true } };
  return [
    { $match: { ...filter, ...visibility, ...(blocked.length ? { $and: [{ user: { $nin: blocked } }] } : {}) } },
    { $lookup: { from: Chapter.collection.name, localField: "publishedChapterIds", foreignField: "_id",
      let: { workId: "$_id" }, pipeline: [
        { $match: { status: "published", $expr: { $eq: ["$work", "$$workId"] } } },
        { $project: { _id: 1, publishedAt: { $ifNull: ["$firstPublishedAt", "$reviewedAt", "$createdAt"] },
          revisedAt: "$lastPublicRevisionAt" } },
      ], as: "publicChapters" } },
    { $match: { "publicChapters.0": { $exists: true } } },
  ];
}

export async function discoverWorks(query = {}, defaultLimit = 20) {
  const { page, limit } = listPage(query, defaultLimit);
  const term = searchText(query.q);
  const regex = term ? turkishSearchRegex(term) : null;
  const genres = searchText(query.genres || query.genre).split(",").map(g => g.trim()).filter(g => g && g !== "all");
  const genreFilter = genres.length ? { $or: [{ "universe.genres": { $in: genres } }, { "universe.genre": { $in: genres } }] } : {};
  const useCatalog = query.catalog === "1" && page === 1;
  const authorSearch = !regex ? [] : [{ $lookup: {
    from: User.collection.name, localField: "user", foreignField: "_id",
    let: { anonymous: "$isAnonymous" }, as: "matchingAuthor",
    pipeline: [
      { $match: { $expr: { $ne: ["$$anonymous", true] }, $or: [{ kullaniciAdi: regex }, { username: regex }] } },
      { $project: { _id: 1 } },
    ],
  } }];
  const searchFilter = regex ? [{
    $match: { $or: [
      { title: regex }, { description: regex }, { "universe.genres": regex }, { "universe.genre": regex },
      { tags: regex }, { "universe.tags": regex },
      { "matchingAuthor.0": { $exists: true } },
    ] },
  }] : [];
  const filterStages = useCatalog && genres.length ? [{ $match: genreFilter }, ...searchFilter] : searchFilter;
  const publicationDates = { $set: {
    catalogPublishedAt: { $ifNull: [{ $min: "$publicChapters.publishedAt" }, "$firstPublishedAt", "$createdAt"] },
    catalogUpdatedAt: { $ifNull: [{ $max: [{ $max: "$publicChapters.publishedAt" }, { $max: "$publicChapters.revisedAt" }] },
      "$lastPublishedChapterAt", "$firstPublishedAt", "$createdAt"] },
  } };
  const sort = query.sort === "popular" ? { likeCount: -1, catalogPublishedAt: -1, _id: -1 }
    : query.sort === "newest" ? { catalogPublishedAt: -1, _id: -1 } : { catalogUpdatedAt: -1, _id: -1 };
  const [result] = await Work.aggregate([...publishedWorkStages(useCatalog ? {} : genreFilter), ...authorSearch, { $facet: {
    items: [...filterStages, publicationDates, { $sort: sort }, { $skip: (page - 1) * limit }, { $limit: limit },
      { $project: { title: 1, description: 1, coverImage: 1, isAnonymous: 1, user: 1,
        "universe.genres": 1, "universe.genre": 1, likeCount: 1, createdAt: 1, updatedAt: 1, publicChapters: 1,
        catalogPublishedAt: 1, catalogUpdatedAt: 1 } }],
    total: [...filterStages, { $count: "count" }],
    ...(useCatalog ? {
      catalogTotal: [{ $count: "count" }],
      catalogGenres: [
        { $project: { genres: { $setUnion: [
          { $cond: [{ $isArray: "$universe.genres" }, "$universe.genres", []] },
          [{ $ifNull: ["$universe.genre", null] }],
        ] } } },
        { $unwind: "$genres" }, { $match: { genres: { $type: "string", $ne: "" } } },
        { $group: { _id: "$genres", count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } },
        { $limit: 50 }, { $project: { _id: 0, genre: "$_id", count: 1 } },
      ],
    } : {}),
  } }]);
  const works = await Work.populate(result.items, { path: "user", select: "_id kullaniciAdi avatarUrl" });
  const total = result.total[0]?.count || 0;
  return {
    items: works.map(w => ({ ...serializePublicWorkCard(w, w.publicChapters.map(ch => ch._id)),
      firstPublishedAt: w.catalogPublishedAt, lastPublishedUpdateAt: w.catalogUpdatedAt })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    ...(useCatalog ? { catalog: catalogPresentation(result.catalogTotal[0]?.count || 0, result.catalogGenres) } : {}),
  };
}

export function writerCard(user, viewerId) {
  return { _id: user._id, kullaniciAdi: user.kullaniciAdi, avatarUrl: user.avatarUrl || "",
    bio: user.bio || "", followerCount: user.followers?.length || 0,
    isFollowedByMe: !!viewerId && (user.followers || []).some(id => String(id) === String(viewerId)) };
}
export async function discoverWriters(viewerId) {
  const logs = await Log.aggregate([
    { $match: { visibility: "public", ...visibleJournal } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $lookup: { from: User.collection.name, localField: "author", foreignField: "_id", as: "account",
      pipeline: [{ $match: humanAccounts }, { $project: { kullaniciAdi: 1, avatarUrl: 1, bio: 1, followers: 1 } }] } },
    { $unwind: "$account" }, { $limit: 20 },
    { $project: { account: 1 } },
  ]);
  const users = new Map();
  for (const { account } of logs) users.set(String(account._id), account);
  return [...users.values()].slice(0, 5).map(user => writerCard(user, viewerId));
}
