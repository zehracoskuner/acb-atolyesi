import { createHash } from "node:crypto";
import mongoose from "mongoose";
import Log from "../models/Log.js";
import User from "../models/User.js";
import { logWorkPopulation, validateLogWork, visibleJournal } from "./logAccess.js";
import { resolveMentions } from "./mentions.js";

const pinnableJournal = { ...visibleJournal, visibility: "public" };
export const journalVisibilities = ["public", "followers", "private"];

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export async function profileJournalPage({ query, page, limit, viewerId, populateAuthor = false, includeTotal = true }) {
  const filter = { ...query, ...visibleJournal };
  const skip = (page - 1) * limit;
  const items = Log.find(filter).select("+profilePinned -moderationHold")
    .populate(logWorkPopulation(viewerId)).sort({ profilePinned: -1, createdAt: -1, _id: -1 })
    .skip(skip).limit(limit).lean();
  if (populateAuthor) items.populate("author", "_id kullaniciAdi avatarUrl");
  const [logs, total] = await Promise.all([items, includeTotal ? Log.countDocuments(filter) : null]);
  return {
    logs: logs.map(({ profilePinned, ...log }) => ({ ...log, isPinned: profilePinned === true && log.visibility === "public" })),
    total,
    hasMore: skip + logs.length < total,
  };
}

export async function changeJournalPin({ id, author, pinned }) {
  if (typeof pinned !== "boolean") fail(400, "Geçersiz sabitleme durumu.");
  return mongoose.connection.transaction(async session => {
    // Serialize an author's pin changes, including when two requests start with no existing pin.
    const account = await User.updateOne({ _id: author }, { $inc: { journalPinRevision: 1 } }, { session, timestamps: false });
    if (!account.matchedCount) fail(404, "Profil bulunamadı.");

    const log = await Log.findById(id).select("author visibility moderationHold").session(session).lean();
    if (!log) fail(404, "Girdi bulunamadı.");
    if (String(log.author) !== String(author)) fail(403, "Bu girdiyi sabitleme yetkiniz yok.");
    if (pinned) {
      if (log.visibility !== "public" || log.moderationHold) {
        fail(400, "Yalnızca herkese açık günlük girdileri sabitlenebilir.");
      }
      await Log.updateMany({ author, profilePinned: true, _id: { $ne: log._id } },
        { $unset: { profilePinned: 1 } }, { session, timestamps: false });
      await Log.updateOne({ _id: log._id, author, ...pinnableJournal },
        { $set: { profilePinned: true } }, { session, timestamps: false });
    } else {
      await Log.updateOne({ _id: log._id, author }, { $unset: { profilePinned: 1 } }, { session, timestamps: false });
    }
    const current = await Log.exists({ author, profilePinned: true, ...pinnableJournal }).session(session);
    return { pinnedLogId: current ? String(current._id) : null };
  });
}

export async function createJournal({ author, content, relatedWork, visibility, clientRequestId }) {
  let fingerprint;
  let key;
  if (clientRequestId !== undefined) {
    if (typeof clientRequestId !== "string" || !/^[a-z\d_-]{1,128}$/i.test(clientRequestId)) {
      fail(400, "Geçersiz paylaşım kimliği.");
    }
    fingerprint = createHash("sha256").update(JSON.stringify([content, visibility,
      typeof relatedWork === "string" ? relatedWork.toLowerCase() : relatedWork])).digest("hex");
    key = { author, clientRequestId };
  }

  const existing = async () => {
    const log = await Log.findOne(key).select("+clientRequestFingerprint");
    if (log && log.clientRequestFingerprint !== fingerprint) {
      fail(409, "Bu paylaşım kimliği başka bir günlük girdisi için kullanıldı.");
    }
    if (log?.moderationHold) fail(404, "Girdi bulunamadı.");
    return log;
  };
  if (key) {
    const log = await existing();
    if (log) return { log, created: false };
  }

  await validateLogWork(relatedWork, author);
  const mentions = await resolveMentions(content);
  try {
    const log = await Log.create({ author, content, relatedWork, visibility, mentions,
      ...(key ? { clientRequestId, clientRequestFingerprint: fingerprint } : {}) });
    return { log, created: true };
  } catch (error) {
    if (key && error.code === 11000 && error.keyPattern?.clientRequestId) {
      const log = await existing();
      if (log) return { log, created: false };
    }
    throw error;
  }
}
