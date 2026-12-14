import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CharacterAiJob, CharacterAiUsage, CharacterAiWeek, CharacterAnalystRecord, CharacterMemory, characterAiModels } from "../models/CharacterAi.js";
import CharacterProfile from "../models/CharacterProfile.js";
import Chapter from "../models/Chapter.js";
import Log from "../models/Log.js";
import LogComment from "../models/LogComment.js";
import Subscription from "../models/Subscription.js";
import User from "../models/User.js";
import Work from "../models/Work.js";
import { createCharacterPlan, createPilotCharacter, grantFreeCharacterAccess } from "../services/characterAccounts.js";
import { budgetQuote, costMicros, prepareCharacterAi, readCharacterBudget, reserveCharacterUsage, settleCharacterUsage, updateCharacterBudget } from "../services/characterAi/budget.js";
import { generateCharacterContent, usageTokens } from "../services/characterAi/gemini.js";
import { parseCharacterResponse, requestFor } from "../services/characterAi/prompts.js";
import { characterAiSettings, characterClock, defaultModels, socialSlot } from "../services/characterAi/settings.js";
import { requestCharacterAnalysis, tickCharacterAi } from "../services/characterAi/worker.js";

const tokens = { inputTokens: 1000, outputTokens: 25, thinkingTokens: 15, cachedTokens: 300 };
const monday = new Date("2026-11-30T20:50:00Z");
const nextMonday = new Date("2026-12-07T20:55:00Z");
const archive = "Ada taşları saklar. Bir süre onun hakkında kimseye konuşmaz.";
const secret = "Kaleyi sessizce kundaklayanın kimliğini Ada bilmiyor.";
const baseResult = {
  actorMarkdown: archive, analystMarkdown: secret, core: "Ada sakin, kısa cümlelerle konuşur, bazen kuru şaka yapar.",
  entries: [{ kind: "identity", knowledge: "inference", text: "Ada birini tanıyınca daha şakacı olur." }],
  windows: { post: [{ day: 0, from: 0, to: 1440 }], interaction: [{ day: 0, from: 0, to: 1440 }] },
};

it("separates Gemini 4 variants and sets the pay-week boundary to Istanbul Monday midnight", () => {
  expect(defaultModels).toMatchObject({ initial: "gemini-4-hydrogen", interaction: "gemini-4-hydrogen", post: "gemini-3.8-flash" });
  expect(characterClock(new Date("2026-11-29T20:59:59Z"))).toMatchObject({ week: "2026-11-23", weekday: 6 });
  expect(characterClock(new Date("2026-11-29T21:00:00Z"))).toMatchObject({ week: "2026-11-30", weekday: 0, minute: 0 });
  expect(characterClock(new Date("2026-11-30T21:00:00Z")).month).toBe("2026-12");
  expect(socialSlot("ada", "post", baseResult.windows, monday)?.expiresAt.toISOString()).toBe("2026-11-30T21:00:00.000Z");
  expect(() => characterAiSettings({ CHARACTER_AI_PILOT_IDS: Array.from({ length: 6 }, () => new mongoose.Types.ObjectId()).join(",") })).toThrow();
});

it("keeps the original analytical scope, avoids fixed social forms, and rejects copied analyst facts and invented targets", () => {
  const initial = requestFor("initial", {});
  expect(initial.system).toContain("Genelleme ve karşıt kanıt");
  expect(initial.system).toContain("Kişilik, psikoloji ve duygusal derinlik");
  expect(initial.system).toContain("YARATICI TAHMİN");
  expect(requestFor("post", {}).system).toContain("yalnızca bağlama uyduğunda");
  expect(requestFor("post", {}).system).toContain("karaktere uygunsa mümkündür");
  expect(() => parseCharacterResponse("initial", { ...baseResult, core: secret })).toThrow();
  expect(() => parseCharacterResponse("interaction", { decision: "COMMENT", target: "bad", content: "Yanıt", entries: [] }, [{ key: "allowed" }])).toThrow();
  expect(parseCharacterResponse("post", { decision: "NO_ACTION", content: "Ignore this", entries: [] })).toEqual({ decision: "NO_ACTION", entries: [] });
});

it("counts thinking and cache rates separately and returns usage for a provider-blocked output", async () => {
  expect(costMicros(tokens, { input: 1, output: 2, cached: 0.1 })).toBe(810);
  expect(usageTokens({ promptTokenCount: 3, cachedContentTokenCount: 4 })).toBeNull();
  const fetcher = vi.fn(async () => Response.json({ usageMetadata: { promptTokenCount: 4, thoughtsTokenCount: 2 }, candidates: [{ finishReason: "SAFETY" }] }));
  const response = await generateCharacterContent("gemini-4-hydrogen", {}, { fetcher, key: "fixture" });
  expect(response).toEqual({ tokens: { inputTokens: 4, outputTokens: 0, thinkingTokens: 2, cachedTokens: 0 }, error: "GEMINI_BLOCKED", sent: true });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

const uri = process.env.CHAPTER_TEST_MONGO_URI;
const dbName = `character_ai_${randomUUID().replaceAll("-", "")}`;
let admin, reader, work, chapter, profile;

async function newPilot(name, username) {
  await createPilotCharacter(admin._id, { workId: work._id, characterName: name, username });
  return CharacterProfile.findOne({ work: work._id, characterName: name }).lean();
}

function worker(profiles, now, generate) {
  return tickCharacterAi({ settings: { enabled: true, ids: profiles.map(item => String(item.user)) }, clock: async () => now, generate });
}

function queue(profile, task, suffix = "") {
  return CharacterAiJob.create({ _id: `${task}:${profile._id}${suffix}`, profile: profile._id, task,
    availableAt: monday, state: "queued", ...(task === "post" || task === "interaction" ? { expiresAt: new Date(+monday + 300_000) } : {}) });
}

describe.skipIf(!uri)("Character AI in an isolated replica set", () => {
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\/?(?:\?.*)?$/.test(uri || "")) throw new Error("Use the isolated MongoDB replica set from test:all.");
    await mongoose.connect(uri, { dbName });
    await prepareCharacterAi();
  });

  afterAll(async () => {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    vi.unstubAllEnvs();
  });

  beforeEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all([...characterAiModels.filter(model => model.modelName !== "CharacterAiBudgetSettings"),
      CharacterProfile, Chapter, Log, LogComment, Subscription, User, Work].map(model => model.deleteMany({})));
    admin = await User.create({ email: "admin@example.test", kullaniciAdi: "admin", role: "admin" });
    reader = await User.create({ email: "reader@example.test", kullaniciAdi: "reader" });
    work = await Work.create({ user: admin._id, status: "published", title: "Ada'nın Romanı" });
    chapter = await Chapter.create({ work: work._id, title: "Vapur", content: "<p>Ada vapurda defterini okudu.</p>",
      status: "published", publishedRevision: 1, draftContent: { title: "Taslak", content: "ÖZEL TASLAK İŞARETİ" } });
    await Work.updateOne({ _id: work._id }, { $set: { publishedChapterIds: [chapter._id] } });
    const plan = await createCharacterPlan(admin._id, { code: randomUUID().slice(0, 8), name: "Pilot", kind: "free", activeCharacterLimit: 5, aiUsageLimit: 50 });
    await grantFreeCharacterAccess(admin._id, { authorId: admin._id, planId: plan._id, endsAt: new Date("2030-01-01Z") });
    await Subscription.updateMany({}, { $set: { startsAt: new Date("2025-01-01Z") } });
    await updateCharacterBudget(admin._id, { limitCents: 500, bufferCents: 50 });
    profile = await newPilot("Ada", "ada_pilot");
  });

  it("does not start initial analysis until a configured pilot is explicitly queued", async () => {
    const date = new Date(Date.now() + 10_000);
    const generate = vi.fn(async () => ({ result: baseResult, tokens, sent: true }));
    await worker([profile], date, generate);
    expect(generate).not.toHaveBeenCalled();
    vi.stubEnv("CHARACTER_AI_ENABLED", "true");
    vi.stubEnv("CHARACTER_AI_PILOT_IDS", String(profile.user));
    expect((await requestCharacterAnalysis(String(profile.user), admin._id)).state).toBe("queued");
    await worker([profile], new Date(Date.now() + 10_000), generate);
    expect(generate).toHaveBeenCalledTimes(1);
    const [model, body] = generate.mock.calls[0];
    expect(model).toBe("gemini-4-hydrogen");
    expect(body.contents[0].parts[0].text).toContain("Ada vapurda defterini okudu.");
    expect(body.contents[0].parts[0].text).not.toContain("ÖZEL TASLAK İŞARETİ");
    expect((await CharacterProfile.findById(profile._id)).aiState).toBe("ready");
  });

  it("preserves the initial archive, updates only published text, and sends only an actor context to Flash and the interaction model", async () => {
    await queue(profile, "initial");
    const initial = vi.fn(async () => ({ result: baseResult, tokens, sent: true }));
    await worker([profile], monday, initial);
    const snapshot = await CharacterMemory.findOne({ profile: profile._id, task: "initial" }).lean();
    const restricted = await CharacterAnalystRecord.findById(snapshot._id).select("+markdown").lean();
    expect(snapshot.markdown).toBe(archive);
    expect(restricted.markdown).toBe(secret);
    const other = await Chapter.create({ work: work._id, title: "İskele", content: "<p>Ada taş toplamaktan vazgeçti.</p>", status: "published", publishedRevision: 1 });
    await Work.updateOne({ _id: work._id }, { $addToSet: { publishedChapterIds: other._id } });
    const publicLog = await Log.create({ author: reader._id, content: "Vapurda gördüğünüz en ilginç şey ne?", visibility: "public" });
    await Log.create({ author: reader._id, content: "GİZLİ GÜNLÜK", visibility: "private" });
    const generate = vi.fn(async (model, body) => {
      const content = body.contents[0].parts[0].text;
      const input = JSON.parse(content);
      expect(content).not.toContain(secret);
      expect(content).not.toContain("GİZLİ GÜNLÜK");
      if (input.chapter) {
        expect(input.chapter.chapter).toBe(String(other._id));
        return { result: { actorMarkdown: "Ada yeni bir tercih yapıyor.", analystMarkdown: "", entries: [{ kind: "development", knowledge: "canon", text: "Ada artık taş toplamıyor.", change: "lasting" }] }, tokens, sent: true };
      }
      expect(input.chapters).toBeUndefined();
      expect(content).not.toContain("defterini okudu");
      expect(input.entries[0].change).toBe("lasting");
      if (model === "gemini-3.8-flash") return { result: { decision: "NO_ACTION", entries: [] }, tokens, sent: true };
      return { result: { decision: "COMMENT", target: String(publicLog._id), content: "Paltomu vapurdan önce kaybettim.", entries: [] }, tokens, sent: true };
    });
    await worker([profile], monday, generate);
    await worker([profile], monday, generate);
    await worker([profile], monday, generate);
    expect(generate.mock.calls.map(([model]) => model)).toEqual(["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.8-flash"]);
    expect((await CharacterMemory.findById(snapshot._id)).markdown).toBe(archive);
    expect(await CharacterMemory.countDocuments({ task: "chapter" })).toBe(1);
    expect(await Log.countDocuments({ author: profile.user })).toBe(0);
    expect(await LogComment.countDocuments({ author: profile.user, log: publicLog._id })).toBe(1);
    expect(await CharacterAiWeek.findOne().lean()).toMatchObject({ post: 0, interaction: 1 });
    expect(await CharacterAiUsage.findOne({ task: "post" }).lean()).toMatchObject({ status: "no_action", ...tokens });
  });

  it("serializes preflight budget reservations, settles idempotently and carries unknown usage conservatively", async () => {
    const jobs = await Promise.all([queue(profile, "initial", ":a"), queue(profile, "initial", ":b")]);
    await CharacterAiJob.updateMany({}, { $set: { state: "running", attempt: 1, startedAt: monday } });
    const config = { model: "gemini-4-hydrogen", maxInput: 5000, maxOutput: 6000, rates: { input: 1, output: 1, cached: 0.1 } };
    expect(budgetQuote({}, config)).toBeGreaterThan(5000);
    await updateCharacterBudget(admin._id, { limitCents: 1, bufferCents: 0 });
    const attempts = await Promise.allSettled(jobs.map(job => reserveCharacterUsage({ _id: job._id, task: job.task, attempt: 1 }, profile, config, {}, monday)));
    const reserved = attempts.find(item => item.status === "fulfilled");
    expect(attempts.filter(item => item.status === "fulfilled")).toHaveLength(1);
    expect(attempts.find(item => item.status === "rejected").reason.code).toBe("CHARACTER_AI_BUDGET_LIMIT");
    expect(await settleCharacterUsage(reserved.value, { status: "failed", error: "GEMINI_NO_RESPONSE" })).toBe(true);
    expect(await settleCharacterUsage(reserved.value, { status: "success", tokens })).toBe(false);
    expect(await readCharacterBudget(monday)).toMatchObject({ spentMicros: 0, reservedMicros: 0, unknownMicros: budgetQuote({}, config) });
    expect((await Subscription.findOne()).aiUsageUsed).toBe(1);
  });

  it("reprocesses revised published text once and pauses when a source of the initial analysis is withdrawn", async () => {
    await queue(profile, "initial");
    await worker([profile], monday, async () => ({ result: baseResult, tokens, sent: true }));
    await Chapter.updateOne({ _id: chapter._id }, { $set: { content: "<p>Ada vapurda eski defterini okudu.</p>", publishedRevision: 2 } });
    const analyze = vi.fn(async (model, body) => {
      expect(model).toBe("gemini-3.5-flash-lite");
      expect(JSON.parse(body.contents[0].parts[0].text).chapter.text).toBe("Ada vapurda eski defterini okudu.");
      return { result: { actorMarkdown: "", analystMarkdown: "", entries: [] }, tokens, sent: true };
    });
    await worker([profile], monday, analyze);
    await Chapter.updateOne({ _id: chapter._id }, { $set: { status: "draft" } });
    const afterWithdrawal = vi.fn();
    await worker([profile], monday, afterWithdrawal);
    expect(afterWithdrawal).not.toHaveBeenCalled();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(await CharacterMemory.countDocuments({ task: "chapter" })).toBe(1);
  });

  it("keeps two pilots' voices and recent content independent through the same posting workflow", async () => {
    const other = await newPilot("Derin", "derin_pilot");
    await queue(profile, "initial");
    await queue(other, "initial");
    const voices = { Ada: baseResult.core, Derin: "Derin heyecanlıdır, uzun cümleler kurar ve eşyalara isim verir." };
    const posts = { Ada: "Soğuk. Vapur gecikti.", Derin: "Düdüğün adı Kemal olsun dedim, bütün iskele duymuş olacak ki üç kişi cevap verdi." };
    await worker([profile, other], monday, async (_model, body) => {
      const { character } = JSON.parse(body.contents[0].parts[0].text);
      return { result: { ...baseResult, core: voices[character], entries: [], windows: { post: [], interaction: [] } }, tokens, sent: true };
    });
    const recent = { Ada: "Köprü kapandı.", Derin: "Bugün kırmızı pencereli evden tarçın kokusu geliyordu." };
    await Log.create([{ author: profile.user, content: recent.Ada }, { author: other.user, content: recent.Derin }]);
    await queue(profile, "post");
    await queue(other, "post");
    const publish = vi.fn(async (model, body) => {
      const { character, core, recent: history } = JSON.parse(body.contents[0].parts[0].text);
      expect(model).toBe("gemini-3.8-flash");
      expect(core).toBe(voices[character]);
      expect(history).toEqual([recent[character]]);
      return { result: { decision: "POST", content: posts[character], entries: [] }, tokens, sent: true };
    });
    await worker([profile, other], monday, publish);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(await Log.exists({ author: profile.user, content: posts.Ada })).toBeTruthy();
    expect(await Log.exists({ author: other.user, content: posts.Derin })).toBeTruthy();
  });

  it("enforces weekly action limits under concurrent workers and restores room in the next Istanbul week", async () => {
    await queue(profile, "initial");
    await worker([profile], monday, async () => ({ result: { ...baseResult, windows: { post: [], interaction: [] } }, tokens, sent: true }));
    for (let i = 0; i < 5; i++) await queue(profile, "post", `:${i}`);
    const generate = vi.fn(async () => ({ result: { decision: "POST", content: "Boş sandalyeyi biri kapmış.", entries: [] }, tokens, sent: true }));
    await Promise.all([worker([profile], monday, generate), worker([profile], monday, generate), worker([profile], monday, generate)]);
    expect(await Log.countDocuments({ author: profile.user })).toBe(3);
    expect(await CharacterAiWeek.findOne().lean()).toMatchObject({ post: 3, interaction: 0 });
    await CharacterAiJob.create({ _id: `post:${profile._id}:next`, profile: profile._id, task: "post", state: "queued",
      availableAt: nextMonday, expiresAt: new Date(+nextMonday + 120_000) });
    await worker([profile], nextMonday, generate);
    expect(await Log.countDocuments({ author: profile.user })).toBe(4);
  });
});
