import 'dotenv/config';
import mongoose from 'mongoose';
import { managedDatabaseOptions } from '../config/db.js';
import { checkManagedDatabaseReady } from '../services/databaseRelease.js';
import { drainWebPush, webPushConfig } from '../services/webPush.js';
if (!process.env.MONGO_URI || !webPushConfig()) throw new Error('MONGO_URI ve WEB_PUSH_* ayarları gerekli.');
await mongoose.connect(process.env.MONGO_URI, managedDatabaseOptions);
let running = true;
process.on('SIGINT', () => { running = false; });
process.on('SIGTERM', () => { running = false; });
try {
  await checkManagedDatabaseReady();
  while (running) {
    try { await drainWebPush(); } catch { console.error('Web Push döngüsü başarısız; yeniden denenecek.'); }
    if (process.argv.includes('--once')) break;
    await new Promise(resolve => setTimeout(resolve, 10000));
  }
} finally { await mongoose.disconnect(); }
