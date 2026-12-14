import mongoose from "mongoose";
import { CharacterAiJob, CharacterMemory } from "../../models/CharacterAi.js";
import CharacterProfile from "../../models/CharacterProfile.js";
import Subscription from "../../models/Subscription.js";
import { databaseNow } from "../databaseClock.js";
import { readerContext } from "../matureAccess.js";
import { closeStaleCharacterUsage, prepareCharacterAi, reserveCharacterUsage, settleCharacterUsage } from "./budget.js";
import { characterGeminiKey, geminiBody, generateCharacterContent } from "./gemini.js";
import { actorChapter, actorMemory, indexedEntries, publishedCharacterSource, saveCharacterAnalysis, selectCharacterContext, sourceKey } from "./memory.js";
import { parseCharacterResponse, requestFor } from "./prompts.js";
import { characterAiSettings, socialSlot, taskSettings } from "./settings.js";
import { actorAccount, hasWeeklyRoom, notifyCharacterAction, publishCharacterAction, recentCharacterPosts, socialCandidates } from "./social.js";

const analysisTasks = ["initial", "chapter"];
const socialTasks = ["post", "interaction"];
const interval = 2 * 60_000;
const idFilter = ids => ({ user: { $in: ids }, status: "active", activationSource: "admin_pilot" });
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const failureCode = error => /^[A-Z][A-Z_\d]+$/.test(error?.code) ? error.code : "CHARACTER_AI_JOB_ERROR";
const uniqueJob = (job, now) => CharacterAiJob.updateOne({ _id: job._id }, {
  $setOnInsert: { ...job, availableAt: now, state: "queued" },
}, { upsert: true });

export async function requestCharacterAnalysis(userId, adminId) {
  const { enabled, ids } = characterAiSettings();
  if (!enabled || !ids.includes(String(userId))) fail(409, "CHARACTER_AI_PILOT_DISABLED", "Bu hesap etkin yapay zekâ pilotunda yer almıyor.");
  await prepareCharacterAi();
  const profile = await CharacterProfile.findOne({ ...idFilter(ids), user: userId }).lean();
  const source = profile && await publishedCharacterSource(profile);
  if (!source?.chapters.length) {
    fail(409, "CHARACTER_AI_SOURCE_REQUIRED", "Aktif pilot hesabı ve yayımlanmış bölüm gerekiyor.");
  }
  if (await CharacterMemory.exists({ profile: profile._id, task: "initial" })) fail(409, "CHARACTER_AI_ALREADY_ANALYZED", "Başlangıç analizi zaten arşivlendi.");
  const now = await databaseNow();
  const _id = `initial:${profile._id}`;
  await uniqueJob({ _id, profile: profile._id, task: "initial", requestedBy: adminId }, now);
  const job = await CharacterAiJob.findById(_id).select("state outcome").lean();
  return job;
}

export async function retryCharacterAnalysis(id, adminId) {
  const { enabled, ids } = characterAiSettings();
  if (!enabled) fail(409, "CHARACTER_AI_PILOT_DISABLED", "Yapay zekâ pilotu etkin değil.");
  await prepareCharacterAi();
  const profileIds = await CharacterProfile.distinct("_id", idFilter(ids));
  const retried = await CharacterAiJob.findOneAndUpdate({ _id: id, profile: { $in: profileIds }, task: { $in: analysisTasks }, state: "failed" }, {
    $set: { state: "queued", availableAt: await databaseNow(), requestedBy: adminId }, $unset: { finishedAt: 1, outcome: 1 },
  }, { new: true, projection: "state" }).lean();
  if (!retried) fail(409, "CHARACTER_AI_JOB_NOT_RETRYABLE", "Yeniden kuyruğa alınabilecek bir analiz bulunamadı.");
  return retried;
}

async function planCharacterJobs(profile, now) {
  if (profile.aiState !== "ready") return;
  const source = await publishedCharacterSource(profile);
  const memory = await actorMemory(profile, source, now);
  if (memory.additions.length) {
    const { chapter, hash, revision } = memory.additions[0];
    await uniqueJob({ _id: `chapter:${profile._id}:${chapter}:${hash}`, profile: profile._id, task: "chapter", source: { chapter, hash, revision } }, now);
    return;
  }
  if (!memory.ready) return;
  for (const task of socialTasks) {
    const slot = socialSlot(profile._id, task, memory.initial.windows, now);
    if (slot && await hasWeeklyRoom(profile, task, now)) {
      await uniqueJob({ _id: slot.key, profile: profile._id, task, expiresAt: slot.expiresAt }, now);
    }
  }
}

const running = job => ({ _id: job._id, state: "running", attempt: job.attempt });
async function finishJob(job, state, outcome, now) {
  await CharacterAiJob.updateOne(running(job), { $set: { state, outcome, finishedAt: now } });
}

async function buildRequest(job, profile, now) {
  const source = await publishedCharacterSource(profile);
  if (!source?.chapters.length) return null;
  const identity = { work: source.title, character: profile.characterName };
  const memory = await actorMemory(profile, source, now);
  if (job.task === "initial") {
    if (memory.initial) return null;
    return { request: requestFor(job.task, { ...identity, chapters: source.chapters.map(actorChapter) }), sources: source.chapters };
  }
  if (!memory.initial || profile.aiState !== "ready") return null;
  if (job.task === "chapter") {
    const chapter = memory.additions.find(item => sourceKey(item) === sourceKey(job.source));
    if (!chapter) return null;
    return { request: requestFor(job.task, { ...identity, chapter: actorChapter(chapter),
      previous: selectCharacterContext(memory, chapter.title, { maxBytes: 5600 }) }), sources: [chapter], initial: memory.initial };
  }
  if (!memory.ready || !await hasWeeklyRoom(profile, job.task, now) || job.expiresAt <= now) return null;
  const account = await actorAccount(profile, job.task);
  if (!account) return null;
  const targets = job.task === "interaction" ? await socialCandidates(account) : [];
  if (job.task === "interaction" && !targets.length) return null;
  const recent = await recentCharacterPosts(account);
  const candidates = targets.map(({ key, username, content, original }) => ({ key, username, content, original }));
  const topics = targets.map(item => `${item.username} ${item.content}`).join(" ");
  const context = selectCharacterContext(memory, topics);
  return { request: requestFor(job.task, { ...identity, ...context, recent, candidates }), targets, initial: memory.initial,
    sourcesAtRequest: source.chapters.map(sourceKey).join("|") };
}

async function storeResult({ profile, job, prepared, result, model, now }) {
  const action = await mongoose.connection.transaction(async session => {
    const current = await CharacterProfile.findOneAndUpdate({ _id: profile._id, status: "active", activationSource: "admin_pilot" },
      { $inc: { aiRevision: 1 } }, { session, timestamps: false });
    const locked = await CharacterAiJob.findOneAndUpdate(running(job), { $set: { state: "completed", finishedAt: now } }, { new: true, session });
    if (!locked) return null;
    const entitled = current && await Subscription.exists({ _id: current.subscription, author: current.author,
      status: "active", startsAt: { $lte: now }, endsAt: { $gt: now } }).session(session);
    const source = entitled && await publishedCharacterSource(current, session);
    if (!source?.chapters.length || (job.expiresAt && now >= job.expiresAt)) {
      locked.set({ state: analysisTasks.includes(job.task) ? "failed" : "skipped", outcome: "SOURCE_OR_SLOT_CLOSED" });
      await locked.save({ session });
      return null;
    }
    if (analysisTasks.includes(job.task)) {
      const keys = source.chapters.map(sourceKey);
      if (!prepared.sources.every(chapter => keys.includes(sourceKey(chapter))) || (job.task === "initial" && keys.length !== prepared.sources.length)) {
        locked.set({ state: "failed", outcome: "SOURCE_CHANGED" });
        await locked.save({ session });
        return null;
      }
      await saveCharacterAnalysis({ profile, job, model, result, sources: prepared.sources, initial: prepared.initial, now, session });
      if (job.task === "initial") await CharacterProfile.updateOne({ _id: profile._id }, { $set: { provider: "gemini", aiState: "ready" } }, { session });
      locked.outcome = "ANALYZED";
      await locked.save({ session });
      return null;
    }
    const expectedSources = prepared.sourcesAtRequest;
    if (source.chapters.map(sourceKey).join("|") !== expectedSources || current.aiState !== "ready") {
      locked.set({ state: "skipped", outcome: "SOURCE_CHANGED" });
      await locked.save({ session });
      return null;
    }
    let published = null;
    if (result.decision !== "NO_ACTION") {
      const account = await actorAccount(current, job.task, session);
      const target = prepared.targets.find(item => item.key === result.target);
      if (account) published = await publishCharacterAction({ task: job.task, result, target, profile, account, now, session });
    }
    locked.outcome = result.decision === "NO_ACTION" ? "NO_ACTION" : published ? "PUBLISHED" : "TARGET_OR_QUOTA_CLOSED";
    locked.action = published?.id;
    if (published || result.decision === "NO_ACTION") {
      if (result.entries.length) await CharacterMemory.create([{
        profile: profile._id, task: job.task, model, initial: prepared.initial._id, entries: indexedEntries(result.entries, now), action: published?.id,
      }], { session });
    }
    await locked.save({ session });
    return published;
  });
  if (action) await notifyCharacterAction(action);
}

async function runJob(job, profile, { generate, clock }) {
  const now = await clock();
  let reservation;
  try {
    const prepared = await buildRequest(job, profile, now);
    if (!prepared) return await finishJob(job, analysisTasks.includes(job.task) ? "failed" : "skipped", "NO_ELIGIBLE_SOURCE_OR_TARGET", now);
    if (generate === generateCharacterContent && !characterGeminiKey()) return await finishJob(job, "failed", "MISSING_CHARACTER_AI_KEY", now);
    const config = taskSettings(job.task, now);
    const body = geminiBody(prepared.request, config);
    reservation = await reserveCharacterUsage(job, profile, config, body, await clock());
    const response = await generate(config.model, body);
    let result, error = response.error;
    if (!error) {
      try {
        result = parseCharacterResponse(job.task, response.result, prepared.targets);
      } catch (cause) {
        error = failureCode(cause);
      }
    }
    const status = error ? "failed" : result.decision === "NO_ACTION" ? "no_action" : "success";
    const recorded = await settleCharacterUsage(reservation, { status, tokens: response.tokens, error, sent: response.sent });
    reservation = undefined;
    if (error || !recorded || !response.tokens) return await finishJob(job, "failed", error || "MISSING_CHARACTER_AI_USAGE", await clock());
    await storeResult({ profile, job, prepared, result, model: config.model, now: await clock() });
  } catch (error) {
    const code = failureCode(error);
    if (reservation) await settleCharacterUsage(reservation, { status: "failed", error: code });
    const date = await clock();
    if (job.task === "chapter" && ["AI_QUOTA_EXHAUSTED", "CHARACTER_AI_BUDGET_LIMIT"].includes(code)) {
      await CharacterAiJob.updateOne(running(job), { $set: { state: "queued", availableAt: new Date(+date + 60 * 60_000), outcome: code } });
    } else {
      await finishJob(job, "failed", code, date);
    }
  }
}

export async function tickCharacterAi({ settings = characterAiSettings(), generate = generateCharacterContent, clock = databaseNow } = {}) {
  if (!settings.enabled || !settings.ids.length) return;
  await prepareCharacterAi();
  const now = await clock();
  await closeStaleCharacterUsage(now);
  await CharacterAiJob.updateMany({ state: "queued", expiresAt: { $lte: now } }, { $set: { state: "skipped", outcome: "SLOT_CLOSED", finishedAt: now } });
  const profiles = await CharacterProfile.find(idFilter(settings.ids)).lean();
  for (const profile of profiles) await planCharacterJobs(profile, now);
  const byId = new Map(profiles.map(profile => [String(profile._id), profile]));
  // Each claim is atomic across server replicas. Expired claims are terminal.
  for (let index = 0; index < 2; index++) {
    const at = await clock();
    const job = await CharacterAiJob.findOneAndUpdate({ state: "queued", profile: { $in: profiles.map(profile => profile._id) },
      availableAt: { $lte: at }, $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: at } }],
    }, { $set: { state: "running", startedAt: at }, $inc: { attempt: 1 } }, { new: true, sort: { availableAt: 1, _id: 1 } }).lean();
    if (!job) break;
    await runJob(job, byId.get(String(job.profile)), { generate, clock });
  }
}

export function startCharacterAiWorker() {
  let settings;
  try { settings = characterAiSettings(); } catch (error) {
    console.error("Character AI settings:", error.message);
    return async () => {};
  }
  if (!settings.enabled || !settings.ids.length) return async () => {};
  let pending;
  const run = () => {
    if (!pending) pending = readerContext.run(undefined, () => tickCharacterAi({ settings }))
      .catch(error => console.error("Character AI worker:", failureCode(error)))
      .finally(() => { pending = undefined; });
  };
  run();
  const timer = setInterval(run, interval);
  timer.unref();
  return async () => { clearInterval(timer); await pending; };
}
