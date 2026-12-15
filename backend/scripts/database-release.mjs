import mongoose from "mongoose";
import { managedDatabaseOptions } from "../config/db.js";
import {
  createReleaseIndexes, inspectReleaseDatabase, migrateReleaseDatabase,
  releaseDatabaseSummary, requireReleaseDatabaseReady,
} from "../services/databaseRelease.js";

const [mode = "--check", ...extra] = process.argv.slice(2);
const uri = process.env.ACB_MAINTENANCE_MONGO_URI;
if (!uri || extra.length || !["--check", "--create-indexes", "--migrate-legacy"].includes(mode)) {
  console.error("Set ACB_MAINTENANCE_MONGO_URI explicitly. Use --check, --create-indexes or --migrate-legacy.");
  process.exitCode = 2;
} else {
  try {
    await mongoose.connect(uri, { ...managedDatabaseOptions, serverSelectionTimeoutMS: 8000, maxPoolSize: 6 });
    const db = mongoose.connection.db;
    if (mode === "--create-indexes") await createReleaseIndexes(db);
    if (mode === "--migrate-legacy") await migrateReleaseDatabase();
    const inspection = await inspectReleaseDatabase(db);
    console.log(JSON.stringify(releaseDatabaseSummary(inspection)));
    requireReleaseDatabaseReady(inspection, { checkMigrations: mode !== "--create-indexes" });
  } catch (error) {
    console.error("Database release:", error.code ?? error.name);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
