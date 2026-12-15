import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, expect, it } from "vitest";
import { managedDatabaseOptions } from "../config/db.js";
import {
  createReleaseIndexes, inspectReleaseDatabase, migrateReleaseDatabase,
  releaseDatabaseSummary, requireReleaseDatabaseReady,
} from "../services/databaseRelease.js";

let db;

beforeAll(async () => {
  const uri = process.env.CHAPTER_TEST_MONGO_URI;
  if (!/^mongodb:\/\/127\.0\.0\.1:\d+\//.test(uri ?? "")) throw new Error("Run with the isolated test replica set.");
  await mongoose.connect(uri, { ...managedDatabaseOptions, dbName: `database_release_${randomUUID().replaceAll("-", "")}` });
  db = mongoose.connection.db;
});

afterAll(async () => { await mongoose.disconnect(); });

it("audits startup without creating collections, then prepares legacy data only on explicit request", async () => {
  const emptyAudit = await inspectReleaseDatabase(db);
  expect(() => requireReleaseDatabaseReady(emptyAudit)).toThrow(expect.objectContaining({ code: "DATABASE_RELEASE_NOT_READY" }));
  expect(await db.listCollections().toArray()).toEqual([]);
  await expect(migrateReleaseDatabase()).rejects.toMatchObject({ code: "DATABASE_RELEASE_NOT_READY" });
  expect(await db.listCollections().toArray()).toEqual([]);

  await db.collection("users").createIndex({ email: 1 }, { unique: true });
  await db.collection("reports").createIndex({ reporter: 1, targetType: 1, targetId: 1 }, { unique: true });
  await db.collection("plots").createIndex({ work: 1 });
  await db.collection("worlds").createIndex({ work: 1 });
  const work = new mongoose.Types.ObjectId();
  const oldDate = new Date("2026-01-01");
  await db.collection("works").insertOne({ _id: work, title: "Synthetic" });
  await db.collection("chapters").insertMany([
    { work, status: "pending_review", content: "Unchanged pending text" },
    { work, status: "published", createdAt: oldDate, content: "Unchanged published text" },
  ]);
  const pending = releaseDatabaseSummary(await inspectReleaseDatabase(db));
  expect(pending.pendingMigrations).toEqual(["legacyEmailIndex", "legacyReportIndex", "moderationHoldBackfill", "spotlightBackfill"]);
  expect(pending.missingIndexes).toEqual(expect.arrayContaining(["plots.unique_plot_work", "worlds.unique_world_work"]));

  await createReleaseIndexes(db);
  await createReleaseIndexes(db);
  const indexed = await inspectReleaseDatabase(db);
  expect(releaseDatabaseSummary(indexed)).toMatchObject({ missingCollections: [], missingIndexes: [], pendingMigrations: pending.pendingMigrations });
  expect(await db.collection("chapters").countDocuments({ moderationHold: true })).toBe(0);
  expect(() => requireReleaseDatabaseReady(indexed)).toThrow();
  for (const [name, uniqueName] of [["plots", "unique_plot_work"], ["worlds", "unique_world_work"]]) {
    expect(await db.collection(name).indexes()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "work_1" }),
      expect.objectContaining({ name: uniqueName, unique: true }),
    ]));
    await db.collection(name).insertOne({ work });
    await expect(db.collection(name).insertOne({ work })).rejects.toMatchObject({ code: 11000 });
  }
  expect(await db.listCollections({ name: /^livewriting/ }).toArray()).toEqual([]);
  expect(await db.collection("notifications").indexes()).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ key: expect.objectContaining({ liveWritingNoticeKey: 1 }) }),
  ]));

  await migrateReleaseDatabase();
  await migrateReleaseDatabase();
  requireReleaseDatabaseReady(await inspectReleaseDatabase(db));
  expect(await db.collection("chapters").countDocuments()).toBe(2);
  expect(await db.collection("chapters").findOne({ status: "pending_review" })).toMatchObject({
    content: "Unchanged pending text", moderationHold: true,
  });
  expect(await db.collection("chapters").findOne({ status: "published" })).toMatchObject({
    content: "Unchanged published text", firstPublishedAt: oldDate,
  });
  expect(await db.collection("works").findOne({ _id: work })).toMatchObject({ title: "Synthetic", firstPublishedAt: oldDate });
}, 45000);
