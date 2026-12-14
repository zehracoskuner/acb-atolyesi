import { Router } from "express";
import mongoose from "mongoose";
import { CHARACTER_ACCOUNT, humanAccounts } from "../config/accountTypes.js";
import CharacterApplication from "../models/CharacterApplication.js";
import CharacterProfile from "../models/CharacterProfile.js";
import Subscription from "../models/Subscription.js";
import SubscriptionPlan from "../models/SubscriptionPlan.js";
import User from "../models/User.js";
import Work from "../models/Work.js";
import Log from "../models/Log.js";
import { resolveMentions } from "../services/mentions.js";
import uploadOrigin from "../middlewares/uploadOrigin.js";
import { imageUpload } from "../middlewares/imageUpload.js";
import { uploadLimiter, uploadUserLimiter } from "../middlewares/rateLimiter.js";
import { imagePermission, publishImage, registerImage } from "../services/imageAssets.js";
import {
  createCharacterPlan, createPilotCharacter, grantFreeCharacterAccess, reviewCharacterApplication,
  renameLegacyCharacter, setCharacterActivity, setCharacterUsername, updateCharacterPlan, updateCharacterProfile,
} from "../services/characterAccounts.js";
import { listPage, literalRegex, searchText } from "../services/discovery.js";
import { characterDuplicateError } from "../services/characterDuplicateError.js";
import { CharacterAiJob, CharacterAiUsage, CharacterMemory } from "../models/CharacterAi.js";
import { prepareCharacterAi, readCharacterBudget, updateCharacterBudget } from "../services/characterAi/budget.js";
import { characterAiSettings } from "../services/characterAi/settings.js";
import { requestCharacterAnalysis, retryCharacterAnalysis } from "../services/characterAi/worker.js";

const router = Router();
const authorFields = "kullaniciAdi";
const workFields = "title status";
const planFields = "code name kind enabled visibility activeCharacterLimit aiUsageLimit";
const applicationFields = "characterName status work author createdAt";
const invalid = message => Object.assign(new Error(message), { status: 400 });

function action(handler, status = 200) {
  return async (req, res, next) => {
    try {
      res.status(status).json(await handler(req));
    } catch (error) {
      if (error.code === 11000) {
        console.error("Character management duplicate key", { keyPattern: error.keyPattern, index: error.message?.match(/index: ([^ ]+)/)?.[1] });
        return res.status(409).json(characterDuplicateError(error));
      }
      if (error.name === "ValidationError" || error.name === "CastError") {
        return res.status(400).json({ message: "Alanları, uzunlukları ve kota değerlerini kontrol edin." });
      }
      if (error.status) return res.status(error.status).json({ message: error.message, code: error.code });
      next(error);
    }
  };
}

async function pageOf(model, filter, query, fields, populate = [], sort = { createdAt: -1, _id: -1 }) {
  const { page, limit } = listPage(query);
  const [items, total] = await Promise.all([
    model.find(filter).select(fields).populate(populate).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
    model.countDocuments(filter),
  ]);
  return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

function planInput(body = {}, creating = false) {
  const { code, kind, name, enabled, visibility, activeCharacterLimit, aiUsageLimit } = body;
  if (typeof name !== "string" || !name.trim() || typeof enabled !== "boolean" ||
      !["public", "private"].includes(visibility) ||
      ![activeCharacterLimit, aiUsageLimit].every(value => Number.isSafeInteger(value) && value >= 0) ||
      (creating && (typeof code !== "string" || !["free", "paid"].includes(kind)))) {
    throw invalid("Paket adını, görünürlüğü ve kota değerlerini kontrol edin.");
  }
  return { name, enabled, visibility, activeCharacterLimit, aiUsageLimit, ...(creating ? { code, kind } : {}) };
}

function dateInput(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw invalid("Geçerli bir tarih seçin.");
  }
  const date = new Date(value);
  if (!Number.isFinite(+date) || date.toISOString() !== value) throw invalid("Geçerli bir tarih seçin.");
  return date;
}

router.get("/profiles", action(req => pageOf(CharacterProfile, {}, req.query,
  "user author work characterName displayName status aiState activationSource subscription", [
    { path: "user", select: "kullaniciAdi bio avatarUrl bannerImage" }, { path: "author", select: authorFields },
    { path: "work", select: workFields }, { path: "subscription", select: "status startsAt endsAt" },
  ])));

router.get("/ai/budget", action(async () => {
  const budget = await readCharacterBudget();
  const { enabled, ids } = characterAiSettings();
  const pilots = await CharacterProfile.find({ user: { $in: ids }, activationSource: "admin_pilot" })
    .select("user characterName displayName status aiState").sort({ characterName: 1 }).lean();
  const analyzed = new Set((await CharacterMemory.distinct("profile", { profile: { $in: pilots.map(pilot => pilot._id) }, task: "initial" })).map(String));
  return { ...budget, enabled, pilots: pilots.map(pilot => ({ ...pilot, analyzed: analyzed.has(String(pilot._id)) })) };
}));
router.patch("/ai/budget", action(req => updateCharacterBudget(req.user.id, req.body)));
router.post("/ai/profiles/:userId/analysis", action(req => requestCharacterAnalysis(req.params.userId, req.user.id), 202));
router.post("/ai/jobs/:id/retry", action(req => retryCharacterAnalysis(req.params.id, req.user.id), 202));
router.get("/ai/jobs", action(async req => {
  await prepareCharacterAi();
  return pageOf(CharacterAiJob, {}, req.query, "profile task state attempt outcome createdAt", [{ path: "profile", select: "characterName displayName" }]);
}));
router.get("/ai/usage", action(async req => {
  await prepareCharacterAi();
  return pageOf(CharacterAiUsage, {}, req.query, "profile task model status costMicros reservedMicros inputTokens outputTokens thinkingTokens cachedTokens errorCode createdAt",
    [{ path: "profile", select: "characterName displayName" }]);
}));

router.patch("/profiles/:userId/activity", action(async req => {
  const profile = await setCharacterActivity(req.user.id, req.params.userId, req.body?.status);
  return { user: profile.user, status: profile.status };
}));
router.post("/profiles/:userId/rename-legacy", action(async req => ({
  username: await renameLegacyCharacter(req.user.id, req.params.userId),
})));
router.patch("/profiles/:userId/username", action(async req => ({
  username: await setCharacterUsername(req.user.id, req.params.userId, req.body?.username),
})));
router.patch("/profiles/:userId", action(req => updateCharacterProfile(req.user.id, req.params.userId, req.body || {})));

const missing = message => Object.assign(new Error(message), { status: 404 });
async function managedCharacter(id) {
  if (!mongoose.isObjectIdOrHexString(id)) throw invalid("Geçersiz karakter kimliği.");
  if (!await CharacterProfile.exists({ user: id }) || !await User.exists({ _id: id, accountType: CHARACTER_ACCOUNT })) {
    throw missing("Karakter hesabı bulunamadı.");
  }
  return { _id: id, accountType: CHARACTER_ACCOUNT };
}

const profileMedia = {
  avatar: ["avatarUrl", "removedAvatarCase"],
  banner: ["bannerImage", "removedBannerCase"],
};
function mediaFields(kind) {
  if (kind !== "avatar" && kind !== "banner") throw invalid("Geçersiz profil görseli.");
  return profileMedia[kind];
}
router.post("/profiles/:userId/media/:kind", uploadLimiter, uploadOrigin, imagePermission, uploadUserLimiter,
  imageUpload("file", ["jpeg", "png", "webp"], { maxBytes: 3 * 1024 * 1024, fitToLimit: true }), action(async req => {
    const [field, marker] = mediaFields(req.params.kind);
    const filter = await managedCharacter(req.params.userId);
    const output = await publishImage(req.file.buffer);
    const asset = await registerImage(filter._id, req.file, output, { attach: async (image, session) => {
      const updated = await User.updateOne(filter, { $set: { [field]: image.url, [marker]: "" } }, { session });
      if (!updated.matchedCount) throw missing("Karakter hesabı bulunamadı.");
    } });
    return { url: asset.url };
  }, 201));
router.delete("/profiles/:userId/media/:kind", action(async req => {
  const [field, marker] = mediaFields(req.params.kind);
  const filter = await managedCharacter(req.params.userId);
  await User.updateOne(filter, { $set: { [field]: "", [marker]: "" } });
  return { url: "" };
}));

router.get("/profiles/:userId/logs", action(async req => {
  const { _id } = await managedCharacter(req.params.userId);
  return pageOf(Log, { author: _id }, req.query, "content visibility createdAt");
}));
router.patch("/profiles/:userId/logs/:logId", action(async req => {
  const { _id } = await managedCharacter(req.params.userId);
  const { logId } = req.params;
  if (!mongoose.isObjectIdOrHexString(logId)) throw invalid("Geçersiz günlük kimliği.");
  const { content, visibility } = req.body || {};
  if (!["public", "followers", "private"].includes(visibility) ||
      (content !== undefined && (typeof content !== "string" || !content.trim() || content.trim().length > 800))) {
    throw invalid("Günlük metnini ve görünürlüğünü kontrol edin.");
  }
  const changes = content === undefined ? { visibility } : {
    content: content.trim(), visibility, mentions: await resolveMentions(content.trim()),
  };
  const item = await Log.findOneAndUpdate({ _id: logId, author: _id }, { $set: changes },
    { new: true, runValidators: true }).select("content visibility createdAt").lean();
  if (!item) throw missing("Günlük bulunamadı.");
  return { item };
}));
router.delete("/profiles/:userId", action(async req => {
  await setCharacterActivity(req.user.id, req.params.userId, "archived");
  return { status: "archived" };
}));

router.get("/pilot-works", action(req => pageOf(Work, {
  user: req.user.id, status: "published", ...(searchText(req.query.q) ? { title: literalRegex(req.query.q) } : {}),
}, req.query, "title")));

router.post("/pilots", action(async req => {
  const { workId, characterName, username } = req.body || {};
  const profile = await createPilotCharacter(req.user.id, { workId, characterName, username });
  return { user: profile.user, status: profile.status };
}, 201));

router.get("/applications", action(req => {
  const { status } = req.query;
  if (status !== undefined && !["pending", "approved", "rejected", "withdrawn"].includes(status)) {
    throw invalid("Geçersiz başvuru durumu.");
  }
  return pageOf(CharacterApplication, status ? { status } : {}, req.query, applicationFields, [
    { path: "author", select: authorFields }, { path: "work", select: workFields },
  ], status === "pending" ? { createdAt: 1, _id: 1 } : undefined);
}));

router.get("/applications/:id", action(async req => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw invalid("Geçersiz başvuru kimliği.");
  const item = await CharacterApplication.findById(req.params.id)
    .select(`${applicationFields} updatedAt username avatarAsset bannerAsset authorConsentAt consentWithdrawnAt reviewedBy reviewedAt reviewNote characterUser`)
    .populate("author reviewedBy", authorFields).populate("characterUser", "kullaniciAdi avatarUrl bannerImage")
    .populate("work", workFields).lean();
  if (!item) throw Object.assign(new Error("Başvuru bulunamadı."), { status: 404 });
  return { item };
}));

router.post("/applications/:id/review", action(async req => {
  const { decision, note, expectedUpdatedAt } = req.body || {};
  const application = await reviewCharacterApplication(req.user.id, req.params.id, { decision, note, expectedUpdatedAt });
  return { id: application._id, status: application.status };
}));

router.get("/plans", action(req => {
  const filter = req.query.forGrant === "1" ? { kind: "free", enabled: true } : {};
  if (searchText(req.query.q)) filter.name = literalRegex(req.query.q);
  return pageOf(SubscriptionPlan, filter, req.query, planFields);
}));
router.post("/plans", action(async req => ({ item: await createCharacterPlan(req.user.id, planInput(req.body, true)) }), 201));
router.patch("/plans/:id", action(async req => ({ item: await updateCharacterPlan(req.user.id, req.params.id, planInput(req.body)) })));

router.get("/authors", action(req => {
  const term = searchText(req.query.q);
  if (term.length < 2) return { items: [], pagination: { totalPages: 0 } };
  const regex = literalRegex(term);
  return pageOf(User, { ...humanAccounts, role: { $ne: "banned" }, $or: [{ kullaniciAdi: regex }, { email: regex }] },
    req.query, "kullaniciAdi email", [], { kullaniciAdi: 1, _id: 1 });
}));

router.get("/grants", action(req => pageOf(Subscription, { source: "admin_grant" }, req.query,
  "author plan status startsAt endsAt activeCharacterLimit aiUsageLimit aiUsageUsed", [
    { path: "author", select: "kullaniciAdi email" }, { path: "plan", select: "name enabled" },
  ])));

router.put("/grants/:authorId", action(async req => {
  const { planId, startsAt: start, endsAt: end } = req.body || {};
  const startsAt = start === undefined ? undefined : dateInput(start);
  const endsAt = dateInput(end);
  if (startsAt && startsAt >= endsAt) throw invalid("Bitiş tarihi başlangıçtan sonra olmalı.");
  const grant = await grantFreeCharacterAccess(req.user.id, { authorId: req.params.authorId, planId, startsAt, endsAt });
  return { id: grant._id };
}));

export default router;
