import { Router } from "express";
import mongoose from "mongoose";
import CharacterApplication from "../models/CharacterApplication.js";
import CharacterProfile from "../models/CharacterProfile.js";
import Work from "../models/Work.js";
import ensureAuth from "../middlewares/ensureAuth.js";
import uploadOrigin from "../middlewares/uploadOrigin.js";
import { imageUpload } from "../middlewares/imageUpload.js";
import { characterUsernameLimiter, uploadLimiter, uploadUserLimiter, writeLimiter } from "../middlewares/rateLimiter.js";
import { imagePermission } from "../services/imageAssets.js";
import { readPendingCharacterImage, stageCharacterImage } from "../services/characterApplicationImages.js";
import { characterEntitlements, characterUsernameAvailability, editCharacterApplication, submitCharacterApplication, withdrawCharacterApplication } from "../services/characterAccounts.js";
import { listPage } from "../services/discovery.js";
import { characterDuplicateError } from "../services/characterDuplicateError.js";

const router = Router();
router.use(ensureAuth);
const wrap = handler => async (req, res, next) => {
  try { await handler(req, res); }
  catch (error) {
    if (error.code === 11000) {
      console.error("Character application duplicate key", { keyPattern: error.keyPattern, index: error.message?.match(/index: ([^ ]+)/)?.[1] });
      return res.status(409).json(characterDuplicateError(error));
    }
    if (error.name === "ValidationError") return res.status(400).json({ message: "Başvuru alanlarını kontrol edin." });
    if (error.status) return res.status(error.status).json({ message: error.message, code: error.code });
    next(error);
  }
};
const shape = "work characterName username avatarAsset bannerAsset status reviewNote characterUser createdAt";

router.get("/entitlements", wrap(async (req, res) => res.json(await characterEntitlements(req.user.id))));
router.get("/username-availability", characterUsernameLimiter, wrap(async (req, res) => {
  const { username, applicationId } = req.query;
  const value = typeof username === "string" ? username.trim().toLowerCase() : username;
  res.set("Cache-Control", "no-store").json(await characterUsernameAvailability(req.user.id, value, applicationId));
}));
router.get("/works", wrap(async (req, res) => {
  const { page, limit } = listPage(req.query, 30);
  const filter = { user: req.user.id, status: "published" };
  const items = await Work.find(filter).select("title").sort({ title: 1, _id: 1 }).skip((page - 1) * limit).limit(limit + 1).lean();
  res.json({ items: items.slice(0, limit), hasMore: items.length > limit });
}));
router.get("/", wrap(async (req, res) => {
  const { page, limit } = listPage(req.query);
  const rows = await CharacterApplication.find({ author: req.user.id }).select(shape).populate("work", "title")
    .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit + 1).lean();
  const items = rows.slice(0, limit);
  const users = items.filter(item => item.characterUser).map(item => item.characterUser);
  const profiles = users.length ? await CharacterProfile.find({ user: { $in: users }, author: req.user.id })
    .select("user status aiState -_id").lean() : [];
  const byUser = new Map(profiles.map(({ user, status, aiState }) => [String(user), { status, aiState }]));
  res.json({ items: items.map(item => ({ ...item, characterProfile: byUser.get(String(item.characterUser)) })),
    hasMore: rows.length > limit });
}));
router.post("/images/:kind", uploadLimiter, uploadOrigin, imagePermission, uploadUserLimiter, (req, res, next) => {
  if (!["avatar", "banner"].includes(req.params.kind)) return res.status(400).json({ message: "Geçersiz görsel türü." });
  next();
}, imageUpload("file", ["jpeg", "png", "webp"], { maxBytes: 3 * 1024 * 1024, fitToLimit: true }), wrap(async (req, res) => {
  const asset = await stageCharacterImage(req.user.id, req.params.kind, req.file);
  res.status(201).json({ id: asset._id });
}));
router.get("/images/:id", wrap(async (req, res) => {
  const { buffer, mime } = await readPendingCharacterImage(req.params.id, req.user);
  res.set("X-Content-Type-Options", "nosniff").type(mime).send(buffer);
}));

const fields = body => ({
  username: typeof body?.username === "string" ? body.username.trim().toLowerCase() : "",
  avatarAsset: body?.avatarAsset, bannerAsset: body?.bannerAsset,
});
router.post("/", writeLimiter, wrap(async (req, res) => {
  const { workId, characterName, authorConsent } = req.body || {};
  const item = await submitCharacterApplication(req.user.id, { workId, characterName, authorConsent, ...fields(req.body) });
  res.status(201).json({ id: item._id, status: item.status });
}));
router.patch("/:id", writeLimiter, wrap(async (req, res) => {
  const item = await editCharacterApplication(req.user.id, req.params.id, fields(req.body));
  res.json({ id: item._id, status: item.status });
}));
router.post("/:id/withdraw", writeLimiter, wrap(async (req, res) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) return res.status(400).json({ message: "Geçersiz başvuru kimliği." });
  const item = await withdrawCharacterApplication(req.user.id, req.params.id);
  res.json({ id: item._id, status: item.status });
}));

export default router;
