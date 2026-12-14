import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import mongoose from "mongoose";
import Log from "../models/Log.js";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import feedRouter from "../routes/feed.js";
import journalRouter from "../routes/log.js";
import publicRouter from "../routes/public.js";
import { createNativeSession } from "../services/authSession.js";
import { newTermsAcceptance } from "../config/terms.js";

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const dbName = `journal_${randomUUID().replaceAll("-", "")}`;
let server, base, author, visitor, authorToken, visitorToken;

describe.skipIf(!uri)("journal pinning and safe create retries", () => {
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri || "")) throw Error("Use the isolated local test runner");
    vi.stubEnv("JWT_SECRET", randomBytes(32).toString("hex"));
    await mongoose.connect(uri, { dbName });
    await Log.init();
    const app = express();
    app.use(express.json());
    app.use("/api/feed", feedRouter);
    app.use("/api/logs", journalRouter);
    app.use("/api/public", publicRouter);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${server.address().port}/api`;
  });

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    await Promise.all([Log, User, Notification].map(model => model.deleteMany({})));
    const common = { birthYear: 1990, emailVerified: true, ...newTermsAcceptance() };
    author = await User.create({ ...common, email: "author@journal.test", kullaniciAdi: "author" });
    visitor = await User.create({ ...common, email: "visitor@journal.test", kullaniciAdi: "visitor", following: [author._id] });
    authorToken = await createNativeSession(author);
    visitorToken = await createNativeSession(visitor);
  });

  async function request(path, { token = authorToken, method = "GET", body } = {}) {
    const res = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, data: await res.json(), headers: res.headers };
  }

  const pin = (log, pinned, token = authorToken) => request(`/logs/${log._id}/pin`, { method: "PUT", body: { pinned }, token });
  const mine = () => request("/logs/my");
  const publicProfile = () => request(`/public/profile/${author._id}/logs`, { token: null });
  const journal = (content, visibility = "public", daysAgo = 0) => Log.create({
    author: author._id, content, visibility, createdAt: new Date(Date.now() - daysAgo * 86400000),
  });

  it("requires authentication, ownership and public visibility", async () => {
    const [publicLog, followersLog, privateLog] = await Promise.all([
      journal("Public"), journal("Followers only", "followers"), journal("Private", "private"),
    ]);
    expect((await pin(publicLog, true, null)).status).toBe(401);
    expect((await pin(publicLog, true, visitorToken)).status).toBe(403);
    expect((await pin(publicLog, "true")).status).toBe(400);
    expect((await pin(followersLog, true)).status).toBe(400);
    expect((await pin(privateLog, true)).status).toBe(400);
    expect(await Log.countDocuments({ profilePinned: true })).toBe(0);
  });

  it("shares profile ordering across clients, without duplicates, timestamp changes or feed changes", async () => {
    const [oldest, middle, newest] = await Promise.all([
      journal("Oldest", "public", 2), journal("Middle", "public", 1), journal("Newest"),
    ]);
    expect((await pin(oldest, true)).data).toEqual({ pinnedLogId: String(oldest._id) });
    expect((await mine()).data.items.map(item => item.content)).toEqual(["Oldest", "Newest", "Middle"]);
    const visitorPath = `/logs/${author._id}?limit=1`;
    const pages = await Promise.all([1, 2, 3].map(page => request(`${visitorPath}&page=${page}`, { token: visitorToken })));
    expect(pages.map(reply => reply.data.items[0].content)).toEqual(["Oldest", "Newest", "Middle"]);
    expect(pages.map(reply => reply.data.items[0].isPinned)).toEqual([true, false, false]);
    expect(pages.map(reply => reply.data.hasMore)).toEqual([true, true, false]);
    expect((await publicProfile()).data.items[0]).toMatchObject({ content: "Oldest", isPinned: true });
    const feed = (await request("/feed?scope=public")).data.items;
    expect(feed.map(item => item._id)).toEqual([newest, middle, oldest].map(log => String(log._id)));
    expect(feed.every(item => !("isPinned" in item))).toBe(true);
    const stored = await Log.findById(oldest._id);
    expect(stored.createdAt).toEqual(oldest.createdAt);
    expect(stored.updatedAt).toEqual(oldest.updatedAt);
    expect(await Notification.countDocuments()).toBe(0);

    expect((await pin(middle, true)).data).toEqual({ pinnedLogId: String(middle._id) });
    expect((await pin(oldest, false)).data).toEqual({ pinnedLogId: String(middle._id) });
    expect((await pin(middle, false)).data).toEqual({ pinnedLogId: null });
    expect((await publicProfile()).data.items.map(item => item.content)).toEqual(["Newest", "Middle", "Oldest"]);
  });

  it("clears pins when visibility, moderation or deletion removes access", async () => {
    const entry = await journal("Public first");
    const profilePath = `/logs/${author._id}`;
    expect((await pin(entry, true)).status).toBe(200);
    expect((await publicProfile()).data.items).toHaveLength(1);
    const privateEdit = await request(`/logs/${entry._id}`, { method: "PATCH", body: { visibility: "private" } });
    expect(privateEdit.data.item).toMatchObject({ visibility: "private", isPinned: false });
    const visitorProfile = await request(profilePath, { token: visitorToken });
    expect(visitorProfile.headers.get("Cache-Control")).toContain("no-store");
    expect(visitorProfile.data.items).toEqual([]);
    const fallback = await publicProfile();
    expect(fallback.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fallback.data.items).toEqual([]);
    const detail = await request(`/logs/${entry._id}/detail`, { token: visitorToken });
    expect(detail.headers.get("Cache-Control")).toBe("private, no-store");
    expect(detail.status).toBe(404);
    expect(await Log.countDocuments({ profilePinned: true })).toBe(0);
    await request(`/logs/${entry._id}`, { method: "PATCH", body: { visibility: "public" } });
    expect((await publicProfile()).data.items[0].isPinned).toBe(false);

    expect((await pin(entry, true)).status).toBe(200);
    await Log.updateOne({ _id: entry._id }, { $set: { moderationHold: true } });
    expect(await Log.countDocuments({ profilePinned: true })).toBe(0);
    expect((await mine()).data.items).toEqual([]);
    expect((await publicProfile()).data.items).toEqual([]);
    expect((await request(`/logs/${entry._id}/detail`, { token: visitorToken })).status).toBe(404);
    expect((await pin(entry, true)).status).toBe(400);
    await Log.updateOne({ _id: entry._id }, { $unset: { moderationHold: 1 } });
    expect((await pin(entry, true)).status).toBe(200);
    expect((await request(`/logs/${entry._id}`, { method: "DELETE" })).status).toBe(200);
    expect(await Log.countDocuments({ profilePinned: true })).toBe(0);
    expect((await publicProfile()).data.items).toEqual([]);
  });

  it("serializes simultaneous pins and leaves no pin after a concurrent visibility update", async () => {
    const [first, second] = await Promise.all([journal("First"), journal("Second")]);
    const pinned = await Promise.all([pin(first, true), pin(second, true)]);
    expect(pinned.map(reply => reply.status)).toEqual([200, 200]);
    expect(await Log.countDocuments({ profilePinned: true })).toBe(1);
    await Promise.all([pin(first, true), request(`/logs/${first._id}`, { method: "PATCH", body: { visibility: "followers" } })]);
    expect(await Log.exists({ _id: first._id, profilePinned: true })).toBeNull();
    expect((await request(`/logs/${author._id}`, { token: visitorToken })).data.items.find(item => item._id === String(first._id)))
      .toMatchObject({ visibility: "followers", isPinned: false });
  });

  it("coalesces concurrent retries by author and sends publish notifications once", async () => {
    const body = { content: "  Retry journal @visitor  ", visibility: "public", clientRequestId: "draft-request_1" };
    const create = (payload, token = authorToken) => request("/logs", { method: "POST", body: payload, token });
    const replies = await Promise.all(Array.from({ length: 6 }, () => create(body)));
    expect(replies.every(reply => reply.status === 201)).toBe(true);
    expect(new Set(replies.map(reply => reply.data.item._id)).size).toBe(1);
    expect(await Log.countDocuments({ author: author._id })).toBe(1);
    expect(await Notification.countDocuments({ type: "mention", recipient: visitor._id })).toBe(1);
    expect(await Notification.countDocuments({ type: "new_log", recipient: visitor._id })).toBe(1);
    expect(replies[0].data.item).not.toHaveProperty("clientRequestId");
    expect(replies[0].data.item).not.toHaveProperty("clientRequestFingerprint");
    const id = replies[0].data.item._id;
    expect((await request(`/logs/${id}`, { method: "PATCH", body: { content: "Edited afterward" } })).status).toBe(200);
    expect((await create(body)).data.item).toMatchObject({ _id: id, content: "Edited afterward" });
    expect((await create({ ...body, content: "Different request" })).status).toBe(409);
    expect((await create({ ...body, clientRequestId: "invalid id" })).status).toBe(400);
    expect((await create(body, visitorToken)).data.item._id).not.toBe(id);
    expect((await create({ content: "Legacy client" })).status).toBe(201);
  });
});
