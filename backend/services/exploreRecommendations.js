import mongoose from "mongoose";
import User from "../models/User.js";
import Work from "../models/Work.js";
import ReadingProgress from "../models/ReadingProgress.js";
import Library from "../models/Library.js";
import ReadingList from "../models/ReadingList.js";
import Like from "../models/Likes.js";
import Comment from "../models/Comment.js";
import { humanAccounts } from "../config/accountTypes.js";
import { explorePolicy } from "../config/explore.js";
import { publishedWorkStages } from "./discovery.js";
import { readerContext } from "./matureAccess.js";

const day = 86400000;
const key = value => String(value);
const objectId = value => new mongoose.Types.ObjectId(value);

function workFeatures(work, policy) {
  const normalized = (values, prefix) => (Array.isArray(values) ? values : [])
    .filter(value => typeof value === "string" && value.trim())
    .map(value => `${prefix}:${value.trim().normalize("NFC").toLocaleLowerCase("tr-TR")}`);
  return [...new Set([
    ...normalized(work.universe?.genres, "genre"),
    ...normalized([work.universe?.genre], "genre"),
    ...(policy.features.advancedMetadata ? [
      ...normalized(work.tags, "tag"), ...normalized(work.universe?.tags, "tag"),
    ] : []),
  ])];
}

function ageWeight(at, now, halfLifeDays) {
  const time = Number(new Date(at));
  return Number.isFinite(time) && time > 0 ? .5 ** (Math.max(0, now - time) / (halfLifeDays * day)) : 0;
}

export function buildExplorePreference(works, interactions, policy = explorePolicy(), now = Date.now()) {
  const { weights, halfLifeDays, minWorks, minWeight, maxWorkWeight } = policy.signals;
  const eligible = new Map(works.map(work => [key(work._id), work]));
  const byWork = new Map();

  for (const signal of interactions) {
    const workId = key(signal.work);
    const work = eligible.get(workId);
    if (!work || !Object.hasOwn(weights, signal.kind) ||
        (signal.chapter && !work.publicChapters?.some(chapter => key(chapter._id) === key(signal.chapter)))) continue;
    const strength = weights[signal.kind] * ageWeight(signal.at, now, halfLifeDays);
    const sources = byWork.get(workId) ?? new Map();
    sources.set(signal.kind, Math.max(sources.get(signal.kind) ?? 0, strength));
    byWork.set(workId, sources);
  }

  const interests = new Map();
  const interactedWorkIds = new Set();
  let totalWeight = 0;
  for (const [id, sources] of byWork) {
    // A recent reading milestone represents the same reading as partial progress.
    const reading = Math.max(sources.get("reading") ?? 0, sources.get("completion") ?? 0);
    const positive = reading + (sources.get("saved") ?? 0) + (sources.get("listed") ?? 0) + (sources.get("liked") ?? 0);
    if (positive < .25) continue;
    const strength = Math.min(maxWorkWeight, positive + (sources.get("commented") ?? 0));
    const features = workFeatures(eligible.get(id), policy);
    for (const feature of features) interests.set(feature, (interests.get(feature) ?? 0) + strength / features.length);
    interactedWorkIds.add(id);
    totalWeight += strength;
  }
  if (interactedWorkIds.size < minWorks || totalWeight < minWeight || !interests.size) return null;
  return { interests, interactedWorkIds };
}

async function activeViewer(viewer) {
  if (!mongoose.isObjectIdOrHexString(viewer?.id)) return null;
  const account = await User.findOne({ _id: viewer.id, ...humanAccounts, role: { $ne: "banned" } })
    .select("birthYear +blockedCharacters").lean();
  return account ? { id: account._id, birthYear: account.birthYear, blockedCharacters: account.blockedCharacters } : null;
}

async function eligibleWorks(viewer, ids) {
  if (!ids.length) return [];
  return readerContext.run(viewer, () => Work.aggregate([
    ...publishedWorkStages({ _id: { $in: ids }, user: { $ne: viewer.id } }, viewer),
    { $project: { user: 1, "universe.genres": 1, "universe.genre": 1, "universe.tags": 1, tags: 1, publicChapters: 1 } },
  ]).exec());
}

async function readInteractions(user, after, limit) {
  const listSignals = ReadingList.aggregate([
    { $match: { owner: user } }, { $project: { "works.work": 1, "works.addedAt": 1 } }, { $unwind: "$works" },
    { $match: { "works.addedAt": { $gt: after } } },
    { $group: { _id: "$works.work", at: { $max: "$works.addedAt" } } },
    { $sort: { at: -1, _id: -1 } }, { $limit: limit },
  ]);
  const positions = ReadingProgress.aggregate([
    { $match: { user, clearedAt: { $exists: false }, updatedAt: { $gt: after }, scrollPosition: { $gte: 25 } } },
    { $sort: { updatedAt: -1, _id: -1 } }, { $limit: limit },
    { $project: { story: 1, chapter: 1, scrollPosition: 1, updatedAt: 1 } },
  ]);
  const positive = { user, createdAt: { $gt: after } };
  const byDate = { createdAt: -1, _id: -1 };
  const [progress, saved, liked, listed, comments] = await Promise.all([
    positions,
    Library.find(positive).sort(byDate).limit(limit).select("work createdAt").lean(),
    Like.find(positive).sort(byDate).limit(limit).select("work createdAt").lean(),
    listSignals,
    Comment.find({ author: user, status: "published", isDeleted: { $ne: true }, createdAt: { $gt: after } })
      .sort(byDate).limit(limit).select("work chapter createdAt").lean(),
  ]);
  return [
    ...progress.filter(row => row.chapter).map(row => ({ work: row.story, chapter: row.chapter,
      kind: row.scrollPosition === 100 ? "completion" : "reading", at: row.updatedAt })),
    ...saved.map(row => ({ work: row.work, kind: "saved", at: row.createdAt })),
    ...liked.map(row => ({ work: row.work, kind: "liked", at: row.createdAt })),
    ...listed.map(row => ({ work: row._id, kind: "listed", at: row.at })),
    ...comments.map(row => ({ work: row.work, chapter: row.chapter, kind: "commented", at: row.createdAt })),
  ];
}

// Internal prototype. A future account setting supplies consent and its last reset timestamp.
export async function readExplorePreference({ viewer, catalogSize, enabled, resetAt = 0,
  policy = explorePolicy(), now = Date.now() } = {}) {
  if (!policy.features.personalized || enabled !== true || !(catalogSize >= policy.thresholds.recommendations)) return null;
  const account = await activeViewer(viewer);
  if (!account) return null;
  const after = new Date(Math.max(Number(resetAt) || 0, now - policy.signals.halfLifeDays * 4 * day));
  const signals = await readInteractions(account.id, after, policy.signals.maxSourceRecords);
  const ids = [...new Set(signals.map(signal => key(signal.work)).filter(id => mongoose.isObjectIdOrHexString(id)))].map(objectId);
  const works = await eligibleWorks(account, ids);
  const preference = buildExplorePreference(works, signals, policy, now);
  return preference ? { ...preference, accountId: key(account.id), resetAt: Number(resetAt) || 0 } : null;
}

// Recheck identifiers from any future candidate cache before scoring or returning them.
export async function rankEligibleExploreWorks({ viewer, candidateIds, preference, enabled, resetAt = 0,
  policy = explorePolicy(), limit = 12, now = Date.now() }) {
  if (!policy.features.personalized || enabled !== true || !preference ||
      preference.resetAt !== (Number(resetAt) || 0) || !Array.isArray(candidateIds)) return [];
  const account = await activeViewer(viewer);
  if (!account || preference.accountId !== key(account.id)) return [];
  const ids = [...new Set(candidateIds.slice(0, 200).filter(id => mongoose.isObjectIdOrHexString(id)).map(key))]
    .filter(id => !preference.interactedWorkIds.has(id)).map(objectId);
  const works = await eligibleWorks(account, ids);
  const scored = works.map(work => {
    const features = workFeatures(work, policy);
    const match = features.reduce((sum, feature) => sum + (preference.interests.get(feature) ?? 0), 0);
    const publishedAt = Math.min(...work.publicChapters.map(chapter => Number(new Date(chapter.publishedAt)) || Infinity));
    const freshness = ageWeight(publishedAt, now, 30);
    return { work, score: match / Math.max(1, features.length) + freshness * .35 };
  }).sort((a, b) => b.score - a.score || key(a.work._id).localeCompare(key(b.work._id)));
  const authors = new Map(), genres = new Map(), recommended = [];
  const primaryGenre = work => work.universe?.genres?.[0] || work.universe?.genre;
  const diverse = new Set(works.map(primaryGenre).filter(Boolean)).size >= policy.diversity.minGenres;
  const target = Math.max(1, Math.min(20, Math.floor(Number(limit) || 12)));
  for (const { work } of scored) {
    const author = key(work.user);
    const genre = primaryGenre(work);
    if ((authors.get(author) ?? 0) >= policy.diversity.maxPerAuthor ||
        (diverse && genre && (genres.get(genre) ?? 0) >= policy.diversity.maxPerGenre)) continue;
    authors.set(author, (authors.get(author) ?? 0) + 1);
    if (genre) genres.set(genre, (genres.get(genre) ?? 0) + 1);
    recommended.push(key(work._id));
    if (recommended.length === target) break;
  }
  return recommended;
}
