import { createHash, randomBytes, randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import { once } from "node:events";
import { Writable } from "node:stream";
import { v2 as cloudinary } from "cloudinary";
import sharp from "sharp";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { newTermsAcceptance, TERMS_VERSION } from "../config/terms.js";
import cookieOrigin from "../middlewares/cookieOrigin.js";
import ensureAuth from "../middlewares/ensureAuth.js";
import requireRole from "../middlewares/requireRole.js";
import AuthSession from "../models/AuthSession.js";
import CharacterApplication from "../models/CharacterApplication.js";
import CharacterProfile from "../models/CharacterProfile.js";
import Comment from "../models/Comment.js";
import EmailChange from "../models/EmailChange.js";
import ImageAsset from "../models/ImageAsset.js";
import Log from "../models/Log.js";
import LogComment from "../models/LogComment.js";
import Report from "../models/Report.js";
import Notification from "../models/Notification.js";
import Subscription from "../models/Subscription.js";
import SubscriptionPlan from "../models/SubscriptionPlan.js";
import User from "../models/User.js";
import Work from "../models/Work.js";
import adminRouter from "../routes/admin.js";
import authRouter from "../routes/auth.js";
import emailChangeRouter from "../routes/emailChange.js";
import profileRouter from "../routes/profile.js";
import publicRouter from "../routes/public.js";
import searchRouter from "../routes/search.js";
import worksRouter from "../routes/works.js";
import logsRouter from "../routes/log.js";
import feedRouter from "../routes/feed.js";
import commentsRouter from "../routes/comments.js";
import notificationsRouter from "../routes/notifications.js";
import reportsRouter from "../routes/reports.js";
import characterApplicationsRouter from "../routes/characterApplications.js";
import { createNativeSession, createWebSession, hashSession, passwordFingerprint } from "../services/authSession.js";
import {
  consumeCharacterAiQuota, createCharacterPlan, createPilotCharacter, grantFreeCharacterAccess,
  reviewCharacterApplication, setCharacterActivity, submitCharacterApplication, withdrawCharacterApplication,
} from "../services/characterAccounts.js";
import { sendPasswordResetEmail, sendVerificationEmail } from "../services/emailService.js";
import { changeWorkLike } from "../services/likes.js";
import { notifyNewLog } from "../services/activityNotifications.js";
import { discoverWriters } from "../services/discovery.js";
import { verifyMobileEmail } from "../services/mobile.js";
import { prepareCharacterAccountIndexes } from "../services/prepareCharacterAccountIndexes.js";
import { sweepCharacterImages } from "../services/characterApplicationImages.js";
import { prepareUploadRateLimits } from "../services/uploadRateStore.js";
import { confirmGoogleLinkPassword, googleUpsert, linkGoogleIdentity } from "../utils/googleUpsert.js";

vi.mock("../services/emailService.js", async importOriginal => ({
  ...await importOriginal(),
  sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined),
  sendVerificationEmail: vi.fn().mockResolvedValue("test-mail"),
  sendMail: vi.fn().mockResolvedValue(undefined),
  sendStaffMail: vi.fn().mockResolvedValue(undefined),
  sendAdminMail: vi.fn().mockResolvedValue(undefined),
}));

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const dbName = `character_accounts_${randomUUID().replaceAll("-", "")}`;
const future = () => new Date(Date.now() + 60_000);
const hash = value => createHash("sha256").update(value).digest("hex");
const password = "test-password";
const management = "/admin/characters-online";
const avatarUrl = "https://images.example.test/ada.png";
const characterImageLimit = 3 * 1024 * 1024;
let server, base, author, admin, work, pilotWork, plan, passwordHash;

function noisyJpeg(width, height, quality, orientation = 1) {
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 2463534242;
  for (let index = 0; index < pixels.length; index++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels[index] = seed;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).withMetadata({ orientation }).jpeg({ quality }).toBuffer();
}

async function request(path, { method = "GET", body, token, cookie = false } = {}) {
  const response = await fetch(base + path, {
    method, redirect: "manual",
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? cookie ? { Cookie: `token=${token}` } : { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const data = response.headers.get("content-type")?.startsWith("application/json") ? await response.json() : await response.text();
  return { status: response.status, data, headers: response.headers };
}

async function grant(authorId = author._id, options = {}) {
  return grantFreeCharacterAccess(admin._id, { authorId, planId: plan._id, endsAt: future(), ...options });
}

const submit = (characterName = "Ada") => submitCharacterApplication(author._id,
  { workId: work._id, characterName, authorConsent: true });
const approve = (application, display = {}) => reviewCharacterApplication(admin._id, application._id, { decision: "approved", ...display });

async function provision() {
  await grant();
  await ImageAsset.create({ owner: author._id, url: avatarUrl });
  return (await approve(await submit(), { bio: "Denizde yaşıyorum.", avatarUrl })).characterUser;
}

async function corruptedCharacter() {
  const id = await provision();
  const credential = randomBytes(32).toString("hex");
  const fields = {
    role: "admin", email: "character@example.test", sifreHash: passwordHash, googleId: "character-google-id",
    emailVerified: true, profileComplete: true, birthYear: 1990, ...newTermsAcceptance(),
    emailVerifyToken: credential, emailVerifyExpires: future(), passwordResetToken: credential, passwordResetExpires: future(),
    passwordResetOtp: "123456", passwordResetOtpExpires: future(),
  };
  // Simulate imported corrupt data to exercise the auth boundary independently of schema validation.
  await User.collection.updateOne({ _id: id }, { $set: fields });
  return { _id: id, accountType: "character", ...fields };
}

describe.skipIf(!uri)("character accounts with an isolated replica set", () => {
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri || "")) {
      throw new Error("Run with the isolated loopback replica set from test:all.");
    }
    vi.stubEnv("JWT_SECRET", randomBytes(32).toString("hex"));
    await mongoose.connect(uri, { dbName });
    await User.init();
    await User.collection.createIndex({ email: 1 }, { unique: true, name: "email_1" });
    await prepareCharacterAccountIndexes();
    await prepareUploadRateLimits();
    passwordHash = await bcrypt.hash(password, 4);
    const app = express();
    app.use(cookieParser(), express.json());
    app.use("/auth", authRouter);
    app.use("/user", emailChangeRouter);
    app.use("/public", publicRouter);
    app.use("/profile", profileRouter);
    app.use("/search", searchRouter);
    app.use("/works", worksRouter);
    app.use("/logs", logsRouter);
    app.use("/feed", feedRouter);
    app.use("/comments", commentsRouter);
    app.use("/notifications", notificationsRouter);
    app.use("/reports", reportsRouter);
    app.use("/character-applications", characterApplicationsRouter);
    app.use(management, cookieOrigin);
    app.use("/admin", ensureAuth, requireRole("admin"), adminRouter);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    await Promise.all([AuthSession, CharacterApplication, CharacterProfile, Comment, EmailChange, ImageAsset, Log, LogComment, Report,
      Notification, Subscription, SubscriptionPlan, User, Work].map(model => model.deleteMany({})));
    admin = await User.create({ email: "admin@example.test", kullaniciAdi: "admin", role: "admin", birthYear: 1980, ...newTermsAcceptance() });
    author = await User.create({ email: "author@example.test", kullaniciAdi: "author", emailVerified: true,
      sifreHash: passwordHash, birthYear: 1990, ...newTermsAcceptance() });
    work = await Work.create({ user: author._id, status: "published" });
    pilotWork = await Work.create({ user: admin._id, status: "published" });
    plan = await createCharacterPlan(admin._id, { code: "free", name: "Free", kind: "free", activeCharacterLimit: 1, aiUsageLimit: 3 });
  });

  it("allows only admins to read and edit the character AI budget, independently of package limits", async () => {
    const token = await createNativeSession(admin);
    const member = await createNativeSession(author);
    const path = `${management}/ai/budget`;
    const setBudget = (actor, limitCents, bufferCents) => request(path, { token: actor, method: "PATCH", body: { limitCents, bufferCents } });
    expect((await request(path, { token: member })).status).toBe(403);
    expect((await setBudget(member, 900, 100)).status).toBe(403);
    expect((await request(path, { token })).data).toMatchObject({ limitCents: 500, bufferCents: 50 });
    expect((await setBudget(token, 90, 100)).status).toBe(400);
    expect((await setBudget(token, 750, 60)).data).toMatchObject({ limitCents: 750, bufferCents: 60 });
    expect((await request(path, { token })).data).toMatchObject({ limitCents: 750, bufferCents: 60 });
    expect((await request(`${management}/plans`, { token })).data.items[0].aiUsageLimit).toBe(3);
  });

  it("lets only admins choose, rename, archive and restore a character profile without changing its identity", async () => {
    const token = await createNativeSession(admin);
    const member = await createNativeSession(author);
    await grant(admin._id);
    const created = await request(management + "/pilots", { token, method: "POST",
      body: { workId: pilotWork._id, characterName: "Kevin Wylde", username: "kevin_wylde" } });
    expect(created.status).toBe(201);
    const id = created.data.user;
    const profile = `${management}/profiles/${id}`;
    expect((await request("/public/profile/kevin_wylde")).data.user._id).toBe(id);
    const rename = (auth, username, path = profile) => request(path + "/username", { token: auth, method: "PATCH", body: { username } });
    expect((await rename(member, "kevin")).status).toBe(403);
    expect((await rename(token, "author")).status).toBe(409);
    expect((await rename(token, "human_changed", `${management}/profiles/${author._id}`)).status).toBe(404);
    expect((await rename(token, "kevin")).data.username).toBe("kevin");
    expect((await request("/public/profile/kevin")).data.user._id).toBe(id);
    await Log.create({ author: id, content: "Korunan günlük" });
    expect((await request(profile, { token: member, method: "DELETE" })).status).toBe(403);
    expect((await request(profile, { token, method: "DELETE" })).data.status).toBe("archived");
    expect((await request("/public/profile/kevin")).status).toBe(404);
    expect((await request(`/profile/${id}`)).status).toBe(404);
    expect((await request("/public/characters-online")).data.items).toEqual([]);
    expect((await request("/public/characters-online/logs")).data.items).toEqual([]);
    expect(await Log.countDocuments({ author: id })).toBe(1);
    expect((await request(profile + "/activity", { token, method: "PATCH", body: { status: "paused" } })).data.status).toBe("paused");
    expect((await request("/public/profile/kevin")).data.user._id).toBe(id);
  });

  it("edits character profile fields, media and journal visibility through admin routes", async () => {
    const id = await provision();
    const token = await createNativeSession(admin);
    const member = await createNativeSession(author);
    const path = `${management}/profiles/${id}`;
    const body = { username: "ada_updated", displayName: "Ada Deniz", bio: "Karakter biyografisi." };
    expect((await request(path, { token: member, method: "PATCH", body })).status).toBe(403);
    expect((await request(path, { token, method: "PATCH", body })).status).toBe(200);
    expect((await request("/public/profile/ada_updated")).data.user).toMatchObject({ _id: String(id), bio: body.bio,
      fictionalCharacter: { name: body.displayName } });
    expect((await CharacterProfile.findOne({ user: id })).characterName).toBe("Ada");
    const log = await Log.create({ author: id, content: "İlk metin" });
    const other = await Log.create({ author: author._id, content: "Gerçek yazar" });
    const edit = logId => request(`${path}/logs/${logId}`, { token, method: "PATCH", body: { content: "Düzeltilen metin", visibility: "private" } });
    expect((await request(path + "/logs", { token: member })).status).toBe(403);
    expect((await edit(other._id)).status).toBe(404);
    expect((await edit(log._id)).data.item).toMatchObject({ _id: String(log._id), content: "Düzeltilen metin", visibility: "private" });
    expect((await request(`${path}/logs/${log._id}`, { token, method: "PATCH", body: { visibility: "public" } })).data.item)
      .toMatchObject({ content: "Düzeltilen metin", visibility: "public" });
    expect((await request(`${path}/logs/${log._id}`, { token, method: "PATCH", body: { visibility: "private" } })).status).toBe(200);
    expect((await request("/public/characters-online/logs")).data.items).toEqual([]);

    cloudinary.config({ cloud_name: "character-test", api_key: "test", api_secret: "test" });
    const store = new Map();
    const savedFetch = globalThis.fetch;
    const provider = vi.spyOn(cloudinary.uploader, "upload_stream").mockImplementation((options, callback) => {
      const chunks = [];
      return new Writable({
        write(chunk, _encoding, next) { chunks.push(chunk); next(); },
        final(next) {
          const key = options.public_id || "acb-covers/test-banner";
          store.set(key, Buffer.concat(chunks));
          callback(null, { public_id: key, version: 1, format: "jpg", resource_type: "image",
            type: options.type || "upload", secure_url: `https://res.cloudinary.com/character-test/image/upload/v1/${key}.jpg` });
          next();
        },
      });
    });
    const cleanup = vi.spyOn(cloudinary.uploader, "destroy").mockResolvedValue({ result: "ok" });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input, options) => {
      const url = new URL(input);
      if (url.hostname !== "res.cloudinary.com") return savedFetch(input, options);
      const key = /\/v1\/(acb-moderation-evidence\/[^/]+)\.jpg$/.exec(url.pathname)?.[1];
      return Promise.resolve(store.has(key) ? new Response(store.get(key)) : new Response(null, { status: 404 }));
    });
    try {
      const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).png().toBuffer();
      const upload = (credential, endpoint = path, bytes = png, mime = "image/png") => {
        const form = new FormData();
        form.set("file", new Blob([bytes], { type: mime }), "banner");
        return fetch(`${base}${endpoint}/media/banner`, { method: "POST", body: form, headers: { Authorization: `Bearer ${credential}` } });
      };
      expect((await upload(member)).status).toBe(403);
      expect((await upload(token, `${management}/profiles/${author._id}`)).status).toBe(404);
      for (const [bytes, mime, code] of [
        [Buffer.alloc(characterImageLimit + 1), "image/png", "IMAGE_FILE_TOO_LARGE"],
        [png, "image/gif", "IMAGE_FORMAT_UNSUPPORTED"],
        [png, "image/jpeg", "IMAGE_CONTENT_INVALID"],
        [png.subarray(0, 40), "image/png", "IMAGE_CONTENT_INVALID"],
      ]) {
        const rejected = await upload(token, path, bytes, mime);
        expect(rejected.status).toBe(400);
        expect((await rejected.json()).code).toBe(code);
      }
      expect(provider).not.toHaveBeenCalled();
      const jpeg = await noisyJpeg(3400, 2300, 45);
      expect(jpeg.length).toBeLessThan(characterImageLimit);
      expect((await sharp(jpeg).jpeg().toBuffer()).length).toBeGreaterThan(characterImageLimit);
      const response = await upload(token, path, jpeg, "image/jpeg");
      expect(response.status).toBe(201);
      const published = store.get("acb-covers/test-banner");
      expect(published.length).toBeLessThanOrEqual(characterImageLimit);
      const metadata = await sharp(published).metadata();
      expect(metadata).toMatchObject({ format: "jpeg", width: 3400, height: 2300 });
      expect(metadata.exif).toBeUndefined();
      const { url } = await response.json();
      expect((await User.findById(id)).bannerImage).toBe(url);
      expect(await ImageAsset.exists({ owner: id, url, bytes: { $exists: false } })).toBeTruthy();
      expect((await request(path + "/media/banner", { token, method: "DELETE" })).data.url).toBe("");
      expect((await User.findById(id)).bannerImage).toBe("");
    } finally { provider.mockRestore(); cleanup.mockRestore(); fetchMock.mockRestore(); }
  });

  it("reserves pending slots and usernames, and rechecks rights at approval", async () => {
    const authorToken = await createNativeSession(author);
    const adminToken = await createNativeSession(admin);
    const create = (name, username, workId = work._id) => request("/character-applications", { token: authorToken, method: "POST",
      body: { workId, characterName: name, username, authorConsent: true } });
    expect((await create("Ada Deniz", "ada_deniz")).status).toBe(409);
    await grant();
    expect((await create("Ada Deniz", "author")).data.code).toBe("USERNAME_TAKEN");
    expect((await create("Ada Deniz", "ada_deniz", pilotWork._id)).status).toBe(403);
    const results = await Promise.all([create("Ada Deniz", "ada_deniz"), create("Lale Yılmaz", "lale_yilmaz")]);
    expect(results.map(value => value.status).sort()).toEqual([201, 409]);
    const accepted = results.find(value => value.status === 201).data.id;
    const reserved = (await CharacterApplication.findById(accepted)).username;
    const availability = (username, token = authorToken, id) => {
      const query = new URLSearchParams({ username });
      if (id) query.set("applicationId", id);
      return request(`/character-applications/username-availability?${query}`, { token });
    };
    expect((await availability("new_character")).data).toEqual({ available: true });
    expect((await availability("AUTHOR")).data.available).toBe(false);
    expect((await availability("char_reserved")).data.code).toBe("INVALID_USERNAME");
    expect((await availability(reserved)).data.available).toBe(false);
    expect((await availability(reserved, authorToken, accepted)).data.available).toBe(true);
    expect((await availability(reserved, adminToken, accepted)).status).toBe(404);
    expect((await request("/character-applications/entitlements", { token: authorToken })).data).toMatchObject({ available: 0, pending: 1 });
    await Subscription.updateOne({ author: author._id }, { $set: { endsAt: new Date(Date.now() - 1000) } });
    const approval = () => request(`${management}/applications/${accepted}/review`, { token: adminToken, method: "POST", body: { decision: "approved" } });
    expect((await approval()).status).toBe(409);
    await grant();
    const reviews = await Promise.all([approval(), approval()]);
    expect(reviews.map(value => value.status)).toEqual([200, 200]);
    expect(await CharacterProfile.countDocuments({ aiState: "pending_setup" })).toBe(1);
    expect((await request("/character-applications", { token: authorToken })).data.items).toMatchObject([
      { _id: accepted, status: "approved", characterProfile: { status: "active", aiState: "pending_setup" } },
    ]);
    const profile = await CharacterProfile.findOne();
    await expect(consumeCharacterAiQuota(profile.user, 1)).rejects.toMatchObject({ code: "CHARACTER_AI_PENDING" });
  });

  it("stores private uploads, enforces 3 MB and ownership, retires replaced files and transfers images on approval", async () => {
    const savedFetch = globalThis.fetch;
    const objects = new Map();
    cloudinary.config({ cloud_name: "character-test", api_key: "test", api_secret: "test" });
    const uploadMock = vi.spyOn(cloudinary.uploader, "upload_stream").mockImplementation((options, callback) => {
      const chunks = [];
      return new Writable({
        write(chunk, _encoding, next) { chunks.push(chunk); next(); },
        final(next) {
          const bytes = Buffer.concat(chunks);
          const format = bytes[0] === 0xff ? "jpg" : "png";
          objects.set(options.public_id, bytes);
          callback(null, { public_id: options.public_id, version: 1, format, resource_type: "image",
            type: options.type || "upload", secure_url: `https://res.cloudinary.com/character-test/image/upload/v1/${options.public_id}.${format}` });
          next();
        },
      });
    });
    const destroyMock = vi.spyOn(cloudinary.uploader, "destroy").mockImplementation(async id => {
      objects.delete(id); return { result: "ok" };
    });
    const resourceMock = vi.spyOn(cloudinary.api, "resource").mockRejectedValue(new Error("Unexpected provider lookup"));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input, options) => {
      const url = new URL(input);
      if (url.hostname !== "res.cloudinary.com") return savedFetch(input, options);
      const key = /\/v1\/(acb-moderation-evidence\/[^/]+)\.(?:png|jpg)$/.exec(url.pathname)?.[1];
      return Promise.resolve(objects.has(key) ? new Response(objects.get(key)) : new Response(null, { status: 404 }));
    });
    try {
      await SubscriptionPlan.updateOne({ _id: plan._id }, { $set: { activeCharacterLimit: 3 } });
      await grant();
      const token = await createNativeSession(author);
      const adminToken = await createNativeSession(admin);
      const other = await User.create({ email: "other@example.test", birthYear: 1990, ...newTermsAcceptance() });
      const otherToken = await createNativeSession(other);
      const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).png().toBuffer();
      const upload = (kind, bytes = png, credential = token, mime = "image/png") => {
        const form = new FormData();
        form.append("file", new Blob([bytes], { type: mime }), "sample");
        return fetch(`${base}/character-applications/images/${kind}`, { method: "POST", body: form,
          headers: { Authorization: `Bearer ${credential}` } });
      };
      expect((await upload("avatar", Buffer.alloc(characterImageLimit + 1))).status).toBe(400);
      const original = (await (await upload("avatar")).json()).id;
      const replacement = (await (await upload("avatar")).json()).id;
      const jpeg = await noisyJpeg(4000, 3000, 26, 6);
      expect(jpeg.length).toBeLessThan(characterImageLimit);
      expect((await sharp(jpeg).rotate().jpeg({ quality: 60 }).toBuffer()).length).toBeGreaterThan(characterImageLimit);
      const bannerResponse = await upload("banner", jpeg, token, "image/jpeg");
      expect(bannerResponse.status).toBe(201);
      const { id: banner } = await bannerResponse.json();
      const storedBanner = await fetch(`${base}/character-applications/images/${banner}`, { headers: { Authorization: `Bearer ${token}` } });
      expect(storedBanner.headers.get("content-type")).toBe("image/jpeg");
      const optimizedBanner = Buffer.from(await storedBanner.arrayBuffer());
      expect(optimizedBanner.length).toBeLessThanOrEqual(characterImageLimit);
      const { width, height, exif } = await sharp(optimizedBanner).metadata();
      expect(height).toBeLessThan(4000);
      expect(Math.abs(width - height * 3 / 4)).toBeLessThanOrEqual(1);
      expect(exif).toBeUndefined();
      const foreign = (await (await upload("banner", png, otherToken)).json()).id;
      const create = bannerAsset => request("/character-applications", { method: "POST", token,
        body: { workId: work._id, characterName: "Ada Deniz", username: "ada_deniz", authorConsent: true, avatarAsset: original, bannerAsset } });
      expect((await create(foreign)).status).toBe(400);
      const application = (await create(banner)).data.id;
      const preview = credential => fetch(`${base}/character-applications/images/${original}`, { headers: { Authorization: `Bearer ${credential}` } });
      expect((await preview(otherToken)).status).toBe(404);
      expect((await preview(adminToken)).status).toBe(200);
      const detail = await request(`${management}/applications/${application}`, { token: adminToken });
      expect(detail.data.item).toMatchObject({ username: "ada_deniz", avatarAsset: original, bannerAsset: banner });
      expect((await request(`/character-applications/${application}`, { method: "PATCH", token,
        body: { username: "ada_deniz", avatarAsset: replacement, bannerAsset: banner } })).status).toBe(200);
      expect((await preview(adminToken)).status).toBe(404);
      const review = await request(`${management}/applications/${application}/review`, { method: "POST", token: adminToken, body: { decision: "approved" } });
      expect(review.status).toBe(200);
      const id = (await CharacterApplication.findById(application)).characterUser;
      const user = await User.findById(id).lean();
      expect(user).toMatchObject({ kullaniciAdi: "ada_deniz", bio: "", avatarUrl: expect.stringContaining(replacement), bannerImage: expect.stringContaining(banner) });
      const asset = await ImageAsset.collection.findOne({ _id: new mongoose.Types.ObjectId(replacement) });
      expect(asset.owner).toEqual(id);
      expect(asset).not.toHaveProperty("bytes");
      expect(asset).not.toHaveProperty("characterStage");
      const submitWithImage = (characterName, username, avatarAsset) => request("/character-applications", { method: "POST", token,
        body: { workId: work._id, characterName, username, authorConsent: true, avatarAsset } });
      const rejectedAsset = (await (await upload("avatar")).json()).id;
      const withdrawnAsset = (await (await upload("avatar")).json()).id;
      const rejected = (await submitWithImage("Lale Yılmaz", "lale_yilmaz", rejectedAsset)).data.id;
      const withdrawn = (await submitWithImage("Deniz Ak", "deniz_ak", withdrawnAsset)).data.id;
      expect((await request(`${management}/applications/${rejected}/review`, { method: "POST", token: adminToken,
        body: { decision: "rejected", note: "Test gerekçesi" } })).status).toBe(200);
      expect((await request(`/character-applications/${withdrawn}/withdraw`, { method: "POST", token })).status).toBe(200);
      await sweepCharacterImages(new Date(Date.now() + 2 * 86_400_000));
      expect(await ImageAsset.findById(original)).toBeNull();
      expect(await ImageAsset.findById(foreign)).toBeNull();
      expect(await ImageAsset.findById(replacement)).toBeTruthy();
      expect(await ImageAsset.findById(rejectedAsset)).toBeNull();
      expect(await ImageAsset.findById(withdrawnAsset)).toBeNull();
      expect(destroyMock).toHaveBeenCalled();
    } finally { uploadMock.mockRestore(); destroyMock.mockRestore(); resourceMock.mockRestore(); fetchMock.mockRestore(); }
  });

  it("keeps the same profile and social interactions across expiry and renewal", async () => {
    const id = await provision();
    await CharacterProfile.updateOne({ user: id }, { $set: { aiState: "ready" } });
    const person = await User.findById(id);
    expect(person.kullaniciAdi).toMatch(/^ada_[a-f\d]{8}$/);
    const first = await request(`/public/profile/${person.kullaniciAdi}`);
    expect(first.data.user).toMatchObject({ fictionalCharacter: { name: "Ada", work: { _id: String(work._id) } }, postCount: 0 });
    expect((await request(`/logs/${first.data.user._id}`)).data).toMatchObject({ items: [], total: 0 });
    const log = await Log.create({ author: id, content: "Eski günlük." });
    const characterComment = await LogComment.create({ author: id, log: log._id, content: "Karakterin yorumu." });
    const member = await createNativeSession(author);
    await Subscription.updateOne({ author: author._id }, { $set: { endsAt: new Date(Date.now() - 1000) } });
    expect((await request(`/public/profile/${id}/follow`, { token: member, method: "POST" })).data.following).toBe(true);
    const directory = await request("/public/characters-online");
    expect(directory.data).toEqual({ hasMore: false, items: [{
      id: String(id), name: "Ada", username: person.kullaniciAdi, avatarUrl,
      work: { _id: String(work._id), title: work.title },
    }] });
    expect((await request(`/logs/${log._id}/like`, { token: member, method: "POST", body: { liked: true } })).status).toBe(200);
    expect((await request(`/logs/${log._id}/comments`, { token: member, method: "POST", body: { content: "Okudum." } })).status).toBe(201);
    const reply = await request(`/logs/${log._id}/comments`, { token: member, method: "POST",
      body: { content: "Katılıyorum.", parentId: String(characterComment._id) } });
    expect(reply.status).toBe(201);
    expect(reply.data.item).toMatchObject({ parentId: String(characterComment._id), replyToAuthor: { _id: String(id) } });
    await Log.create([
      { author: author._id, content: "İnsan gönderisi" },
      { author: id, content: "Takipçilere özel", visibility: "followers" },
      { author: id, content: "Gizli", visibility: "private" },
    ]);
    const stream = "/public/characters-online/logs";
    const guestJournal = await request(stream);
    expect(guestJournal.status).toBe(200);
    expect(guestJournal.data.items).toHaveLength(1);
    expect(guestJournal.data.items[0]).toMatchObject({ _id: String(log._id), likedByMe: false,
      likeCount: 1, commentCount: 3, author: { _id: String(id), displayName: "Ada" } });
    const journal = await request(stream, { token: member });
    expect(journal.data.items).toHaveLength(1);
    expect(journal.data.items[0].likedByMe).toBe(true);
    for (const scope of ["public", "following", "mixed"]) {
      const { items } = (await request(`/feed?scope=${scope}`, { token: member })).data;
      expect(items.filter(item => item._id === String(log._id))).toMatchObject([{ author: { displayName: "Ada" } }]);
      expect(items.map(item => item.content)).not.toContain("Gizli");
    }
    const listed = (await request(`/public/profile/${author._id}/connections?type=following`, { token: member })).data.items;
    expect(listed).toMatchObject([{ _id: String(id), fictionalCharacter: { name: "Ada" } }]);
    await User.updateOne({ _id: author._id }, { $addToSet: { followers: id } });
    expect((await request(`/public/profile/${author._id}/connections?type=followers`)).data.items).toMatchObject(listed);
    expect((await request("/search/users?scope=characters&q=Ada")).data.items).toMatchObject([{ _id: String(id) }]);
    expect((await request("/reports", { token: member, method: "POST", body: { targetType: "user", targetId: id, reason: "spam" } })).status).toBe(201);
    await vi.waitFor(async () => {
      const events = await Notification.find({ recipient: id, sender: author._id }).lean();
      expect(events.map(event => event.type)).toEqual(expect.arrayContaining(["follow", "log_like", "log_comment"]));
      expect(events.some(event => event.text.includes("yorumuna yanıt verdi"))).toBe(true);
    });
    await notifyNewLog(log);
    expect((await request("/notifications", { token: member })).data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "new_log", sender: expect.objectContaining({ _id: String(id) }), logContext: { author: String(id), preview: log.content, createdAt: log.createdAt.toISOString() } }),
    ]));
    await expect(consumeCharacterAiQuota(id, 1)).rejects.toMatchObject({ code: "AI_QUOTA_EXHAUSTED" });
    await grant();
    await expect(consumeCharacterAiQuota(id, 1)).resolves.toMatchObject({ remaining: 2 });
    expect((await request(`/public/profile/${id}`)).data.user).toMatchObject({ _id: String(id), postCount: 1, followerCount: 1 });
    expect((await request(`/logs/${id}`)).data.items[0]).toMatchObject({ _id: String(log._id), likeCount: 1, commentCount: 3 });
    expect((await request(`/public/profile/${id}/follow`, { token: member, method: "POST" })).data).toMatchObject({ following: false, followerCount: 0 });
    expect((await request("/feed?scope=following", { token: member })).data.items).toEqual([]);
  });

  it("searches character names and handles, keeps people separate and only shows reader-visible linked works", async () => {
    const id = await provision();
    const { kullaniciAdi } = await User.findById(id);
    await CharacterProfile.updateOne({ user: id }, { $set: { displayName: "Ada Deniz", status: "paused" } });
    await User.updateOne({ _id: author._id }, { $set: { bio: "Ada ile tanış." } });
    const coverImage = "https://images.example.test/cover.jpg";
    await Work.updateOne({ _id: work._id }, { $set: { title: "Deniz Defteri", coverImage } });
    const linked = { _id: String(work._id), title: "Deniz Defteri", coverImage, author: { kullaniciAdi: author.kullaniciAdi } };
    const result = { _id: String(id), kullaniciAdi, avatarUrl, fictionalCharacter: { name: "Ada Deniz", work: linked } };
    const all = (await request("/search/users?scope=all&q=ada")).data;
    expect(all.items.map(item => item._id)).toEqual([String(author._id)]);
    expect(all.characters).toMatchObject([result]);
    expect(all.characterPagination.total).toBe(1);
    for (const q of ["Ada Deniz", "@" + kullaniciAdi, kullaniciAdi]) {
      expect((await request(`/search/users?scope=characters&q=${encodeURIComponent(q)}`)).data.items).toMatchObject([result]);
    }
    expect((await request(`/public/profile/${id}`)).data.user.fictionalCharacter.work).toMatchObject(linked);
    await Work.updateOne({ _id: work._id }, { $set: { isAnonymous: true } });
    expect((await request(`/public/profile/${id}`)).data.user.fictionalCharacter.work).toMatchObject({ author: null, isAnonymous: true });
    await Work.updateOne({ _id: work._id }, { $set: { status: "draft" } });
    expect((await request("/search/users?scope=characters&q=ada")).data.items[0].fictionalCharacter.work).toBeNull();
    await CharacterProfile.updateOne({ user: id }, { $set: { status: "archived" } });
    expect((await request("/search/users?scope=characters&q=ada")).data.items).toEqual([]);
  });

  it("keeps every public character post accessible across pages without displacing people in writer discovery", async () => {
    const id = await provision();
    const humanPost = await Log.create({ author: author._id, content: "Önceki yazar günlüğü.", visibility: "public", createdAt: new Date(Date.now() - 60_000) });
    const posts = await Log.insertMany(Array.from({ length: 21 }, (_, index) => ({
      author: id, content: `Karakter günlüğü ${index}.`, visibility: "public",
    })));
    const stream = "/public/characters-online/logs";
    const first = (await request(stream)).data;
    const second = (await request(stream + "?page=2")).data;
    expect(first).toMatchObject({ hasMore: true });
    expect(second).toMatchObject({ hasMore: false });
    const ids = [...first.items, ...second.items].map(item => item._id);
    expect(ids).toHaveLength(posts.length);
    expect(new Set(ids)).toEqual(new Set(posts.map(post => String(post._id))));
    const token = await createNativeSession(author);
    const firstFeedPage = await request("/feed", { token });
    expect(firstFeedPage.status).toBe(200);
    expect(firstFeedPage.data.nextCursor).toEqual(expect.any(String));
    const nextFeedPage = await request(`/feed?cursor=${encodeURIComponent(firstFeedPage.data.nextCursor)}`, { token });
    expect(nextFeedPage.status).toBe(200);
    expect(nextFeedPage.data.nextCursor).toBeNull();
    const feedIds = [...firstFeedPage.data.items, ...nextFeedPage.data.items].map(item => item._id);
    expect(feedIds).toHaveLength(posts.length + 1);
    expect(new Set(feedIds)).toEqual(new Set([...posts, humanPost].map(post => String(post._id))));
    expect((await request("/feed/writers")).data.items.map(item => item._id)).toEqual([String(author._id)]);
  });

  it("blocks character content and interactions only for the requesting member and restores access when unblocked", async () => {
    const id = await provision();
    const member = await createNativeSession(author);
    const log = await Log.create({ author: id, content: "Karakter günlüğü." });
    const ownLog = await Log.create({ author: author._id, content: "İnsan günlüğü." });
    const logComment = await LogComment.create({ author: id, log: ownLog._id, content: "Karakter yorumu." });
    const workComment = await Comment.create({ author: id, work: work._id, content: "Eser yorumu." });
    await request(`/public/profile/${id}/follow`, { token: member, method: "POST" });
    await notifyNewLog(log);
    const setBlock = blocked => request(`/public/profile/${id}/block`, { token: member, method: "PUT", body: { blocked } });
    expect((await setBlock(true)).data).toEqual({ blocked: true });
    expect((await setBlock(true)).data).toEqual({ blocked: true });
    expect((await request(`/public/profile/${id}`, { token: member })).data.user.isBlockedByMe).toBe(true);
    expect((await request(`/public/profile/${author._id}/connections?type=blocked`, { token: member })).data.items).toMatchObject([{ _id: String(id) }]);
    expect((await request(`/public/profile/${author._id}/connections?type=blocked`)).status).toBe(403);
    expect((await request("/feed?scope=following", { token: member })).data.items).toEqual([]);
    for (const path of ["/public/characters-online", "/public/characters-online/logs", "/search/users?scope=characters&q=ada", `/logs/${id}`,
      `/public/profile/${id}/logs`, `/logs/${ownLog._id}/comments`, `/comments/work/${work._id}`, "/notifications"]) {
      expect((await request(path, { token: member })).data.items, path).toEqual([]);
    }
    expect((await request(`/logs/${log._id}/detail`, { token: member })).status).toBe(404);
    expect((await request(`/logs/${log._id}/like`, { token: member, method: "POST", body: { liked: true } })).status).toBe(403);
    expect((await request(`/logs/${ownLog._id}/comments`, { token: member, method: "POST", body: { content: "Yanıt", parentId: String(logComment._id) } })).status).toBe(404);
    expect((await request(`/comments/${workComment._id}/like`, { token: member, method: "POST", body: { liked: true } })).status).toBe(404);
    expect((await request(`/public/profile/${id}/follow`, { token: member, method: "POST" })).status).toBe(403);
    expect((await request(`/logs/${log._id}/detail`)).status).toBe(200);
    await notifyNewLog(log);
    expect(await Notification.countDocuments({ recipient: author._id, sender: id })).toBe(1);
    expect((await setBlock(false)).data).toEqual({ blocked: false });
    expect((await request("/feed?scope=following", { token: member })).data.items).toMatchObject([{ _id: String(log._id) }]);
  });

  it("restricts management reads and writes to admins and rejects cookie writes without a trusted origin", async () => {
    const moderator = await User.create({ email: "moderator@example.test", role: "moderator", birthYear: 1990, ...newTermsAcceptance() });
    const denied = [await createNativeSession(author), await createNativeSession(moderator)];
    expect((await request(management + "/profiles")).status).toBe(401);
    for (const token of denied) {
      expect((await request(management + "/grants", { token })).status).toBe(403);
      expect((await request(management + "/pilots", {
        token, method: "POST", body: { workId: pilotWork._id, characterName: "Ada", adminId: admin._id },
      })).status).toBe(403);
    }
    const token = await createNativeSession(admin);
    expect((await request(management + "/pilots", {
      token, cookie: true, method: "POST", body: { workId: pilotWork._id, characterName: "Ada" },
    })).status).toBe(403);
    expect(await CharacterProfile.countDocuments()).toBe(0);
  });

  it("lists only the admin's published works and provisions, pauses and reactivates a pilot over HTTP", async () => {
    const token = await createNativeSession(admin);
    await Work.create({ user: admin._id, title: "Taslak eser", status: "draft" });
    expect((await request(management + "/pilot-works", { token })).data.items.map(item => item._id)).toEqual([String(pilotWork._id)]);
    await grant(admin._id);
    const create = (workId, body = {}) => request(management + "/pilots", {
      token, method: "POST", body: { workId, characterName: "Ada", ...body },
    });
    expect((await create(work._id, { authorConsent: true, authorId: author._id })).status).toBe(403);
    const created = await create(pilotWork._id, { bio: "Ignored", role: "admin" });
    expect(created.status).toBe(201);
    expect((await create(pilotWork._id)).data.user).toBe(created.data.user);
    const profile = (await request(management + "/profiles", { token })).data.items[0];
    expect(profile).toMatchObject({
      characterName: "Ada", activationSource: "admin_pilot", status: "active",
      author: { _id: String(admin._id), kullaniciAdi: "admin" },
      work: { _id: String(pilotWork._id) },
      user: { _id: created.data.user },
    });
    expect(profile.user).not.toHaveProperty("email");
    expect(await User.findById(created.data.user).lean()).toMatchObject({ accountType: "character", role: "character", bio: "" });
    const pilotPost = await Log.create({ author: created.data.user, content: "Pilot günlüğü.", visibility: "public" });
    const pilotFeed = "/public/characters-online/logs?activeOnly=1";
    const pilotDirectory = "/public/characters-online?activeOnly=1";
    expect((await request(pilotFeed)).data.items).toMatchObject([{
      _id: String(pilotPost._id), author: { displayName: "Ada" },
      fictionalCharacter: { name: "Ada", work: { _id: String(pilotWork._id) } },
    }]);
    expect((await request(pilotDirectory)).data.items).toMatchObject([{ id: created.data.user }]);
    const change = status => request(`${management}/profiles/${created.data.user}/activity`, { token, method: "PATCH", body: { status } });
    expect((await change("paused")).data.status).toBe("paused");
    expect((await request(pilotFeed)).data.items).toEqual([]);
    expect((await request(pilotDirectory)).data.items).toEqual([]);
    expect((await request("/public/characters-online/logs")).data.items).toMatchObject([{ _id: String(pilotPost._id) }]);
    expect((await change("active")).data.status).toBe("active");
    await Work.updateOne({ _id: pilotWork._id }, { $set: { status: "draft" } });
    expect((await change("paused")).status).toBe(200);
    expect((await change("active")).data.code).toBe("PUBLISHED_WORK_REQUIRED");
  });

  it("filters application states and reviews only an existing consented application", async () => {
    const token = await createNativeSession(admin);
    await grant();
    const approved = await submit("Ada");
    const rejected = await submit("Lale");
    const withdrawn = await submit("Deniz");
    await withdrawCharacterApplication(author._id, withdrawn._id);
    const list = status => request(`${management}/applications?status=${status}`, { token });
    const review = (id, decision, note) => request(`${management}/applications/${id}/review`, { token, method: "POST", body: { decision, note } });
    expect((await list("pending")).data.items).toHaveLength(2);
    expect((await review(rejected._id, "rejected", "  ")).data.code).toBe("REVIEW_NOTE_REQUIRED");
    expect((await review(rejected._id, "rejected", "İçerik değerlendirmesi tamamlanamadı.")).status).toBe(200);
    expect((await review(withdrawn._id, "approved")).status).toBe(409);
    expect((await review(approved._id, "approved")).status).toBe(200);
    for (const [status, application] of [["approved", approved], ["rejected", rejected], ["withdrawn", withdrawn]]) {
      expect((await list(status)).data.items.map(item => item._id)).toEqual([String(application._id)]);
    }
    const detail = await request(`${management}/applications/${rejected._id}`, { token });
    expect(detail.data.item).toMatchObject({ authorConsentAt: expect.any(String), status: "rejected",
      reviewedBy: { _id: String(admin._id) }, reviewNote: "İçerik değerlendirmesi tamamlanamadı." });
    const character = await CharacterApplication.findById(approved._id).select("characterUser");
    const pending = await submit("Nehir");
    await User.updateOne({ _id: author._id }, { $set: { role: "banned" } });
    expect((await review(pending._id, "approved")).data.code).toBe("AUTHOR_REQUIRED");
    expect((await review(pending._id, "rejected", "Yazar hesabı askıya alındı.")).status).toBe(200);
    const activity = status => request(`${management}/profiles/${character.characterUser}/activity`, { token, method: "PATCH", body: { status } });
    expect((await activity("paused")).status).toBe(200);
    expect((await activity("active")).data.code).toBe("AUTHOR_REQUIRED");
  });

  it("manages plan visibility and grant validity without silently replacing granted quotas", async () => {
    const token = await createNativeSession(admin);
    const input = { code: "panel-free", name: "Panel paketi", kind: "free", enabled: true, visibility: "public",
      activeCharacterLimit: 1, aiUsageLimit: 5 };
    const created = await request(management + "/plans", { token, method: "POST", body: input });
    expect(created.status).toBe(201);
    const planId = created.data.item._id;
    expect((await request(management + "/plans", { token, method: "POST", body: input })).status).toBe(409);
    const grantRequest = (id, body) => request(`${management}/grants/${id}`, { token, method: "PUT", body });
    const endsAt = future().toISOString();
    expect((await grantRequest(author._id, { planId, endsAt: "2026-02-30T00:00:00.000Z" })).status).toBe(400);
    const first = await grantRequest(author._id, { planId, endsAt });
    expect(first.status).toBe(200);
    const pilot = await approve(await submit());
    await CharacterProfile.updateOne({ user: pilot.characterUser }, { $set: { aiState: "ready" } });
    await consumeCharacterAiQuota(pilot.characterUser, 2);
    const changed = await request(`${management}/plans/${planId}`, { token, method: "PATCH",
      body: { ...input, code: "spoof", kind: "paid", enabled: false, visibility: "private", aiUsageLimit: 0 } });
    expect(changed.data.item).toMatchObject({ code: input.code, kind: "free", enabled: false, visibility: "private", aiUsageLimit: 0 });
    const extended = new Date(Date.now() + 120_000).toISOString();
    expect((await grantRequest(author._id, { endsAt: extended })).data.id).toBe(first.data.id);
    expect((await grantRequest(pilot.characterUser, { planId, endsAt })).status).toBe(403);
    const grants = (await request(management + "/grants", { token })).data.items;
    expect(grants).toMatchObject([{ endsAt: extended, aiUsageLimit: 5, aiUsageUsed: 2 }]);
    const authors = (await request(management + "/authors?q=author", { token })).data.items;
    expect(authors.map(item => item._id)).toEqual([String(author._id)]);
  });

  it("migrates the legacy index idempotently and keeps existing human email requirements", async () => {
    await prepareCharacterAccountIndexes();
    const indexes = await User.listIndexes();
    expect(indexes.map(index => index.name)).not.toContain("email_1");
    expect(indexes).toContainEqual(expect.objectContaining({
      name: "unique_user_email", unique: true, partialFilterExpression: { email: { $type: "string" } },
    }));
    await expect(User.create({ kullaniciAdi: "missing_email" })).rejects.toMatchObject({ name: "ValidationError" });
    await expect(User.create({ email: " AUTHOR@EXAMPLE.TEST " })).rejects.toMatchObject({ code: 11000 });
    const first = await provision();
    await grant(admin._id);
    const second = (await createPilotCharacter(admin._id, { workId: pilotWork._id, characterName: "Ada" })).user;
    const users = await User.collection.find({ _id: { $in: [first, second] } }).toArray();
    expect(users).toHaveLength(2);
    expect(new Set(users.map(user => user.kullaniciAdi)).size).toBe(2);
    for (const user of users) {
      expect(user).toMatchObject({ accountType: "character", role: "character" });
      for (const field of ["email", "sifreHash", "authProvider", "googleId", "emailVerified", "emailVerifyToken", "passwordResetToken", "termsAcceptedAt"]) {
        expect(user).not.toHaveProperty(field);
      }
    }
  });

  it("preserves the first character while repairing the legacy email index and approving two more", async () => {
    plan.activeCharacterLimit = 4;
    await plan.save();
    await grant();
    const authorToken = await createNativeSession(author);
    const adminToken = await createNativeSession(admin);
    const create = (characterName, username) => request("/character-applications", { method: "POST", token: authorToken,
      body: { workId: work._id, characterName, username, authorConsent: true } });
    const review = id => request(`${management}/applications/${id}/review`, { method: "POST", token: adminToken,
      body: { decision: "approved" } });
    const kevin = await create("Kevin Wylde", "kevin_wylde");
    expect(kevin.status).toBe(201);
    expect((await review(kevin.data.id)).status).toBe(200);
    const original = await CharacterApplication.findById(kevin.data.id).lean();
    const lavinia = await create("Lavinia Ravenshade", "lavinia_ravenshade");
    expect(lavinia.status).toBe(201);
    expect((await request(`/character-applications/username-availability?username=lavinia_ravenshade&applicationId=${lavinia.data.id}`, { token: authorToken })).data.available).toBe(true);
    expect((await request(`/character-applications/${lavinia.data.id}`, { method: "PATCH", token: authorToken,
      body: { username: "lavinia_ravenshade" } })).status).toBe(200);
    expect((await request("/character-applications/entitlements", { token: authorToken })).data).toMatchObject({ available: 2, pending: 1 });
    await User.collection.createIndex({ email: 1 }, { unique: true, name: "email_1" });
    const conflict = await review(lavinia.data.id);
    expect(conflict).toMatchObject({ status: 409, data: { code: "CHARACTER_EMAIL_INDEX_CONFLICT" } });
    expect((await CharacterApplication.findById(lavinia.data.id)).status).toBe("pending");
    await prepareCharacterAccountIndexes();
    expect((await review(lavinia.data.id)).status).toBe(200);
    const third = await create("Third Character", "third_character");
    expect(third.status).toBe(201);
    expect((await review(third.data.id)).status).toBe(200);
    expect(await User.exists({ _id: original.characterUser, kullaniciAdi: "kevin_wylde" })).toBeTruthy();
    expect(await CharacterProfile.countDocuments({ author: author._id, status: "active" })).toBe(3);
    expect((await request("/character-applications/entitlements", { token: authorToken })).data).toMatchObject({ available: 1, pending: 0 });
  });

  it("keeps registration human and preserves Google linking and login for preexisting members", async () => {
    const resolveMx = vi.spyOn(dns, "resolveMx").mockResolvedValue([{ exchange: "mail.example.test", priority: 10 }]);
    try {
      const registration = await request("/auth/register", { method: "POST", body: {
        email: "reader@example.test", kullaniciAdi: "new_reader", sifre: password, termsAccepted: true,
        termsVersion: TERMS_VERSION, birthYear: 1990, accountType: "character", role: "admin",
      } });
      expect(registration.status).toBe(201);
      expect(await User.findOne({ email: "reader@example.test" }).lean()).toMatchObject({ accountType: "human", role: "user" });
      expect(sendVerificationEmail).toHaveBeenCalled();
    } finally { resolveMx.mockRestore(); }

    await User.collection.updateOne({ _id: author._id }, { $unset: { accountType: "" } });
    const login = await request("/auth/login", { method: "POST", body: { email: author.email, sifre: password, client: "native" } });
    expect(login.status).toBe(200);
    expect((await request("/auth/me", { token: login.data.token })).status).toBe(200);
    const reauthenticated = await confirmGoogleLinkPassword(author._id, password);
    const linked = await linkGoogleIdentity(reauthenticated, "legacy-google");
    expect(linked._id).toEqual(author._id);
    expect(linked.authProvider).toBe("both");
    expect((await googleUpsert({ googleId: "legacy-google" }))._id).toEqual(author._id);
  });

  it("blocks character credentials and roles at the model and member-admin mutations", async () => {
    const id = await provision();
    const character = await User.findById(id);
    character.email = "unexpected@example.test";
    character.role = "admin";
    await expect(character.save()).rejects.toMatchObject({
      errors: { email: expect.any(Object), role: expect.any(Object) },
    });
    expect((await User.updateOne({ _id: id }, { $set: { role: "user", emailVerified: true } })).matchedCount).toBe(0);
    await User.updateOne({ _id: id }, { $unset: { accountType: "" } });
    expect(await User.exists({ _id: id, accountType: "character" })).toBeTruthy();
    const token = await createNativeSession(admin);
    expect((await request(`/admin/users/${id}/rol`, { method: "PATCH", body: { rol: "admin" }, token })).status).toBe(404);
    expect((await request(`/admin/users/${id}`, { method: "DELETE", token })).status).toBe(404);
    expect(await User.exists({ _id: id, role: "character" })).toBeTruthy();
  });

  it("rejects web and native sessions even with a signed credential and persisted session row", async () => {
    const character = await corruptedCharacter();
    await expect(createNativeSession(character)).rejects.toMatchObject({ status: 403 });
    await expect(createWebSession({}, {}, { _id: character._id })).rejects.toMatchObject({ status: 403 });
    expect(await AuthSession.countDocuments()).toBe(0);
    const sid = randomBytes(32).toString("hex");
    const token = jwt.sign({ id: String(character._id), sid }, process.env.JWT_SECRET);
    await AuthSession.create({ tokenHash: hashSession(sid), user: character._id, expiresAt: future(),
      passwordFingerprint: passwordFingerprint(character) });
    expect((await request("/auth/me", { token })).status).toBe(401);
    expect((await request("/admin/stats", { token, cookie: true })).status).toBe(401);
    expect((await request("/works", { method: "POST", token, body: { title: "Blocked" } })).status).toBe(401);
    expect((await request("/user/change-email", { method: "PATCH", token, body: { newEmail: "blocked@example.test" } })).status).toBe(401);
  });

  it("excludes characters from login, Google matching, email verification and account recovery", async () => {
    const character = await corruptedCharacter();
    const { email, passwordResetToken: credential } = character;
    expect((await request("/auth/login", { method: "POST", body: { email, sifre: password } })).status).toBe(401);
    expect((await request("/auth/forgot-password", { method: "POST", body: { email } })).status).toBe(200);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect((await request("/auth/reset-password", { method: "POST", body: { token: credential, newPassword: "replacement" } })).status).toBe(400);
    expect((await request("/auth/reset-password", { method: "POST", body: { email, otp: "123456", newPassword: "replacement" } })).status).toBe(400);
    expect((await request(`/auth/verify-email?token=${credential}`)).headers.get("location")).toContain("status=invalid");
    await expect(verifyMobileEmail(credential)).rejects.toMatchObject({ status: 400 });
    await expect(googleUpsert({ email: author.email, googleId: character.googleId, emailVerified: true }))
      .rejects.toMatchObject({ code: 'GOOGLE_LINK_REQUIRED' });
    expect((await User.findById(author._id)).googleId).not.toEqual(character.googleId);

    await EmailChange.create({
      user: character._id, from: email, to: "changed@example.test", codeHash: hash("123456"),
      tokenHash: hash(credential), requestId: randomUUID(), sentAt: new Date(), expiresAt: future(),
      sessionFingerprint: passwordFingerprint(character),
    });
    expect((await request("/user/email-change/confirm", { method: "POST", body: { token: credential } })).status).toBe(409);
    expect(await User.collection.findOne({ _id: character._id })).toMatchObject({ email, sifreHash: passwordHash });
  });

  it("uses existing social identities, keeps metadata private and excludes characters from member counts", async () => {
    const id = await provision();
    const user = await User.findById(id);
    const log = await Log.create({ author: id, content: "Karakter gönderisi." });
    const comment = await Comment.create({ author: id, work: work._id, content: "Karakter yorumu." });
    expect((await log.populate("author", "kullaniciAdi")).author.kullaniciAdi).toBe(user.kullaniciAdi);
    expect((await comment.populate("author", "kullaniciAdi")).author.kullaniciAdi).toBe(user.kullaniciAdi);
    await expect(changeWorkLike({ userId: id, workId: work._id, liked: true })).resolves.toMatchObject({ liked: true });
    const authorToken = await createNativeSession(author);
    expect((await request(`/public/profile/${id}/follow`, { method: "POST", token: authorToken })).data).toMatchObject({ following: true });
    for (const [path, field] of [[`/public/profile/${user.kullaniciAdi}`, "user"], [`/profile/${id}`, "profile"]]) {
      const result = await request(path);
      expect(result.status).toBe(200);
      const profile = result.data[field];
      expect(profile).toMatchObject({ kullaniciAdi: user.kullaniciAdi, bio: user.bio, avatarUrl: user.avatarUrl, followerCount: 1 });
      for (const key of ["email", "sifreHash", "characterName", "characterKey", "provider", "activationSource", "work", "author", "subscription", "status"]) {
        expect(profile).not.toHaveProperty(key);
      }
    }
    const token = await createNativeSession(admin);
    expect((await request("/admin/users", { token })).data.meta.toplam).toBe(2);
    expect((await request("/admin/stats", { token })).data.kullanicilar.toplam).toBe(2);
    expect((await request("/admin/stats/detail", { token })).data.gunlukKayit.reduce((total, row) => total + row.sayi, 0)).toBe(2);
    expect((await request(`/search/users?q=${user.kullaniciAdi}`)).data.items).toEqual([]);
    expect(await discoverWriters(author._id)).toEqual([]);
  });

  it("uses only an active avatar already registered to the author", async () => {
    await grant();
    await ImageAsset.create({ owner: admin._id, url: avatarUrl });
    const application = await submit();
    await expect(approve(application, { avatarUrl })).rejects.toMatchObject({ status: 400 });
    expect(await User.countDocuments({ accountType: "character" })).toBe(0);
    expect((await CharacterApplication.findById(application._id)).status).toBe("pending");
  });

  it("checks stored admin status, human authors, work ownership, publication and explicit consent", async () => {
    const characterId = await provision();
    await User.collection.updateOne({ _id: characterId }, { $set: { role: "admin" } });
    await expect(grantFreeCharacterAccess(characterId, { authorId: author._id, planId: plan._id, endsAt: future() })).rejects.toMatchObject({ status: 403 });
    await expect(grant(characterId)).rejects.toMatchObject({ code: "AUTHOR_REQUIRED" });
    await expect(Subscription.create({ author: characterId, plan: plan._id, source: "paid", status: "active",
      startsAt: new Date(), endsAt: future(), activeCharacterLimit: 1, aiUsageLimit: 1 })).rejects.toMatchObject({ errors: { author: expect.any(Object) } });
    await expect(submitCharacterApplication(admin._id, { workId: work._id, characterName: "Lale", authorConsent: true })).rejects.toMatchObject({ code: "PUBLISHED_WORK_REQUIRED" });
    await expect(submitCharacterApplication(author._id, { workId: work._id, characterName: "Lale" })).rejects.toMatchObject({ code: "AUTHOR_CONSENT_REQUIRED" });
    await expect(createPilotCharacter(admin._id, { workId: work._id, characterName: "Lale" })).rejects.toMatchObject({ code: "PUBLISHED_WORK_REQUIRED" });
    await expect(createPilotCharacter(author._id, { workId: work._id, characterName: "Lale" })).rejects.toMatchObject({ code: "ADMIN_REQUIRED" });
    const application = await submit("Lale");
    await expect(reviewCharacterApplication(author._id, application._id, { decision: "approved" })).rejects.toMatchObject({ code: "ADMIN_REQUIRED" });
    await Work.updateOne({ _id: work._id }, { $set: { status: "draft" } });
    await expect(approve(application)).rejects.toMatchObject({ code: "PUBLISHED_WORK_REQUIRED" });
    expect((await CharacterApplication.findById(application._id)).status).toBe("pending");
  });

  it("deduplicates concurrent submissions and approvals, with rollback when quota runs out", async () => {
    const [first, duplicate] = await Promise.all([submit(" Ada  Deniz "), submit("ＡＤＡ Deniz")]);
    expect(first._id).toEqual(duplicate._id);
    const another = await submit("Lale");
    await expect(approve(first)).rejects.toMatchObject({ code: "CHARACTER_QUOTA_EXHAUSTED" });
    expect(await User.countDocuments({ accountType: "character" })).toBe(0);
    await grant();
    const [approved, replay] = await Promise.all([approve(first), approve(first)]);
    expect(approved.characterUser).toEqual(replay.characterUser);
    await expect(approve(another)).rejects.toMatchObject({ code: "CHARACTER_QUOTA_EXHAUSTED" });
    expect(await CharacterProfile.countDocuments()).toBe(1);
    expect(await User.countDocuments({ accountType: "character" })).toBe(1);
    expect((await CharacterApplication.findById(another._id)).status).toBe("pending");
  });

  it("does not oversubscribe when different applications contend for the same slot", async () => {
    await grant();
    const first = await submit("Ada");
    const second = await submit("Lale");
    const results = await Promise.allSettled([approve(first), approve(second)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find(result => result.status === "rejected").reason.code).toBe("CHARACTER_QUOTA_EXHAUSTED");
    expect(await User.countDocuments({ accountType: "character" })).toBe(1);
  });

  it("creates one pilot without an application and prevents pilot and application overlap", async () => {
    await grant(admin._id);
    const create = () => createPilotCharacter(admin._id, { workId: pilotWork._id, characterName: "Ada" });
    const [pilot, retry] = await Promise.all([create(), create()]);
    expect(pilot.user).toEqual(retry.user);
    expect(pilot).toMatchObject({ activationSource: "admin_pilot", author: admin._id, work: pilotWork._id });
    expect(await CharacterApplication.countDocuments()).toBe(0);
    await expect(submitCharacterApplication(admin._id, { workId: pilotWork._id, characterName: "ada", authorConsent: true })).rejects.toMatchObject({ code: "CHARACTER_ALREADY_EXISTS" });
  });

  it("enforces metered quotas and pauses an approved account when the author withdraws consent", async () => {
    const id = await provision();
    await CharacterProfile.updateOne({ user: id }, { $set: { aiState: "ready" } });
    const usage = await Promise.allSettled([consumeCharacterAiQuota(id, 2), consumeCharacterAiQuota(id, 2)]);
    expect(usage.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(usage.find(result => result.status === "rejected").reason.code).toBe("AI_QUOTA_EXHAUSTED");
    await expect(consumeCharacterAiQuota(id, 1)).resolves.toEqual({ remaining: 0 });
    await grant();
    await expect(consumeCharacterAiQuota(id, 1)).rejects.toMatchObject({ code: "AI_QUOTA_EXHAUSTED" });
    const application = await CharacterApplication.findOne({ characterUser: id });
    await expect(withdrawCharacterApplication(admin._id, application._id)).rejects.toMatchObject({ status: 404 });
    await withdrawCharacterApplication(author._id, application._id);
    await expect(consumeCharacterAiQuota(id, 1)).rejects.toMatchObject({ code: "CHARACTER_PAUSED" });
    await expect(setCharacterActivity(admin._id, id, "active")).rejects.toMatchObject({ code: "AUTHOR_CONSENT_REQUIRED" });
    await expect(approve(await submit("Lale"))).resolves.toMatchObject({ status: "approved" });
  });

  it("applies validity windows to free rights and accepts a valid paid entitlement without billing calls", async () => {
    await grant(author._id, { startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() - 1000) });
    const application = await submit();
    await expect(approve(application)).rejects.toMatchObject({ code: "CHARACTER_QUOTA_EXHAUSTED" });
    const paid = await createCharacterPlan(admin._id, { code: "paid", name: "Paid", kind: "paid", activeCharacterLimit: 1, aiUsageLimit: 2 });
    await expect(grant(author._id, { planId: paid._id })).rejects.toMatchObject({ code: "FREE_PLAN_REQUIRED" });
    const subscription = await Subscription.create({ author: author._id, plan: paid._id, source: "paid", status: "active",
      startsAt: new Date(), endsAt: future(), activeCharacterLimit: 1, aiUsageLimit: 2,
      paymentProvider: "future-provider", paymentSubscriptionId: "test-subscription", paymentCustomerId: "test-customer" });
    const approved = await approve(application);
    const id = approved.characterUser;
    expect((await CharacterProfile.findOne({ user: id })).subscription).toEqual(subscription._id);
    await CharacterProfile.updateOne({ user: id }, { $set: { aiState: "ready" } });
    await expect(consumeCharacterAiQuota(id, 1)).resolves.toEqual({ remaining: 1 });
    subscription.endsAt = new Date(Date.now() - 1);
    subscription.startsAt = new Date(Date.now() - 60_000);
    await subscription.save();
    await expect(consumeCharacterAiQuota(id, 1)).rejects.toMatchObject({ code: "AI_QUOTA_EXHAUSTED" });
    await expect(setCharacterActivity(admin._id, id, "active")).rejects.toMatchObject({ code: "CHARACTER_QUOTA_EXHAUSTED" });
  });
});
