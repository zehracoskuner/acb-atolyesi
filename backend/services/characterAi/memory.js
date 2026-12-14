import Work from "../../models/Work.js";
import Chapter from "../../models/Chapter.js";
import { CharacterAnalystRecord, CharacterMemory } from "../../models/CharacterAi.js";
import { digest, readerBlocks } from "../readerContent.js";
import { analysisVersion } from "./prompts.js";

export const sourceKey = source => `${source.chapter}:${source.hash}`;

export async function publishedCharacterSource(profile, session = null) {
  const work = await Work.findOne({ _id: profile.work, user: profile.author, status: "published" })
    .select("title publishedChapterIds").session(session).lean();
  if (!work) return null;
  const records = await Chapter.find({ _id: { $in: work.publishedChapterIds }, work: work._id, status: "published", moderationHold: { $ne: true } })
    .select("title content order publishedRevision").sort({ order: 1, _id: 1 }).session(session).lean();
  const chapters = records.map(({ _id, title, content, order, publishedRevision }) => ({ chapter: _id,
    hash: digest(JSON.stringify([title, content])), revision: publishedRevision ?? 0, title, content, order }));
  return { title: work.title, chapters };
}

export const actorChapter = ({ chapter, title, content, order }) => ({
  chapter: String(chapter), title, text: readerBlocks(content || "").map(block => block.text).filter(Boolean).join("\n\n"), order,
});

export function indexedEntries(entries, now, source) {
  return entries.map(({ durationHours, ...entry }) => ({ ...entry, source,
    expiresAt: durationHours ? new Date(+now + durationHours * 3_600_000) : undefined }));
}

export async function actorMemory(profile, source, now) {
  const initial = await CharacterMemory.findOne({ profile: profile._id, task: "initial" }).select("core windows entries sources").lean();
  if (!initial || !source) return { initial, ready: false, additions: [] };
  const updates = await CharacterMemory.find({ profile: profile._id, task: "chapter", initial: initial._id })
    .select("sources").lean();
  const current = new Set(source.chapters.map(sourceKey));
  const present = new Set(source.chapters.map(chapter => String(chapter.chapter)));
  const historical = [...initial.sources, ...updates.flatMap(update => update.sources)];
  // The core can contain observations drawn from any initial chapter.
  const withdrawn = initial.sources.some(chapter => !present.has(String(chapter.chapter)));
  const processed = new Set(historical.map(sourceKey));
  const additions = source.chapters.filter(chapter => !processed.has(sourceKey(chapter)));
  if (withdrawn || !current.size) return { initial, ready: false, additions: [] };
  const activeUpdates = updates.filter(update => update.sources.some(chapter => current.has(sourceKey(chapter)))).map(update => update._id);
  const matchingRecords = await CharacterMemory.find({ profile: profile._id, initial: initial._id,
    $or: [{ _id: { $in: activeUpdates } }, { task: { $in: ["post", "interaction"] } }],
  }).select("entries").sort({ createdAt: -1, _id: -1 }).limit(45).lean();
  const entries = [...matchingRecords.flatMap(record => record.entries), ...initial.entries].filter(entry => !entry.expiresAt || +entry.expiresAt > +now);
  return { initial, ready: !additions.length, additions, entries };
}

export function selectCharacterContext(memory, topics = "", { maxBytes = 3100, limit = 12 } = {}) {
  const words = text => new Set(text.toLocaleLowerCase("tr").match(/\p{L}{4,}/gu) || []);
  const relevant = words(topics);
  const scored = (memory.entries || []).map((entry, index) => {
    const overlap = [...words(entry.text)].filter(word => relevant.has(word)).length;
    return { entry, score: Math.min(overlap, 4) * 2 + (entry.kind === "mood" ? 4 : 0) + (entry.change === "correction" || entry.change === "lasting" ? 4 : 0) - index / 50 };
  }).sort((a, b) => b.score - a.score);
  const kinds = new Map();
  const seen = new Set();
  const entries = [];
  let remaining = maxBytes;
  for (const { entry: { text, kind, knowledge, change } } of scored) {
    if (seen.has(text) || (kinds.get(kind) || 0) >= 3) continue;
    const item = { kind, knowledge, text, ...(change ? { change } : {}) };
    const bytes = Buffer.byteLength(JSON.stringify(item), "utf8") + 1;
    if (bytes > remaining) continue;
    entries.push(item);
    seen.add(text);
    kinds.set(kind, (kinds.get(kind) || 0) + 1);
    remaining -= bytes;
    if (entries.length === limit) break;
  }
  return { core: memory.initial.core, entries };
}

// The analyst record is written alongside the actor snapshot. It is never queried
// by the social worker, included in an API response, or appended to actor context.
export async function saveCharacterAnalysis({ profile, job, model, result, sources, initial, now, session }) {
  const [record] = await CharacterMemory.create([{
    profile: profile._id, task: job.task, model, promptVersion: analysisVersion, markdown: result.actorMarkdown,
    core: result.core, windows: result.windows, entries: indexedEntries(result.entries, now, sources.length === 1 ? sourceKey(sources[0]) : undefined),
    sources: sources.map(({ chapter, hash, revision }) => ({ chapter, hash, revision })), initial: initial?._id,
  }], { session });
  await CharacterAnalystRecord.create([{
    _id: record._id, profile: profile._id, markdown: result.analystMarkdown,
  }], { session });
}
