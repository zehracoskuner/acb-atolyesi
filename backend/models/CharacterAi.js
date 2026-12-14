import mongoose from "mongoose";

const { Schema } = mongoose;
const { ObjectId } = Schema.Types;
const ref = { type: ObjectId, ref: "CharacterProfile", required: true };
const tasks = ["initial", "chapter", "post", "interaction"];
const source = new Schema({ chapter: ObjectId, revision: Number, hash: String }, { _id: false });
const entry = new Schema({
  kind: String, knowledge: String, text: String, source: String, change: String, expiresAt: Date,
}, { _id: false });

const memory = new Schema({
  profile: ref, task: { type: String, enum: tasks, required: true },
  model: String, promptVersion: String, markdown: String,
  // Only the compact core and selected entries are loaded for performance.
  core: String, windows: Schema.Types.Mixed, entries: [entry], sources: [source],
  initial: ObjectId, action: ObjectId,
}, { timestamps: true });
memory.index({ profile: 1, task: 1, createdAt: -1 });
memory.index({ profile: 1 }, { unique: true, partialFilterExpression: { task: "initial" } });

const analyst = new Schema({ _id: { type: ObjectId, required: true }, profile: ref, markdown: { type: String, default: "", select: false } }, { timestamps: true });
analyst.index({ profile: 1, createdAt: -1 });

const job = new Schema({
  _id: String, profile: ref, task: { type: String, enum: tasks, required: true },
  state: { type: String, enum: ["queued", "running", "completed", "failed", "skipped"], required: true },
  source, requestedBy: ObjectId, attempt: { type: Number, default: 0 },
  availableAt: Date, expiresAt: Date, startedAt: Date, finishedAt: Date,
  outcome: String, action: ObjectId,
}, { timestamps: true });
job.index({ state: 1, availableAt: 1 });
job.index({ profile: 1, task: 1, state: 1 });

const usage = new Schema({
  _id: String, profile: ref, job: String, month: String, model: String, task: String,
  status: { type: String, enum: ["reserved", "success", "no_action", "failed", "unknown"], required: true },
  reservedAt: Date, reservedMicros: Number, costMicros: Number, inputTokens: Number, outputTokens: Number,
  thinkingTokens: Number, cachedTokens: Number, errorCode: String, rates: Schema.Types.Mixed,
}, { timestamps: true });
usage.index({ month: 1, createdAt: -1 });
usage.index({ status: 1, reservedAt: 1 });

export const CharacterMemory = mongoose.model("CharacterMemory", memory);
export const CharacterAnalystRecord = mongoose.model("CharacterAnalystRecord", analyst);
export const CharacterAiJob = mongoose.model("CharacterAiJob", job);
export const CharacterAiUsage = mongoose.model("CharacterAiUsage", usage);
export const CharacterAiWeek = mongoose.model("CharacterAiWeek", new Schema({ _id: String, post: Number, interaction: Number }));
export const CharacterAiBudgetSettings = mongoose.model("CharacterAiBudgetSettings", new Schema({
  _id: String, limitCents: Number, bufferCents: Number, revision: Number, updatedBy: ObjectId,
}, { timestamps: true }));
export const CharacterAiBudgetMonth = mongoose.model("CharacterAiBudgetMonth", new Schema({
  _id: String, spentMicros: Number, reservedMicros: Number, unknownMicros: Number, overrun: Boolean,
}));

export const characterAiModels = [CharacterMemory, CharacterAnalystRecord, CharacterAiJob, CharacterAiUsage,
  CharacterAiWeek, CharacterAiBudgetSettings, CharacterAiBudgetMonth];
