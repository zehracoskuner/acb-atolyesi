import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "../models/ContentCase.js";
import "../models/Report.js";
import "../models/Spotlight.js";
import "../models/VisualAccount.js";
import cookieOrigin from "../middlewares/cookieOrigin.js";
import ensureAuth from "../middlewares/ensureAuth.js";
import requireRole from "../middlewares/requireRole.js";
import admin from "../routes/admin.js";
import notes from "../routes/notes.js";
import user from "../routes/user.js";
import auth from '../routes/auth.js';
import { accountErasureWitness, createNativeSession, createWebSession } from "../services/authSession.js";
import { eraseAccount } from "../services/accountDeletion.js";
import { createChapter } from "../services/chapterEditing.js";
import { saveMobileTool } from "../services/mobileTools.js";
import { newTermsAcceptance } from "../config/terms.js";
import { sendMail } from '../services/emailService.js';

vi.mock('../services/emailService.js', async original => ({ ...await original(), sendMail: vi.fn().mockResolvedValue('fixture-mail') }));

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const database = "acb_erasure_test_" + randomUUID().replaceAll("-", "");
const objectId = () => new mongoose.Types.ObjectId();
const model = name => mongoose.model(name);
const password = 'fixture-current-password';

async function insert(fixtures) {
  for (const [name, doc] of Object.entries(fixtures)) {
    await model(name).collection.insertOne(doc);
  }
}

async function establishFixture() {
  const common = { birthYear: 1990, emailVerified: true, ...newTermsAcceptance() };
  const key = randomUUID().slice(0, 8);
  const visitor = await model("User").create({ ...common, email: `v-${key}@example.test`, kullaniciAdi: `v-${key}` });
  const moderator = await model("User").create({ ...common, email: `a-${key}@example.test`, kullaniciAdi: `a-${key}`, role: "admin" });
  const owner = await model("User").create({
    ...common, email: `o-${key}@example.test`, kullaniciAdi: `o-${key}`, followers: [visitor._id], following: [visitor._id],
    sifreHash: await bcrypt.hash(password, 4),
  });
  await model("User").updateOne({ _id: visitor._id }, { $set: { following: [owner._id] } });
  const ownerToken = await createNativeSession(owner);
  const visitorToken = await createNativeSession(visitor);
  const moderatorToken = await createNativeSession(moderator);
  let webToken;
  await createWebSession({}, { set() {}, cookie(_name, token) { webToken = token; } }, owner, false);
  const work = objectId(), chapter = objectId(), liveChapter = objectId(), foreignWork = objectId();
  const foreignChapter = objectId(), character = objectId(), characterUser = objectId(), profile = objectId();
  const log = objectId(), foreignLog = objectId(), comment = objectId(), asset = objectId();
  const notification = objectId(), device = objectId(), subscription = objectId();
  const imageUrl = `https://res.cloudinary.com/test/image/upload/${asset}.png`;
  const subject = owner._id, other = visitor._id;
  await model("User").collection.insertOne({ _id: characterUser, accountType: "character", kullaniciAdi: `ch-${key}` });
  await model("Work").collection.insertMany([
    { _id: work, user: subject, status: "published", contentWarning: true, coverImage: imageUrl },
    { _id: foreignWork, user: other, title: "Başka yazarın eseri", status: "published", coverImage: imageUrl, likeCount: 2 },
  ]);
  await model("Chapter").collection.insertMany([
    { _id: chapter, work, status: "draft", content: "Özel bölüm taslağı" },
    { _id: liveChapter, work, status: "published", draftContent: { content: "Gizli değişiklik" } },
    { _id: foreignChapter, work: foreignWork, status: "draft", content: "Başka yazarın taslağı" },
  ]);
  const versions = mongoose.connection.db.collection("chapterversions");
  const legacyVersion = await versions.insertOne({ work, chapter: objectId(), content: "Eski silinmiş bölümün metni" });
  const foreignVersion = await versions.insertOne({ work: foreignWork, chapter: foreignChapter, content: "Diğer yazarın bölüm geçmişi" });

  const removed = {
    Note: { user: subject, content: "Özel egzersiz notu", workId: work },
    WorkNote: { workId: work, body: "Özel eser notu" },
    Character: { _id: character, user: subject, work },
    Relationship: { user: subject, work, from: character, to: objectId() },
    World: { work, notes: [{ notes: "Özel dünya notu" }] },
    Plot: { work, scenes: [{ draftText: "Özel sahne" }] },
    Beat: { workId: work }, CharacterGuide: { _id: work }, Drawing: { work },
    DevelopmentAnalysis: { userId: subject, workId: work, result: { text: "Özel analiz" } },
    DevelopmentFingerprint: { workId: work, hash: "private-hash" },
    DevelopmentSample: { workId: work, text: "Özel bölüm örneği" },
    DevelopmentGate: { _id: subject },
    Library: { user: subject, work: foreignWork },
    ReadingProgress: { user: subject, story: foreignWork, chapter: foreignChapter },
    ReadingList: { owner: subject, name: "Özel liste", isPrivate: true },
    Quote: { user: subject, work: foreignWork, text: "Özel alıntı" },
    Log: { _id: log, author: subject, visibility: "private", content: "Özel günlük" },
    LogComment: { author: subject, log: foreignLog, content: "Silinecek günlük yanıtı" },
    InlineComment: { author: subject, workId: foreignWork, chapterId: foreignChapter },
    Like: { user: subject, work: foreignWork },
    ChapterLike: { user: subject, work: foreignWork, chapter: foreignChapter },
    CommentLike: { user: other, comment },
    Notification: { _id: notification, recipient: other, sender: subject, type: "new_log", log },
    PushDevice: { _id: device, user: subject, token: `token-${key}` },
    PushDelivery: { device, notification },
    WebPushSubscription: { _id: subscription, user: subject, endpoint: `https://example.test/${key}` },
    WebPushDelivery: { subscription, notification },
    NotificationPreference: { _id: `work:${subject}`, user: subject, kind: "work", target: foreignWork },
    EmailChange: { user: subject },
    Feedback: { author: subject, message: "Özel geri bildirim" },
    MobileToolCreation: { _id: objectId(), user: subject },
    MentionCooldown: { _id: `${other}:${subject}`, nextAt: new Date() },
    CharacterProfile: { _id: profile, user: characterUser, work, author: subject },
    CharacterApplication: { author: subject, work, status: "pending" },
    CharacterMemory: { task: "initial", profile, markdown: "Özel karakter geçmişi" },
    CharacterAnalystRecord: { profile, markdown: "Özel çözümleme" },
    CharacterAiJob: { _id: `job-${key}`, profile, state: "queued" },
  };
  const preserved = {
    Note: { user: other, content: "Diğer okurun notu", workId: work },
    WorkNote: { workId: foreignWork, body: "Diğer yazarın eser notu" },
    ReadingList: { owner: other, name: "Diğer okurun listesi", isPrivate: true, works: [{ work }] },
    Quote: { user: other, work, text: "Diğer okurun alıntısı" },
    ReadingProgress: { user: other, story: work, chapter },
    Log: { _id: foreignLog, author: other, relatedWork: work, likes: [subject, other], content: "Diğer okurun günlüğü" },
    Comment: { author: other, work: foreignWork, parentId: comment, content: "Diğer okurun yanıtı", likes: [subject, other], likeCount: 2 },
    LogComment: { author: other, log: foreignLog, replyToAuthor: subject, content: "Diğer okurun günlük yanıtı", likes: [subject, other] },
    Like: { user: other, work: foreignWork },
    Notification: { recipient: other, sender: subject, type: "warning", text: "Önceki moderasyon kararı" },
    ImageAsset: { _id: asset, owner: subject, url: imageUrl, publicId: `image-${key}`, bytes: Buffer.from("evidence") },
    Report: { reporter: other, targetOwner: subject },
    ContentCase: { key, owner: subject, target: work, asset, snapshot: { reason: "moderation evidence" } },
    VisualAccount: { _id: subject, lock: 1 },
    Subscription: { author: subject, source: "paid", status: "active" },
    SpotlightHistory: { _id: work, firstEnrolledRound: 1 },
    CharacterAiUsage: { _id: `cost-${key}`, profile, status: "success" },
  };
  for (const entry of [...Object.values(removed), ...Object.values(preserved)]) entry._id ??= objectId();
  await insert(removed);
  await insert(preserved);
  await model("Comment").collection.insertOne({
    _id: comment, author: subject, work: foreignWork, content: "Silinecek yorum",
    originalContent: "Yorumun eski metni", status: "published",
  });
  await model("Log").collection.insertOne({ author: characterUser, content: "Karakter gönderisi", visibility: "public" });
  return { subject, other, ownerToken, visitorToken, moderatorToken, webToken, versions, legacyVersion, foreignVersion,
    work, chapter, liveChapter, foreignWork, foreignChapter,
    characterUser, profile, comment, imageUrl, removed, preserved, moderator };
}

describe.skipIf(!uri)("Account erasure on an isolated replica set", () => {
  let server, base;
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri))
      throw Error("Use the isolated local test runner");
    vi.stubEnv("JWT_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("CLIENT_URL", "https://app.example.test");
    await mongoose.connect(uri, { dbName: database });
    await Promise.all(mongoose.modelNames().map(name => model(name).init()));
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(cookieOrigin);
    app.use('/auth', auth);
    app.use("/user", user);
    app.use("/notes", notes);
    app.use("/admin", ensureAuth, requireRole("admin"), admin);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    vi.unstubAllEnvs();
  });

  const request = (path, token, method = 'DELETE', body) => fetch(base + path, {
    method, headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const verify = (token, body = { currentPassword: password }) => request('/user/account/confirmation', token, 'POST', body);
  const erase = (token, grant) => request('/user/account', token, 'DELETE', { grant });
  const status = proof => request('/auth/account-erasure-status', null, 'POST', { proof });

  it("erases owned data, preserves other authors and shared assets, and revokes both account sessions", async () => {
    const f = await establishFixture();
    expect((await request('/user/account', f.ownerToken)).status).toBe(403);
    const { grant } = await (await verify(f.ownerToken)).json();
    const response = await erase(f.ownerToken, grant);
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toMatch(/^token=;/);
    for (const [name, { _id }] of Object.entries(f.removed)) {
      expect(await model(name).collection.findOne({ _id }), name).toBeNull();
    }
    for (const [name, { _id }] of Object.entries(f.preserved)) {
      expect(await model(name).collection.findOne({ _id }), name).not.toBeNull();
    }
    expect(await model("User").exists({ _id: f.subject })).toBeNull();
    expect(await model("User").exists({ _id: f.characterUser })).toBeNull();
    expect(await model("AuthSession").exists({ user: f.subject })).toBeNull();
    expect(await model("Log").exists({ author: f.characterUser })).toBeNull();
    expect(await model("Work").collection.findOne({ _id: f.work })).toBeNull();
    expect(await model("Chapter").collection.countDocuments({ _id: { $in: [f.chapter, f.liveChapter] } })).toBe(0);
    expect(await model("Chapter").collection.findOne({ _id: f.foreignChapter })).toMatchObject({ content: "Başka yazarın taslağı" });
    expect(await f.versions.findOne({ _id: f.legacyVersion.insertedId })).toBeNull();
    expect(await f.versions.findOne({ _id: f.foreignVersion.insertedId })).not.toBeNull();
    expect(await model("Work").collection.findOne({ _id: f.foreignWork })).toMatchObject({ coverImage: f.imageUrl, likeCount: 1 });
    expect(await model("User").findById(f.other).lean()).toMatchObject({ following: [] });
    expect(await model("Note").collection.findOne({ _id: f.preserved.Note._id })).not.toHaveProperty("workId");
    expect(await model("Comment").collection.findOne({ _id: f.comment })).toMatchObject({ isDeleted: true, likeCount: 0 });
    expect(await model("Comment").collection.findOne({ _id: f.comment })).not.toHaveProperty("originalContent");
    expect(await model("Comment").collection.findOne({ _id: f.preserved.Comment._id })).toMatchObject({
      content: "Diğer okurun yanıtı", parentId: f.comment, likeCount: 1, likes: [f.other],
    });
    expect(await model("LogComment").collection.findOne({ _id: f.preserved.LogComment._id })).toMatchObject({ likes: [f.other] });
    expect(await model("Notification").collection.findOne({ _id: f.preserved.Notification._id })).not.toHaveProperty("sender");
    expect(await model("Subscription").collection.findOne({ _id: f.preserved.Subscription._id })).toMatchObject({ status: "canceled" });
    expect((await request("/notes", f.ownerToken, "GET")).status).toBe(401);
    expect((await fetch(base + "/notes", { headers: { Cookie: `token=${f.webToken}` } })).status).toBe(401);
    expect((await request("/notes", f.visitorToken, "GET")).status).toBe(200);
    expect((await request(`/admin/users/${f.subject}`, f.moderatorToken)).status).toBe(200);
    expect(await model("AccountErasure").countDocuments({ _id: f.subject })).toBe(1);
  });

  it("rolls back all changes on failure and keeps a later concurrent retry idempotent", async () => {
    const f = await establishFixture();
    const failure = vi.spyOn(model("Note"), "deleteMany").mockImplementationOnce(() => {
      throw Error("Injected Mongo cleanup failure");
    });
    await expect(eraseAccount(f.subject)).rejects.toThrow("Injected Mongo cleanup failure");
    failure.mockRestore();
    expect(await model("User").exists({ _id: f.subject })).not.toBeNull();
    expect(await model("AuthSession").exists({ user: f.subject })).not.toBeNull();
    expect(await model("Notification").exists({ _id: f.removed.Notification._id })).not.toBeNull();
    expect(await model("AccountErasure").exists({ _id: f.subject })).toBeNull();
    expect(await Promise.all([eraseAccount(f.subject), eraseAccount(f.subject)])).toEqual([true, true]);
    expect(await model("Note").exists({ user: f.subject })).toBeNull();
    await expect(createChapter({ workId: f.work, userId: f.subject })).rejects.toMatchObject({ status: 403 });
    await expect(saveMobileTool(String(f.subject), "personal", {
      draftId: "queued_before_erasure", data: { title: "Özel taslak", content: "<p>Yeniden oluşmasın</p>" },
    })).rejects.toMatchObject({ status: 401 });
    expect(await model("MobileToolCreation").exists({ user: f.subject })).toBeNull();
  });

  it("requires admin authorization and applies the same cleanup to admin deletions", async () => {
    const f = await establishFixture();
    const path = `/admin/users/${f.subject}`;
    expect((await request(path, f.visitorToken)).status).toBe(403);
    expect((await request(`/admin/users/${String(f.moderator._id).toUpperCase()}`, f.moderatorToken)).status).toBe(400);
    expect((await request(`/admin/users/${f.characterUser}`, f.moderatorToken)).status).toBe(404);
    expect((await request(path, f.moderatorToken)).status).toBe(200);
    expect(await model("Note").exists({ user: f.subject })).toBeNull();
    expect(await model("Chapter").collection.findOne({ _id: f.chapter })).toBeNull();
  });

  it("keeps the web deletion contract and requires a trusted origin for the cookie", async () => {
    const f = await establishFixture();
    const origin = 'https://app.example.test';
    const cookie = `token=${f.webToken}`;
    const confirmation = await fetch(base + '/user/account/confirmation', { method: 'POST',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: password }) });
    const { grant } = await confirmation.json();
    const remove = Origin => fetch(base + "/user/account", { method: "DELETE",
      headers: { Cookie: cookie, Origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ grant }) });
    expect((await remove("https://other.example.test")).status).toBe(403);
    expect(await model("User").exists({ _id: f.subject })).not.toBeNull();
    expect(await (await remove(origin)).json()).toEqual({ deleted: true, message: "Hesap silindi." });
    expect((await request("/notes", f.ownerToken, "GET")).status).toBe(401);
  });

  it('binds the short-lived grant to the ACB credential, account, and initiating session', async () => {
    const f = await establishFixture();
    expect((await verify(f.ownerToken, { currentPassword: 'wrong fixture password' })).status).toBe(400);
    const { grant, expiresAt } = await (await verify(f.ownerToken)).json();
    expect(+new Date(expiresAt)).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
    const otherSession = await createNativeSession(await model('User').findById(f.subject));
    expect((await erase(otherSession, grant)).status).toBe(403);
    expect((await erase(f.visitorToken, grant)).status).toBe(403);
    await model('AccountDeletionProof').updateOne({ _id: f.subject }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await erase(f.ownerToken, grant)).status).toBe(403);
    expect(await model('User').exists({ _id: f.subject })).toBeTruthy();
    const next = await (await verify(f.ownerToken)).json();
    expect((await erase(f.ownerToken, next.grant)).status).toBe(200);
    expect((await erase(f.ownerToken, next.grant)).status).toBe(401);
  });

  it('sends code only to the Google-only account’s established verified address', async () => {
    const f = await establishFixture();
    const owner = await model('User').findByIdAndUpdate(f.subject,
      { $set: { sifreHash: null, authProvider: 'google', googleId: 'fixture-google-erasure', emailVerified: false } }, { new: true });
    const initial = await createNativeSession(owner);
    sendMail.mockClear();
    expect((await verify(initial, { sendCode: true })).status).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
    await model('User').updateOne({ _id: f.subject }, { $set: { emailVerified: true } });
    expect((await verify(initial, { sendCode: true, email: 'other@example.test' })).status).toBe(200);
    const { to, text } = sendMail.mock.lastCall[0];
    expect(to).toBe(owner.email);
    const code = text.match(/\b\d{6}\b/)[0];
    const { grant } = await (await verify(initial, { code })).json();
    expect((await verify(initial, { code })).status).toBe(400);
    expect((await erase(initial, grant)).status).toBe(200);
  });

  it('distinguishes expiry and logout from committed erasure for a reconnecting device', async () => {
    const f = await establishFixture();
    const proof = accountErasureWitness(f.subject);
    expect((await request('/auth/me', proof, 'GET')).status).toBe(401);
    expect((await status('unverified')).status).toBe(400);
    expect(await (await status(proof)).json()).toEqual({ deleted: false });
    const { grant } = await (await verify(f.ownerToken)).json();
    await erase(f.ownerToken, grant);
    expect(await (await status(proof)).json()).toEqual({ deleted: true });
    expect(await (await status(f.ownerToken)).json()).toEqual({ deleted: true });
    expect(await (await status(accountErasureWitness(f.other))).json()).toEqual({ deleted: false });
  });
});
