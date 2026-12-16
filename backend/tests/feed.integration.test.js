import { createNativeSession } from "../services/authSession.js";
import { beforeAll, afterAll, beforeEach, afterEach, it, expect, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import express from "express";
import mongoose from "mongoose";
import User from "../models/User.js";
import Work from "../models/Work.js";
import Chapter from "../models/Chapter.js";
import Log from "../models/Log.js";
import LogComment from "../models/LogComment.js";
import Notification from "../models/Notification.js";
import MentionCooldown from "../models/MentionCooldown.js";
import Comment from "../models/Comment.js";
import InlineComment from "../models/InlineComment.js";
import commentRouter from "../routes/comments.js";
import inlineCommentRouter from "../routes/inlineComments.js";
import searchRouter from "../routes/search.js";
import ChapterLike from "../models/ChapterLike.js";
import feedRouter from "../routes/feed.js";
import logRouter from "../routes/log.js";
import { newTermsAcceptance } from "../config/terms.js";

vi.mock("../services/notificationService.js", () => ({ notifyLogLike: vi.fn(async () => {}), notifyLogComment: vi.fn(async () => {}) }));
let mongo, server, base, viewer, followed, stranger;
beforeAll(async () => {
  vi.stubEnv("JWT_SECRET", randomBytes(48).toString("hex"));
  mongo = await MongoMemoryServer.create({ binary: { version: "7.0.14", downloadDir: fileURLToPath(new URL("../node_modules/.cache/mongodb-binaries", import.meta.url)) } });
  await mongoose.connect(mongo.getUri(), { dbName: "feed_isolated_test" });
  const app = express();
  app.use(express.json()); app.use("/api/feed", feedRouter); app.use("/api/logs", logRouter);
  app.use("/api/comments", commentRouter); app.use("/api/inline-comments", inlineCommentRouter);
  app.use("/api/search", searchRouter);
  server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}/api`;
}, 120000);
afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); await mongoose.disconnect(); await mongo?.stop(); vi.unstubAllEnvs(); });
afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await Promise.all([User, Work, Chapter, Log, LogComment, ChapterLike, Notification, MentionCooldown, Comment, InlineComment].map(model => model.deleteMany({})));
  [viewer, followed, stranger] = await User.create(["viewer", "followed", "stranger"].map(name => ({ email: `${name}@feed.test`, kullaniciAdi: name, birthYear: 1990, ...newTermsAcceptance() })));
  await User.updateOne({ _id: viewer._id }, { following: [followed._id] });
});
async function request(path, { user = viewer, method = "GET", body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (user) headers.Authorization = `Bearer ${await createNativeSession(user)}`;
  const res = await fetch(base + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: await res.json(), headers: res.headers };
}
async function log(author, visibility, content = `${author.kullaniciAdi}-${visibility}`, extras = {}) {
  return Log.create({ author: author._id, visibility, content, ...extras });
}
async function book(user, title, extras = {}) {
  return Work.create({ user: user._id, title, status: "published", ...extras });
}

it("web discovery includes twenty published books regardless of update age and still filters genres", async () => {
  const works = await Work.create(Array.from({ length: 20 }, (_, i) => ({
    user: i % 2 ? followed._id : stranger._id, title: `Shelf book ${i}`, status: "published",
    universe: { genres: [i % 2 ? "Bilim Kurgu" : "Fantastik"] },
  })));
  const chapters = await Chapter.create(works.map(work => ({ work: work._id, title: "Chapter", status: "published" })));
  await Promise.all(works.map((work, i) => Work.updateOne({ _id: work._id }, {
    publishedChapterIds: [chapters[i]._id], updatedAt: new Date("2020-01-01"),
  }, { timestamps: false })));
  await book(viewer, "No published chapter");
  for (const user of [null, viewer]) {
    const res = await request("/feed/discover?limit=20", { user });
    expect(res.status).toBe(200);
    expect(res.body.works.map(work => work._id).sort()).toEqual(works.map(work => String(work._id)).sort());
    const filtered = await request(`/feed/discover?limit=20&genres=${encodeURIComponent("Bilim Kurgu")}`, { user });
    expect(filtered.body.works).toHaveLength(10);
    expect(filtered.body.works.every(work => work.universe.genres.includes("Bilim Kurgu"))).toBe(true);
  }
});

it("log lists include comment counts before opening comments and reflect deletion", async () => {
  const entry = await log(viewer, "public");
  const empty = await log(viewer, "public", "No comments");
  const comments = await LogComment.create([viewer, stranger].map(author => ({ log: entry._id, author: author._id, content: "A comment" })));
  for (const path of ["/feed?scope=public", `/logs/${viewer._id}`, "/logs/my"]) {
    const res = await request(path);
    expect(res.status).toBe(200);
    expect(res.body.items.find(item => item._id === String(entry._id)).commentCount).toBe(2);
    expect(res.body.items.find(item => item._id === String(empty._id)).commentCount).toBe(0);
  }
  expect((await request(`/logs/${entry._id}/comments/${comments[0]._id}`, { method: "DELETE" })).status).toBe(200);
  const res = await request("/feed?scope=public");
  expect(res.body.items.find(item => item._id === String(entry._id)).commentCount).toBe(1);
  const added = await request(`/logs/${entry._id}/comments`, { method: "POST", body: { content: "New comment" } });
  expect(added.status).toBe(201);
  for (const path of ["/feed?scope=public", `/logs/${viewer._id}`, "/logs/my"]) {
    expect((await request(path)).body.items.find(item => item._id === String(entry._id)).commentCount).toBe(2);
  }
  const failed = await request(`/logs/${entry._id}/comments`, { method: "POST", body: { content: " " } });
  expect(failed.status).toBe(400);
  expect((await request("/feed?scope=public")).body.items.find(item => item._id === String(entry._id)).commentCount).toBe(2);
  for (const id of [comments[1]._id, added.body.item._id]) {
    expect((await request(`/logs/${entry._id}/comments/${id}`, { method: "DELETE" })).status).toBe(200);
  }
  expect((await request("/feed?scope=public")).body.items.find(item => item._id === String(entry._id)).commentCount).toBe(0);
});

it("log replies persist their target, reject other logs and survive target deletion", async () => {
  const entry = await log(viewer, "public");
  const other = await log(stranger, "public");
  const parent = await LogComment.create({ log: entry._id, author: viewer._id, content: "Original" });
  const post = (id, parentId) => request(`/logs/${id}/comments`, { method: "POST", body: { content: "Reply", parentId } });
  const reply = await post(entry._id, String(parent._id));
  expect(reply.status).toBe(201);
  expect(reply.body.item.parentId).toBe(String(parent._id));
  expect(reply.body.item.threadId).toBe(String(parent._id));
  expect(reply.body.item.replyToAuthor._id).toBe(String(viewer._id));
  expect((await post(other._id, String(parent._id))).status).toBe(404);
  expect((await post(entry._id, "invalid")).status).toBe(400);
  expect((await post(entry._id, {})).status).toBe(400);
  expect((await post(entry._id, reply.body.item._id)).status).toBe(201);
  await request(`/logs/${entry._id}/comments/${parent._id}`, { method: "DELETE" });
  expect((await post(entry._id, String(parent._id))).status).toBe(404);
  const remaining = await request(`/logs/${entry._id}/comments`);
  expect(remaining.body.items).toHaveLength(2);
  expect(remaining.body.items[0].parentId).toBe(String(parent._id));
});

it("persists retry-safe journal comment likes without exposing who liked the comment", async () => {
  const entry = await log(followed, "public");
  const other = await log(followed, "public", "Another entry");
  const privateEntry = await log(followed, "private");
  const comment = await LogComment.create({ log: entry._id, author: stranger._id, content: "Original" });
  const privateComment = await LogComment.create({ log: privateEntry._id, author: followed._id, content: "Private" });
  await LogComment.collection.updateOne({ _id: comment._id }, { $unset: { likes: 1 } });

  const commentPath = `/logs/${entry._id}/comments/${comment._id}`;
  const setLike = (liked, user = viewer, path = commentPath) => request(`${path}/like`, { method: "POST", user, body: { liked } });
  expect((await setLike(true, null)).status).toBe(401);
  expect((await setLike(true, viewer, `/logs/${other._id}/comments/${comment._id}`)).status).toBe(404);
  expect((await setLike(true, viewer, `/logs/${privateEntry._id}/comments/${privateComment._id}`)).status).toBe(404);
  for (const result of await Promise.all([setLike(true), setLike(true)])) {
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ likeCount: 1, likedByMe: true });
  }
  for (const [user, likedByMe] of [[viewer, true], [stranger, false], [null, false]]) {
    const { body } = await request(`/logs/${entry._id}/comments`, { user });
    expect(body.items[0]).toMatchObject({ likeCount: 1, likedByMe, updatedAt: comment.updatedAt.toISOString() });
    expect(body.items[0]).not.toHaveProperty("likes");
  }
  const edited = await request(commentPath, { method: "PATCH", user: stranger, body: { content: "Edited" } });
  expect(edited.body.item).toMatchObject({ content: "Edited", likeCount: 1, likedByMe: false });
  expect(edited.body.item).not.toHaveProperty("likes");
  expect((await setLike(false)).body).toEqual({ likeCount: 0, likedByMe: false });
});

it("only owners edit log text and comments, preserving replies and enforcing limits", async () => {
  const entry = await log(viewer, "public");
  const comment = await LogComment.create({ log: entry._id, author: stranger._id, content: "Original" });
  const reply = await LogComment.create({ log: entry._id, author: viewer._id, content: "Reply", parentId: comment._id });
  const logPath = `/logs/${entry._id}`;
  const commentPath = `${logPath}/comments/${comment._id}`;
  expect((await request(logPath, { method: "PATCH", user: stranger, body: { content: "Forbidden" } })).status).toBe(403);
  expect((await request(commentPath, { method: "PATCH", body: { content: "Forbidden" } })).status).toBe(403);
  for (const content of [" ", "a".repeat(801), {}]) {
    expect((await request(logPath, { method: "PATCH", body: { content } })).status).toBe(400);
  }
  expect((await request(commentPath, { method: "PATCH", user: stranger, body: { content: "a".repeat(501) } })).status).toBe(400);
  expect((await request(logPath, { method: "PATCH", body: { content: " Edited log " } })).body.item).toMatchObject({ content: "Edited log", visibility: "public" });
  expect((await request(commentPath, { method: "PATCH", user: stranger, body: { content: " Edited comment " } })).body.item.content).toBe("Edited comment");
  expect(String((await LogComment.findById(reply._id)).parentId)).toBe(String(comment._id));
  await User.updateOne({ _id: stranger._id }, { commentBanned: true });
  expect((await request(commentPath, { method: "PATCH", user: stranger, body: { content: "Blocked edit" } })).status).toBe(403);
  expect((await request(logPath, { method: "DELETE", user: stranger })).status).toBe(403);
  expect((await request(commentPath, { method: "DELETE", user: stranger })).status).toBe(200);
  expect((await request(logPath, { method: "DELETE" })).status).toBe(200);
});

it("mentions deduplicate, throttle concurrent sends for five minutes, and respect private logs and edits", async () => {
  const entry = await log(viewer, "public");
  const post = (content, id = entry._id, user = viewer) => request(`/logs/${id}/comments`, { method: "POST", user, body: { content } });
  const created = await post("@stranger @stranger @viewer");
  expect(created.status).toBe(201);
  expect(created.body.item.mentions).toHaveLength(2);
  expect(await Notification.countDocuments({ type: "mention" })).toBe(1);
  await Promise.all(Array.from({ length: 4 }, () => post("Again @stranger")));
  expect(await Notification.countDocuments({ type: "mention" })).toBe(1);
  const key = `${viewer._id}:${stranger._id}`;
  await MentionCooldown.updateOne({ _id: key }, { nextAt: new Date(Date.now() - 1) });
  await request(`/logs/${entry._id}/comments/${created.body.item._id}`, { method: "PATCH", body: { content: "Edited @stranger" } });
  expect(await Notification.countDocuments({ type: "mention" })).toBe(1);
  await post("After cooldown @stranger");
  expect(await Notification.countDocuments({ type: "mention" })).toBe(2);
  await post("Different sender @stranger", entry._id, followed);
  expect(await Notification.countDocuments({ type: "mention" })).toBe(3);
  const privateLog = await log(viewer, "private");
  await post("Private @followed", privateLog._id);
  expect(await Notification.countDocuments({ recipient: followed._id })).toBe(0);
  expect((await post("@one @two @three @four @five @six")).status).toBe(400);
  const edited = await request(`/logs/${entry._id}/comments/${created.body.item._id}`, { method: "PATCH", body: { content: "@one @two @three @four @five @six" } });
  expect(edited.status).toBe(400);
});

it("work, chapter and paragraph comments share the mention limit and notification cooldown", async () => {
  const work = await book(viewer, "Mentions");
  const chapter = await Chapter.create({ work: work._id, title: "Chapter", status: "published", content: "<p>Paragraph</p>" });
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: [chapter._id] });
  for (const [path, extra] of [[`/comments/work/${work._id}`, {}], [`/comments/chapter/${chapter._id}`, {}], ["/inline-comments", { workId: work._id, chapterId: chapter._id, paragraphIndex: 0 }]]) {
    const res = await request(path, { method: "POST", body: { ...extra, content: "Hello @stranger" } });
    expect(res.status).toBe(201);
    expect(res.body.item.mentions[0].user).toBe(String(stranger._id));
    const editPath = `${path === "/inline-comments" ? path : "/comments"}/${res.body.item._id}`;
    expect((await request(editPath, { method: "PATCH", body: { content: "Edited @stranger" } })).status).toBe(200);
    expect((await request(path, { method: "POST", body: { ...extra, content: "@one @two @three @four @five @six" } })).status).toBe(400);
  }
  expect(await Notification.countDocuments({ type: "mention" })).toBe(1);
});

it("journal entries suggest users at @, retain linked mentions in feeds and notify under the shared cooldown", async () => {
  const suggestions = await request("/search/users?mentions=1&q=");
  expect(suggestions.body.items.map(user => user.kullaniciAdi)).toContain("stranger");
  expect((await request("/search/users?mentions=1&q=s")).body.items.map(user => user.kullaniciAdi)).toEqual(["stranger"]);
  const created = await request("/logs", { method: "POST", body: { content: "My day @stranger", visibility: "public" } });
  expect(created.status).toBe(201);
  const mention = { user: String(stranger._id), name: "stranger" };
  expect(created.body.item.mentions).toEqual([mention]);
  for (const path of ["/feed?scope=public", "/logs/my", `/logs/${viewer._id}`]) {
    expect((await request(path)).body.items.find(item => item._id === created.body.item._id).mentions).toEqual([mention]);
  }
  expect((await Notification.findOne({ recipient: stranger._id }).lean()).text).toContain("günlük girdisinde");
  await request(`/logs/${created.body.item._id}/comments`, { method: "POST", body: { content: "Again @stranger" } });
  expect(await Notification.countDocuments({ recipient: stranger._id })).toBe(1);
  const edited = await request(`/logs/${created.body.item._id}`, { method: "PATCH", body: { content: "Changed @followed" } });
  expect(edited.body.item.mentions[0].user).toBe(String(followed._id));
  expect(await Notification.countDocuments({ recipient: followed._id })).toBe(1);
  const limit = await request("/logs", { method: "POST", body: { content: "@one @two @three @four @five @six" } });
  expect(limit.status).toBe(400);
});

it("public includes every author's public log, never followers/private, even for the owner", async () => {
  for (const author of [viewer, followed, stranger]) for (const visibility of ["public", "followers", "private"]) await log(author, visibility);
  const res = await request("/feed?scope=public");
  expect(res.status).toBe(200); expect(res.body.total).toBe(3);
  expect(res.body.items.map(item => item.content).sort()).toEqual(["viewer-public", "followed-public", "stranger-public"].sort());
  expect(res.headers.get("cache-control")).toContain("no-store");
});
it("following includes only followed public/followers logs and public non-anonymous chapters", async () => {
  for (const author of [viewer, followed, stranger]) for (const visibility of ["public", "followers", "private"]) await log(author, visibility);
  const visible = await book(followed, "Visible");
  const hidden = await book(followed, "Anonymous");
  await Work.updateOne({ _id: hidden._id }, { isAnonymous: true });
  const other = await book(stranger, "Other");
  const draft = await book(followed, "Draft", { status: "draft" });
  const published = await Chapter.insertMany([visible, hidden, other, draft].map(work => ({ work: work._id, title: work.title, status: "published" })));
  for (const chapter of published) await Work.updateOne({ _id: chapter.work }, { publishedChapterIds: [chapter._id] });
  await Chapter.create({ work: visible._id, title: "Unpublished chapter", status: "draft" });
  const res = await request("/feed?scope=following");
  expect(res.body.items.filter(item => item.type === "log").map(item => item.content).sort()).toEqual(["followed-followers", "followed-public"]);
  expect(res.body.items.filter(item => item.type === "chapter").map(item => item.work.title)).toEqual(["Visible"]);
  expect(JSON.stringify(res.body)).not.toContain("Anonymous");
});
it("following stays empty without follows and responds to an unfollow immediately", async () => {
  await log(followed, "followers");
  expect((await request("/feed?scope=following")).body.items).toHaveLength(1);
  await User.updateOne({ _id: viewer._id }, { following: [] });
  expect((await request("/feed?scope=following")).body.items).toEqual([]);
});
it("chapter like counts and viewer state load in one batch", async () => {
  const work = await book(followed, "Liked book");
  const chapters = await Chapter.insertMany(["First", "Second"].map(title => ({ work: work._id, title, status: "published" })));
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: chapters.map(chapter => chapter._id) });
  await ChapterLike.create([{ chapter: chapters[0]._id, work: work._id, user: viewer._id }, { chapter: chapters[0]._id, work: work._id, user: stranger._id }]);
  const spy = vi.spyOn(ChapterLike, "aggregate");
  const res = await request("/feed?scope=following");
  expect(spy).toHaveBeenCalledTimes(1);
  expect(res.body.items.find(item => item._id === String(chapters[0]._id))).toMatchObject({ likeCount: 2, likedByMe: true });
  expect(res.body.items.find(item => item._id === String(chapters[1]._id))).toMatchObject({ likeCount: 0, likedByMe: false });
});
it("following excludes unlisted and held chapters so every like target is readable", async () => {
  const work = await book(followed, "Published boundaries");
  const chapters = await Chapter.insertMany([
    { work: work._id, title: "Visible", status: "published" },
    { work: work._id, title: "Unlisted", status: "published" },
    { work: work._id, title: "Held", status: "published", moderationHold: true },
  ]);
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: [chapters[0]._id, chapters[2]._id] });
  const items = (await request("/feed?scope=following")).body.items;
  expect(items.map(item => item.chapter.title)).toEqual(["Visible"]);
});
it.each(["public", "following"])("%s paginates past 50 records without duplicates at equal timestamps", async scope => {
  const createdAt = new Date();
  await Log.insertMany(Array.from({ length: 67 }, (_, index) => ({ author: followed._id, visibility: "public", content: `Entry ${index}`, createdAt })));
  const ids = [];
  for (let page = 1; page <= 5; page++) {
    const res = await request(`/feed?scope=${scope}&page=${page}`);
    expect(res.body.total).toBe(67); expect(res.body.hasMore).toBe(page < 5);
    ids.push(...res.body.items.map(item => item._id));
  }
  expect(ids).toHaveLength(67); expect(new Set(ids).size).toBe(67);
  expect((await request(`/feed?scope=${scope}&page=6`)).body.items).toEqual([]);
});
it("merges chapter and log streams before pagination", async () => {
  const work = await book(followed, "Mixed");
  await Log.insertMany(Array.from({ length: 20 }, (_, index) => ({ author: followed._id, content: `Log ${index}`, createdAt: new Date(Date.now() - index * 2000) })));
  const chapters = await Chapter.insertMany(Array.from({ length: 20 }, (_, index) => ({ work: work._id, title: `Chapter ${index}`, status: "published", createdAt: new Date(Date.now() - index * 2000 - 1000) })));
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: chapters.map(chapter => chapter._id) });
  const items = [];
  for (let page = 1; page <= 3; page++) items.push(...(await request(`/feed?scope=following&page=${page}`)).body.items);
  expect(items).toHaveLength(40); expect(new Set(items.map(item => item._id)).size).toBe(40);
  expect(items.some(item => item.type === "chapter")).toBe(true);
  expect(items.map(item => +new Date(item.createdAt))).toEqual(items.map(item => +new Date(item.createdAt)).sort((a,b) => b-a));
});
it("shelves batch visible authors, return three titles/count, exclude drafts/anonymous and internal fields", async () => {
  await Promise.all(Array.from({ length: 5 }, (_, index) => book(followed, `Public ${index}`)));
  await book(followed, "Secret draft", { status: "draft" });
  const anon = await book(followed, "Secret anonymous"); await Work.updateOne({ _id: anon._id }, { isAnonymous: true });
  await log(followed, "public", "One"); await log(followed, "public", "Two");
  const spy = vi.spyOn(Work, "aggregate");
  const res = await request("/feed?scope=public");
  expect(spy).toHaveBeenCalledTimes(1);
  for (const item of res.body.items) {
    expect(item.authorShelf.total).toBe(5); expect(item.authorShelf.works).toHaveLength(3);
    for (const work of item.authorShelf.works) expect(Object.keys(work).sort()).toEqual(["_id", "coverImage", "title"]);
  }
  expect(JSON.stringify(res.body)).not.toContain("Secret");
});
it("relatedWork is a public book projection; drafts, anonymous and deleted books disappear", async () => {
  const visible = await book(followed, "Related");
  const draft = await book(followed, "Private title", { status: "draft" });
  const anon = await book(followed, "Anonymous title"); await Work.updateOne({ _id: anon._id }, { isAnonymous: true });
  for (const relatedWork of [visible._id, draft._id, anon._id, new mongoose.Types.ObjectId(), null]) await log(followed, "public", String(relatedWork), { relatedWork });
  const res = await request("/feed?scope=public");
  expect(res.body.items.map(item => item.relatedWork).filter(Boolean)).toEqual([{ _id: String(visible._id), title: "Related", coverImage: null }]);
});
it.each(["scope=all", "scope=private", "scope[]=public", "page=0", "page=-1", "page=1x", "page=1.2", "page=100001", "page[]=1"])("rejects invalid query %s", async query => {
  expect((await request(`/feed?${query}`)).status).toBe(400);
});
it("keeps authentication required for feed and atelier", async () => {
  expect((await request("/feed?scope=public", { user: null })).status).toBe(401);
  expect((await request("/feed/atelier", { user: null })).status).toBe(401);
});
it("latest work uses chapter saves and only the current user's works", async () => {
  const old = await book(viewer, "Resumed draft", { status: "draft" });
  await book(viewer, "Newer metadata"); await book(stranger, "Someone else's draft", { status: "draft" });
  const savedAt = new Date(Date.now() + 60000);
  await Chapter.create({ work: old._id, title: "Saved just now", savedAt, content: "PRIVATE CHAPTER" });
  const res = await request("/feed/atelier");
  expect(res.body.work._id).toBe(String(old._id)); expect(res.body.work.lastWorkedAt).toBe(savedAt.toISOString());
  expect(JSON.stringify(res.body)).not.toContain("PRIVATE CHAPTER");
  await Work.deleteMany({ user: viewer._id });
  expect((await request("/feed/atelier")).body.work).toBeNull();
});
it("private/followers comments and likes enforce the same visibility boundary", async () => {
  const secret = await log(followed, "private"), restricted = await log(followed, "followers");
  for (const item of [secret, restricted]) await LogComment.create({ log: item._id, author: followed._id, content: "HIDDEN COMMENT" });
  for (const item of [secret, restricted]) {
    expect((await request(`/logs/${item._id}/comments`, { user: null })).status).toBe(404);
    expect((await request(`/logs/${item._id}/comments`, { user: stranger })).status).toBe(404);
    expect((await request(`/logs/${item._id}/comments`, { user: stranger, method: "POST", body: { content: "No" } })).status).toBe(403);
    expect((await request(`/logs/${item._id}/like`, { user: stranger, method: "POST" })).status).toBe(403);
  }
  expect((await request(`/logs/${secret._id}/comments`)).status).toBe(404);
  expect((await request(`/logs/${restricted._id}/comments`)).body.items).toHaveLength(1);
  expect((await request(`/logs/${restricted._id}/like`, { method: "POST" })).body.likedByMe).toBe(true);
  expect((await request(`/logs/${restricted._id}/like`, { method: "POST" })).body.likedByMe).toBe(false);
  const posted = await request(`/logs/${restricted._id}/comments`, { method: "POST", body: { content: "Visible reply" } });
  expect(posted.status).toBe(201);
  expect((await request(`/logs/${restricted._id}/comments/${posted.body.item._id}`, { method: "DELETE" })).status).toBe(200);
});

// Sharing uses the same log route, limits and account permissions as profiles.
it("creates a public log for the session author and returns it through the existing ordered feed", async () => {
  await log(followed, "public", "Önceki paylaşım", { createdAt: new Date(Date.now() - 60000) });
  const created = await request("/logs", { method: "POST", body: { content: "  Yeni bir satır.\nİkinci satır.  ", visibility: "public", author: stranger._id } });
  expect(created.status).toBe(201);
  expect(created.body.item).toMatchObject({ content: "Yeni bir satır.\nİkinci satır.", visibility: "public", author: { _id: String(viewer._id), kullaniciAdi: "viewer" }, likeCount: 0, likedByMe: false });
  const feed = await request("/feed?scope=public&page=1");
  expect(feed.body.items[0]).toMatchObject({ _id: created.body.item._id, type: "log", content: created.body.item.content });
  expect(feed.body.items[1].content).toBe("Önceki paylaşım");
  expect(feed.body.total).toBe(2);
  expect((await request("/feed?scope=following")).body.items.some(item => item._id === created.body.item._id)).toBe(false);
});
it.each(["", "   ", "\n\t  "])("rejects empty sharing content %j without persistence", async content => {
  expect((await request("/logs", { method: "POST", body: { content, visibility: "public" } })).status).toBe(400);
  expect(await Log.countDocuments()).toBe(0);
});
it("enforces the 800 character limit", async () => {
  const rejected = await request("/logs", { method: "POST", body: { content: "a".repeat(801) } });
  expect(rejected.status).toBe(400);
  expect(rejected.body.message).toBe("Günlük girdisi en fazla 800 karakter olabilir.");
  expect(await Log.countDocuments()).toBe(0);
  const content = "a".repeat(800);
  const created = await request("/logs", { method: "POST", body: { content } });
  expect(created.status).toBe(201);
  expect(created.body.item.content).toBe(content);
  expect(await Log.countDocuments()).toBe(1);
  expect((await request("/feed?scope=public")).body.items[0].content).toBe(content);
});
it("does not allow guests or banned members to create shares", async () => {
  expect((await request("/logs", { user: null, method: "POST", body: { content: "Misafir paylaşımı" } })).status).toBe(401);
  await User.updateOne({ _id: viewer._id }, { role: "banned" });
  expect((await request("/logs", { method: "POST", body: { content: "Kısıtlı hesap paylaşımı" } })).status).toBe(403);
  expect(await Log.countDocuments()).toBe(0);
});

it('mixed combines public journals, authorized follower journals and followed publications', async () => {
  for (const author of [viewer, followed, stranger]) for (const visibility of ['public', 'followers', 'private']) await log(author, visibility);
  const work = await book(followed, 'Followed publication');
  const chapter = await Chapter.create({ work: work._id, title: 'Published title', status: 'published' });
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: [chapter._id] });
  const res = await request('/feed?scope=mixed');
  expect(res.status).toBe(200);
  expect(res.body.items.filter(i => i.type === 'log').map(i => i.content).sort()).toEqual(['viewer-public', 'viewer-followers', 'followed-public', 'followed-followers', 'stranger-public'].sort());
  expect(res.body.items.filter(i => i.type === 'chapter')).toHaveLength(1);
  await User.updateOne({ _id: viewer._id }, { following: [] });
  const unfollowed = (await request('/feed?scope=mixed')).body;
  expect(unfollowed.followingCount).toBe(0);
  expect(unfollowed.items.map(i => i.content).sort()).toEqual(['viewer-public', 'viewer-followers', 'followed-public', 'stranger-public'].sort());
});

it('cursor pagination is stable across equal dates, inserted/deleted records and content types', async () => {
  const createdAt = new Date(Date.now() - 60000);
  const records = await Log.insertMany(Array.from({ length: 49 }, (_, i) => ({ author: followed._id, content: `Cursor ${i}`, createdAt })));
  const work = await book(followed, 'Cursor book');
  await Chapter.insertMany([{ _id: records[20]._id, work: work._id, title: 'Same ID in another collection', status: 'published', createdAt }]);
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: [records[20]._id] });
  const first = (await request('/feed?scope=mixed')).body;
  const all = [...first.items];
  await log(stranger, 'public', 'Inserted after first page');
  await Log.deleteOne({ _id: first.items[0]._id });
  let cursor = first.nextCursor;
  while (cursor) {
    const next = await request(`/feed?scope=mixed&cursor=${cursor}`);
    expect(next.status).toBe(200); all.push(...next.body.items); cursor = next.body.nextCursor;
  }
  expect(all).toHaveLength(50);
  expect(new Set(all.map(i => `${i.type}:${i._id}`)).size).toBe(50);
  expect(all.some(i => i.content === 'Inserted after first page')).toBe(false);
  expect((await request(`/feed?scope=following&cursor=${first.nextCursor}`)).status).toBe(400);
  expect((await request('/feed?scope=mixed&cursor=bad')).status).toBe(400);
  expect((await request('/feed?scope=mixed&_=1796730000000')).status).toBe(200);
  expect((await request(`/feed?scope=mixed&cursor=${first.nextCursor}&_=1796730000000`)).status).toBe(200);
  expect((await request('/feed?scope=mixed&_=invalid')).status).toBe(400);
  expect((await request(`/feed?scope=mixed&page=2&cursor=${first.nextCursor}`)).status).toBe(400);
});

it('announces an old draft at its first publication time, preserves published titles and never duplicates edits', async () => {
  const work = await book(followed, 'Publication timing');
  const old = new Date(Date.now() - 120 * 86400000);
  const chapter = await Chapter.create({ work: work._id, title: 'Reader title', content: 'SPOILER BODY', createdAt: old, order: 7 });
  expect(chapter.firstPublishedAt).toBeUndefined();
  expect((await request('/feed?scope=mixed')).body.items).toEqual([]);
  chapter.status = 'published'; await chapter.save();
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: [chapter._id] });
  const first = (await request('/feed?scope=mixed')).body.items[0];
  expect(+new Date(first.createdAt)).toBeGreaterThan(Date.now() - 60000);
  expect(first.chapter).toMatchObject({ title: 'Reader title', order: 1 });
  chapter.draftContent = { title: 'SECRET WORKING TITLE', content: 'PRIVATE DRAFT BODY' }; chapter.hasUnpublishedChanges = true; await chapter.save();
  let res = await request('/feed?scope=mixed');
  expect(res.body.items).toHaveLength(1); expect(res.body.items[0].createdAt).toBe(first.createdAt);
  expect(JSON.stringify(res.body)).not.toMatch(/SECRET|SPOILER|PRIVATE/);
  chapter.title = 'Updated published title'; chapter.draftContent = undefined; await chapter.save();
  chapter.status = 'draft'; await chapter.save();
  expect((await request('/feed?scope=mixed')).body.items).toEqual([]);
  chapter.status = 'published'; await chapter.save();
  res = await request('/feed?scope=mixed');
  expect(res.body.items).toHaveLength(1); expect(res.body.items[0].createdAt).toBe(first.createdAt);
});

it('legacy publications retain recorded creation dates when edited or republished', async () => {
  const work = await book(followed, 'Legacy'); const createdAt = new Date(Date.now() - 60 * 86400000);
  const [legacy] = await Chapter.insertMany([{ work: work._id, title: 'Legacy chapter', status: 'published', createdAt }]);
  await Work.updateOne({ _id: work._id }, { publishedChapterIds: [legacy._id] });
  let item = (await request('/feed?scope=mixed')).body.items[0];
  expect(item.createdAt).toBe(createdAt.toISOString()); expect(item.publicationDateEstimated).toBe(true);
  const loaded = await Chapter.findById(legacy._id); loaded.status = 'draft'; await loaded.save();
  loaded.status = 'published'; await loaded.save();
  item = (await request('/feed?scope=mixed')).body.items[0];
  expect(item.createdAt).toBe(createdAt.toISOString()); expect(item.publicationDateEstimated).toBe(true);
});

it('journal creation validates visibility and linked ownership; every public journal surface hides draft metadata', async () => {
  const draft = await book(followed, 'PRIVATE LINKED TITLE', { status: 'draft', coverImage: 'https://example.test/private-cover.jpg' });
  expect((await request('/logs', { method: 'POST', body: { content: 'Bad visibility', visibility: 'typo' } })).status).toBe(400);
  expect((await request('/logs', { method: 'POST', body: { content: 'Not my work', relatedWork: String(draft._id) } })).status).toBe(400);
  const created = await request('/logs', { user: followed, method: 'POST', body: { content: 'My private project', relatedWork: String(draft._id), visibility: 'public' } });
  expect(created.status).toBe(201);
  for (const path of [`/logs/${created.body.item._id}/detail`, `/logs/${followed._id}`, '/feed/top-logs', '/feed?scope=mixed']) {
    const res = await request(path);
    expect(res.status).toBe(200); expect(JSON.stringify(res.body)).not.toMatch(/PRIVATE LINKED TITLE|private-cover/);
  }
  const own = await request(`/logs/${created.body.item._id}/detail`, { user: followed });
  expect(own.body.item.relatedWork.title).toBe('PRIVATE LINKED TITLE');
});
