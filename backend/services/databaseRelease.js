import { readdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import mongoose from "mongoose";
import Chapter from "../models/Chapter.js";
import Report from "../models/Report.js";
import { SpotlightRotation } from "../models/Spotlight.js";
import User from "../models/User.js";
import { removeLegacyUserEmailIndex } from "./prepareCharacterAccountIndexes.js";
import { isLegacyReportIndex, legacyModerationHoldFilter, migrateLegacyModeration } from "./prepareContentModeration.js";
import { prepareSpotlight } from "./spotlight.js";
import { uploadRateCollection, uploadRateIndex } from "./uploadRateStore.js";

const modelDirectory = new URL("../models/", import.meta.url);
const workshopIndexField = /^(workshopEvent$|liveWritingNoticeKey$|liveWritingSource\.)/;
const maxTimeMS = 5000;
const indexOptions = ["expireAfterSeconds", "partialFilterExpression", "collation"];

async function collectionRequirements() {
  const modelFiles = await readdir(modelDirectory);
  await Promise.all(modelFiles.filter(file => file.endsWith(".js") && !file.startsWith("LiveWriting"))
    .map(file => import(new URL(file, modelDirectory))));
  const requirements = Object.values(mongoose.models).filter(model => !model.modelName.startsWith("LiveWriting"))
    .map(model => ({
      collection: model.collection.name,
      indexes: model.schema.indexes().filter(([key]) => !Object.keys(key).some(field => workshopIndexField.test(field))),
    }));
  requirements.push({ collection: uploadRateCollection, indexes: [uploadRateIndex] });
  return requirements.sort((a, b) => a.collection.localeCompare(b.collection));
}

export function matchesReleaseIndex(actual, [key, options]) {
  return isDeepStrictEqual(Object.entries(actual.key), Object.entries(key)) &&
    ["unique", "sparse", "hidden"].every(option => Boolean(actual[option]) === Boolean(options[option])) &&
    indexOptions.every(option => isDeepStrictEqual(actual[option], options[option]));
}

function indexName([key, options]) {
  return options.name ?? Object.entries(key).map(([field, order]) => `${field}_${order}`).join("_");
}

export async function inspectReleaseDatabase(db) {
  const [requirements, collections] = await Promise.all([
    collectionRequirements(),
    db.listCollections({}, { nameOnly: true, maxTimeMS }).toArray(),
  ]);
  const existing = new Set(collections.filter(item => item.type === "collection").map(item => item.name));
  const audit = await Promise.all(requirements.map(async ({ collection, indexes }) => {
    const exists = existing.has(collection);
    const installed = exists ? await db.collection(collection).listIndexes({ maxTimeMS }).toArray() : [];
    return { collection, exists, installed, missing: indexes.filter(index => !installed.some(item => matchesReleaseIndex(item, index))) };
  }));
  const installedIndexes = model => audit.find(row => row.collection === model.collection.name).installed;
  const [spotlightReady, moderationHoldBackfill] = await Promise.all([
    db.collection(SpotlightRotation.collection.name).findOne({ _id: "main", publicationBackfillDone: true }, { projection: { _id: 1 }, maxTimeMS }),
    db.collection(Chapter.collection.name).findOne(legacyModerationHoldFilter, { projection: { _id: 1 }, maxTimeMS }),
  ]);
  return {
    audit,
    requiredIndexes: requirements.reduce((count, row) => count + row.indexes.length, 0),
    migrations: {
      legacyEmailIndex: installedIndexes(User).some(index => index.name === "email_1"),
      legacyReportIndex: installedIndexes(Report).some(isLegacyReportIndex),
      moderationHoldBackfill: Boolean(moderationHoldBackfill),
      spotlightBackfill: !spotlightReady,
    },
  };
}

export function releaseDatabaseSummary({ audit, requiredIndexes, migrations }) {
  return {
    requiredIndexes,
    missingCollections: audit.filter(item => !item.exists).map(item => item.collection),
    missingIndexes: audit.flatMap(({ collection, missing }) => missing.map(index => `${collection}.${indexName(index)}`)),
    pendingMigrations: Object.keys(migrations).filter(key => migrations[key]),
  };
}

export function requireReleaseDatabaseReady(inspection, { checkMigrations = true } = {}) {
  const { missingCollections, missingIndexes, pendingMigrations } = releaseDatabaseSummary(inspection);
  if (missingCollections.length || missingIndexes.length || (checkMigrations && pendingMigrations.length)) {
    throw Object.assign(new Error("Database release checks failed."), {
      code: "DATABASE_RELEASE_NOT_READY",
      details: { missingCollections, missingIndexes, pendingMigrations },
    });
  }
}

export async function checkManagedDatabaseReady() {
  requireReleaseDatabaseReady(await inspectReleaseDatabase(mongoose.connection.db));
}

export async function createReleaseIndexes(db) {
  const inspection = await inspectReleaseDatabase(db);
  for (const { collection, exists, missing } of inspection.audit) {
    if (!exists) {
      try { await db.createCollection(collection); }
      catch (error) { if (error.code !== 48) throw error; }
    }
    for (const [key, options] of missing) await db.collection(collection).createIndex(key, options);
  }
}

export async function migrateReleaseDatabase() {
  const db = mongoose.connection.db;
  const inspection = await inspectReleaseDatabase(db);
  requireReleaseDatabaseReady(inspection, { checkMigrations: false });
  const { migrations } = inspection;
  if (migrations.legacyEmailIndex) await removeLegacyUserEmailIndex();
  if (migrations.legacyReportIndex || migrations.moderationHoldBackfill) await migrateLegacyModeration();
  if (migrations.spotlightBackfill) await prepareSpotlight();
}
