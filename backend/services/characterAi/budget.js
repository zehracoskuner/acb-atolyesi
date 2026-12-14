import mongoose from "mongoose";
import { CharacterAiBudgetMonth, CharacterAiBudgetSettings, CharacterAiJob, CharacterAiUsage, characterAiModels } from "../../models/CharacterAi.js";
import { consumeCharacterAiQuota } from "../characterAccounts.js";
import { databaseNow } from "../databaseClock.js";
import { budgetDefaults, characterClock } from "./settings.js";

const budgetId = "character-ai";
const MICROS_PER_CENT = 10_000;
const staleMs = 10 * 60_000;
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };

export function costMicros(tokens, rates) {
  return Math.ceil((tokens.inputTokens - tokens.cachedTokens) * rates.input + tokens.cachedTokens * rates.cached +
    (tokens.outputTokens + tokens.thinkingTokens) * rates.output);
}

export function budgetQuote(body, config) {
  // Text-only input. Include the schema, wrappers and a margin for model framing.
  const inputTokens = Buffer.byteLength(JSON.stringify(body), "utf8") + 1024;
  if (inputTokens > config.maxInput) fail(422, "CHARACTER_AI_CONTEXT_TOO_LARGE", "Yayımlanmış metin modelin bu görev için ayrılan bağlam sınırını aşıyor.");
  return costMicros({ inputTokens, outputTokens: config.maxOutput, thinkingTokens: 0, cachedTokens: 0 }, config.rates);
}

let preparation;
export function prepareCharacterAi() {
  if (!preparation) preparation = (async () => {
    await Promise.all(characterAiModels.map(model => model.init()));
    await CharacterAiBudgetSettings.updateOne({ _id: budgetId }, { $setOnInsert: { ...budgetDefaults, revision: 0 } }, { upsert: true });
  })().catch(error => { preparation = undefined; throw error; });
  return preparation;
}

export async function readCharacterBudget(now) {
  await prepareCharacterAi();
  const { month } = characterClock(now || await databaseNow());
  const [settings, balance] = await Promise.all([
    CharacterAiBudgetSettings.findById(budgetId).lean(), CharacterAiBudgetMonth.findById(month).lean(),
  ]);
  const { limitCents, bufferCents } = settings;
  const { spentMicros = 0, reservedMicros = 0, unknownMicros = 0, overrun = false } = balance || {};
  return { month, limitCents, bufferCents, spentMicros, reservedMicros, unknownMicros,
    stopped: overrun || spentMicros + reservedMicros + unknownMicros >= (limitCents - bufferCents) * MICROS_PER_CENT };
}

export async function updateCharacterBudget(actor, { limitCents, bufferCents } = {}) {
  if (![limitCents, bufferCents].every(Number.isSafeInteger) || limitCents < 0 || limitCents > 100_000_000 ||
      bufferCents < 0 || bufferCents > limitCents) {
    fail(400, "INVALID_CHARACTER_AI_BUDGET", "Limit ve güvenlik payını kontrol edin. Güvenlik payı limiti aşamaz.");
  }
  await prepareCharacterAi();
  await CharacterAiBudgetSettings.updateOne({ _id: budgetId }, { $set: { limitCents, bufferCents, updatedBy: actor }, $inc: { revision: 1 } });
  return readCharacterBudget();
}

export async function reserveCharacterUsage(job, profile, config, body, now) {
  await prepareCharacterAi();
  const reservedMicros = budgetQuote(body, config);
  const { month } = characterClock(now);
  const id = `${job._id}:${job.attempt}`;
  return mongoose.connection.transaction(async session => {
    // Settings edits and all reservations contend on this shared write.
    const settings = await CharacterAiBudgetSettings.findOneAndUpdate({ _id: budgetId }, { $inc: { revision: 1 } }, { new: true, session });
    const balance = await CharacterAiBudgetMonth.findById(month).session(session).lean();
    const booked = (balance?.spentMicros || 0) + (balance?.reservedMicros || 0) + (balance?.unknownMicros || 0);
    if (balance?.overrun || booked + reservedMicros > (settings.limitCents - settings.bufferCents) * MICROS_PER_CENT) {
      fail(409, "CHARACTER_AI_BUDGET_LIMIT", "Karakterler için ayrılan yapay zekâ bütçesi yetersiz.");
    }
    const claim = await CharacterAiJob.updateOne({ _id: job._id, state: "running", attempt: job.attempt }, { $set: { startedAt: now } }, { session });
    if (!claim.matchedCount) {
      fail(409, "CHARACTER_AI_JOB_CLOSED", "Yapay zekâ görevi artık çalışmıyor.");
    }
    await consumeCharacterAiQuota(profile.user, 1, { session, allowPending: job.task === "initial", now });
    await CharacterAiBudgetMonth.updateOne({ _id: month }, {
      $inc: { reservedMicros }, $setOnInsert: { spentMicros: 0, unknownMicros: 0, overrun: false },
    }, { session, upsert: true });
    await CharacterAiUsage.create([{
      _id: id, job: job._id, profile: profile._id, month, task: job.task, model: config.model,
      rates: config.rates, status: "reserved", reservedAt: now, reservedMicros,
    }], { session });
    return id;
  });
}

export async function settleCharacterUsage(id, { status, tokens, error, sent = true }) {
  return mongoose.connection.transaction(async session => {
    const record = await CharacterAiUsage.findOne({ _id: id, status: "reserved" }).session(session);
    if (!record) return false;
    const known = !!tokens || !sent;
    const actual = tokens ? costMicros(tokens, record.rates) : 0;
    const unknown = known ? 0 : record.reservedMicros;
    await CharacterAiBudgetMonth.updateOne({ _id: record.month }, {
      $inc: { reservedMicros: -record.reservedMicros, spentMicros: actual, unknownMicros: unknown },
      ...(actual > record.reservedMicros ? { $set: { overrun: true } } : {}),
    }, { session });
    record.set({ status: known ? status : "unknown", ...tokens, costMicros: known ? actual : undefined, errorCode: error });
    await record.save({ session });
    return true;
  });
}

export async function closeStaleCharacterUsage(now) {
  const cutoff = new Date(+now - staleMs);
  await CharacterAiJob.updateMany({ state: "running", startedAt: { $lte: cutoff } }, {
    $set: { state: "failed", finishedAt: now, outcome: "CHARACTER_AI_JOB_TIMED_OUT" },
  });
  const stale = await CharacterAiUsage.find({ status: "reserved", reservedAt: { $lte: cutoff } }).select("_id").limit(20).lean();
  for (const record of stale) await settleCharacterUsage(record._id, { status: "failed", error: "CHARACTER_AI_JOB_TIMED_OUT" });
}
