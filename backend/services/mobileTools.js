import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Note from '../models/Note.js';
import ExerciseDraft from '../models/ExerciseDraft.js';
import WorkNote from '../models/WorkNote.js';
import Character from '../models/Character.js';
import Plot from '../models/Plot.js';
import World from '../models/World.js';
import Work from '../models/Work.js';
import MobileToolCreation from '../models/MobileToolCreation.js';
import { lockActiveAccount } from './accountWrites.js';
import { sanitizeChapterHtml } from '../utils/sanitizeHtml.js';
import { notePlainText } from '../utils/richNote.js';

const definitions = {
  personal: { model: Note, fields: ['title', 'content'] },
  exercise: { model: ExerciseDraft, fields: ['title', 'content'] },
  notes: { model: WorkNote, fields: ['title', 'body'] },
  characters: { model: Character, fields: ['name', 'role', 'tagline', 'notes'] },
  scenes: { model: Plot, array: 'scenes', fields: ['title', 'description', 'goal', 'act', 'status', 'draftText', 'characters', 'volume'] },
  world: { model: World, fields: ['name', 'description', 'notes'] },
};
const fail = (status, message, current) => Object.assign(new Error(message), { status, ...(current ? { current } : {}) });
const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const stable = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const hash = value => crypto.createHash('sha256').update(stable(value)).digest('hex');
const plainHtml = value => value ? `<p>${String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r\n?/g, '\n').replaceAll('\n', '<br>')}</p>` : '';
function storageValues(ctx, data) {
  const field = ctx.kind === 'personal' ? 'content' : ctx.kind === 'notes' ? 'body' : null;
  if (!field) return data;
  const plain = notePlainText(data[field]);
  return { ...data, [field]: plain, [field === 'content' ? 'mobileRichContent' : 'mobileRichBody']: { html: data[field], plain } };
}

async function context(userId, kind, workId, category) {
  const definition = Object.hasOwn(definitions, kind) ? definitions[kind] : null;
  if (!definition) throw fail(400, 'Geçersiz araç.');
  if (!['personal', 'exercise'].includes(kind)) {
    if (!validId(workId) || !await Work.exists({ _id: workId, user: userId })) throw fail(403, 'Bu esere erişimin yok.');
  }
  if (kind === 'world' && !['locations', 'timeline', 'rules', 'notes'].includes(category)) throw fail(400, 'Geçersiz dünya kategorisi.');
  if (kind === 'exercise' && (workId || typeof category !== 'string' || !/^atelier-[a-z0-9-]{1,80}$/.test(category))) throw fail(400, 'Geçersiz egzersiz.');
  const filter = kind === 'exercise' ? { user: userId, category }
    : kind === 'personal' ? { user: userId } : kind === 'notes' ? { workId } : kind === 'characters' ? { user: userId, work: workId } : { work: workId };
  return { ...definition, kind, filter, array: kind === 'world' ? category : definition.array };
}
function values(ctx, item) {
  return Object.fromEntries(ctx.fields.map(key => {
    if (key === 'characters') return [key, (item[key] || []).map(String)];
    if (ctx.kind !== 'exercise' && (key === 'content' || key === 'body')) {
      const rich = item[key === 'content' ? 'mobileRichContent' : 'mobileRichBody'];
      // Legacy edits can update the plain field on its own. Ignore old formatting after those edits.
      return [key, rich?.plain === item[key] ? rich.html : plainHtml(item[key] || '')];
    }
    return [key, item[key] || ''];
  }));
}
function snapshot(ctx, parent, item) {
  return { recordId: String(item._id), data: values(ctx, item), version: hash({ item }),
    ...(ctx.kind === 'exercise' && { category: item.category, editedAt: Number(item.updatedAt), exercise: item.exercise }) };
}
async function locate(ctx, recordId, session = null) {
  const parent = await ctx.model.findOne(ctx.array ? ctx.filter : { ...ctx.filter, _id: recordId }).session(session).lean();
  const item = ctx.array ? parent?.[ctx.array]?.find(entry => String(entry._id) === recordId) : parent;
  return item ? { parent, item } : null;
}
async function createOnce(ctx, id, user, data) {
  await MobileToolCreation.init();
  const create = () => mongoose.connection.transaction(async session => {
    await lockActiveAccount(user, session);
    if (!['personal', 'exercise'].includes(ctx.kind) && !await Work.exists({ _id: ctx.filter.work || ctx.filter.workId, user }).session(session))
      throw fail(403, 'Bu esere erişimin yok.');
    const receipt = await MobileToolCreation.findOneAndUpdate({ _id: id, user }, { $setOnInsert: { user } }, {
      session, upsert: true, new: true, includeResultMetadata: true,
    });
    const existing = await locate(ctx, id, session);
    if (existing) return existing;
    if (receipt.lastErrorObject.updatedExisting) throw fail(410, 'Kayıt daha önce silinmiş. Cihaz taslağın korunuyor.');

    if (ctx.array) {
      let parent = await ctx.model.findOne(ctx.filter).session(session).lean();
      if (!parent) [parent] = await ctx.model.create([ctx.filter], { session });
      const entries = parent[ctx.array] || [];
      const order = ctx.kind === 'scenes' ? Math.max(-1, ...entries.filter(s => s.act === data.act).map(s => s.order || 0)) + 1 : entries.length;
      await ctx.model.updateOne({ _id: parent._id }, {
        $push: { [ctx.array]: { _id: id, ...data, order } }, $inc: { __v: 1 },
      }, { session, runValidators: true });
    } else {
      await ctx.model.create([{ _id: id, ...ctx.filter, ...storageValues(ctx, data) }], { session });
    }
    return locate(ctx, id, session);
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });

  try { return await create(); }
  catch (error) {
    // A competing first write may finish before Mongo can retry the snapshot.
    if (error.code !== 11000) throw error;
    return create();
  }
}
export async function readMobileTool(userId, kind, recordId, options = {}) {
  if (options.ownerId && options.ownerId !== userId) throw fail(403, 'Oturum değişti.');
  if (!validId(recordId)) throw fail(400, 'Geçersiz kayıt.');
  const ctx = await context(userId, kind, options.workId, options.category);
  const found = await locate(ctx, recordId);
  if (!found) throw fail(404, 'Kayıt bulunamadı. Cihaz taslağın korunuyor.');
  return snapshot(ctx, found.parent, found.item);
}

export async function listExerciseAttempts(userId, { before, ownerId } = {}) {
  if (ownerId && ownerId !== userId) throw fail(403, 'Oturum değişti.');
  if (before && !validId(before)) throw fail(400, 'Geçersiz arşiv konumu.');
  const limit = 50;
  const rows = await ExerciseDraft.find({ user: userId, ...(before && { _id: { $lt: before } }) })
    .sort({ _id: -1 }).limit(limit + 1).lean();
  const items = rows.slice(0, limit).map(({ _id, category, title, content = '', updatedAt, exercise }) => {
    const richText = exercise?.richText ?? /<(?:p|div|br|h[1-3]|ul|ol|li|blockquote|span|strong|b|i|em|u|s|strike|del)(?:\s|\/?>)/i.test(content);
    const text = richText ? notePlainText(content) : content;
    return { recordId: String(_id), category, title, editedAt: Number(updatedAt), words: text.trim().split(/\s+/).filter(Boolean).length,
      completedAt: exercise?.completedAt, elapsedMs: exercise?.elapsedMs };
  });
  return { items, nextBefore: rows.length > limit ? items.at(-1).recordId : null };
}

function cleanExercise(input) {
  const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'Geçersiz egzersiz bilgisi.');
  const { duration, completedAt, elapsedMs, richText, timer, brief } = input;
  if ((duration !== undefined && ![3, 5, 7, 10, 15, 20, 'free'].includes(duration))
      || (completedAt !== undefined && !validTime(completedAt))
      || (elapsedMs !== undefined && (!validTime(elapsedMs) || elapsedMs > 20 * 60_000))
      || (richText !== undefined && typeof richText !== 'boolean')) throw fail(400, 'Geçersiz egzersiz bilgisi.');
  const result = Object.fromEntries(Object.entries({ duration, completedAt, elapsedMs, richText }).filter(([, value]) => value !== undefined));
  if (timer !== undefined) {
    if (timer?.phase === 'running' && validTime(timer.endsAt)) result.timer = { phase: 'running', endsAt: timer.endsAt };
    else if (timer?.phase === 'paused' && validTime(timer.remainingMs) && timer.remainingMs <= 20 * 60_000)
      result.timer = { phase: 'paused', remainingMs: timer.remainingMs };
    else if (timer?.phase === 'finished') result.timer = { phase: 'finished' };
    else throw fail(400, 'Geçersiz zamanlayıcı.');
  }
  if (brief !== undefined) {
    if (!['title', 'prompt', 'constraints'].every(key => typeof brief?.[key] === 'string' && brief[key].length <= 6000))
      throw fail(400, 'Geçersiz egzersiz yönergesi.');
    result.brief = { title: brief.title, prompt: brief.prompt, constraints: brief.constraints };
  }
  return result;
}

async function cleanValues(ctx, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'Geçersiz içerik.');
  const data = {};
  for (const key of ctx.fields) {
    if (key === 'characters') {
      if (!Array.isArray(input[key]) || input[key].some(id => !validId(id))) throw fail(400, 'Geçersiz karakter seçimi.');
      const ids = [...new Set(input[key])];
      if (await Character.countDocuments({ ...ctx.filter, _id: { $in: ids } }) !== ids.length) throw fail(400, 'Karakterler bu esere ait olmalı.');
      data[key] = ids; continue;
    }
    if (typeof input[key] !== 'string') throw fail(400, 'Metin alanı geçersiz.');
    const limit = key === 'content' || key === 'body' ? 500000 : key === 'draftText' ? 50000 : key === 'goal' ? 500 : key === 'title' && ctx.kind === 'scenes' ? 200 : 10000;
    if (input[key].length > limit) throw fail(400, 'Metin izin verilen uzunluğu aşıyor.');
    data[key] = ctx.kind !== 'exercise' && (key === 'content' || key === 'body') ? sanitizeChapterHtml(input[key]) : input[key];
    if (['title', 'name', 'act'].includes(key)) data[key] = data[key].trim();
  }
  if (!(data.title || data.name)?.trim()) throw fail(400, 'Başlık veya ad gerekli.');
  if (ctx.kind === 'scenes' && (!data.act || !['idea', 'drafting', 'writing', 'done'].includes(data.status))) throw fail(400, 'Geçersiz sahne durumu veya perde.');
  return data;
}
export async function saveMobileTool(userId, kind, body = {}) {
  const { recordId, draftId, expectedVersion, workId, category, ownerId } = body;
  if (ownerId && ownerId !== userId) throw fail(403, 'Oturum değişti.');
  const ctx = await context(userId, kind, workId, category);
  if (typeof draftId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(draftId) || (recordId && !validId(recordId))) throw fail(400, 'Geçersiz taslak kimliği.');
  // Stable IDs make a retried creation safe when the first response was lost.
  const id = recordId || hash({ userId, kind, workId: workId || '', category: category || '', draftId }).slice(0, 24);
  const found = recordId || kind === 'scenes' ? await locate(ctx, id) : null;
  if (kind === 'scenes' && (!body.data || typeof body.data !== 'object' || Array.isArray(body.data))) throw fail(400, 'Geçersiz içerik.');
  const input = kind === 'scenes' ? { ...(found ? values(ctx, found.item) : { volume: '' }), ...body.data } : body.data;
  const data = await cleanValues(ctx, input);
  const exercise = kind === 'exercise' && body.exercise !== undefined ? cleanExercise(body.exercise) : undefined;
  if (exercise?.richText) data.content = sanitizeChapterHtml(data.content);
  const matches = current => stable(current.data) === stable(data) &&
    (exercise === undefined || stable(current.exercise ?? {}) === stable(exercise));
  if (kind === 'scenes' && !['', 'short', 'medium', 'long'].includes(data.volume)) throw fail(400, 'Geçersiz sahne hacmi.');
  if (!recordId) {
    const saved = await createOnce(ctx, id, userId, exercise === undefined ? data : { ...data, exercise });
    const current = snapshot(ctx, saved.parent, saved.item);
    if (!matches(current)) throw fail(409, 'Bu taslağın daha önce kaydedilmiş başka bir sürümü var.', current);
    return current;
  }
  if (!found) throw fail(404, 'Kayıt silinmiş veya erişilemiyor. Cihaz taslağın korunuyor.');
  const current = snapshot(ctx, found.parent, found.item);
  if (typeof expectedVersion !== 'string' || !/^[a-f\d]{64}$/.test(expectedVersion)) throw fail(400, 'Kayıt sürümü gerekli.');
  if (expectedVersion !== current.version) {
    if (matches(current)) return current;
    throw fail(409, 'Kayıt başka bir cihazda değişmiş. İki sürüm de korunuyor.', current);
  }
  const previous = Object.fromEntries(ctx.fields.map(key => [key, found.item[key] === undefined ? { $exists: false } : { $eq: found.item[key] }]));
  const filter = { _id: found.parent._id, ...ctx.filter,
    ...(ctx.array ? { [ctx.array]: { $elemMatch: { _id: id, ...previous, updatedAt: found.item.updatedAt } } }
      : { ...previous, updatedAt: found.parent.updatedAt, __v: found.parent.__v === undefined ? { $exists: false } : found.parent.__v }) };
  const changed = kind === 'scenes' ? Object.fromEntries(Object.entries(data).filter(([key, value]) => stable(value) !== stable(current.data[key]))) : data;
  const patch = ctx.array ? Object.fromEntries(Object.entries({ ...changed, updatedAt: new Date() }).map(([key, value]) => [`${ctx.array}.$.${key}`, value]))
    : storageValues(ctx, exercise === undefined ? data : { ...data, exercise });
  const updated = await ctx.model.findOneAndUpdate(filter, { $set: patch, $inc: { __v: 1 } }, { new: true, runValidators: true }).lean();
  if (!updated) {
    const latest = await locate(ctx, id);
    if (!latest) throw fail(404, 'Kayıt silinmiş. Cihaz taslağın korunuyor.');
    throw fail(409, 'Kayıt kaydetme sırasında değişmiş.', snapshot(ctx, latest.parent, latest.item));
  }
  return snapshot(ctx, updated, ctx.array ? updated[ctx.array].find(entry => String(entry._id) === id) : updated);
}
