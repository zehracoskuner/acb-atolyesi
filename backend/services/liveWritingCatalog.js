import { createHash, randomInt } from 'node:crypto';
import { exerciseById, exerciseCategories, exerciseDurations, exerciseLevels, writingExercises } from '../../shared/writingExercises.ts';

const recommended = new Set([
  'another-possibility', 'object-memory', 'color-over-time', 'perspective-object', 'dialogue',
  'self-deception', 'visible-seal', 'word-bank-change', 'thought-in-motion', 'shape-of-a-feeling',
]);

export function contentHash(data) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function exerciseContent(exercise) {
  const { id, title, category, level, duration, prompt, constraints, gain, hint, examples } = exercise;
  return { id, title, category, level, duration, prompt, constraints, gain, hint, examples: [...examples] };
}

export function readCatalog() {
  return {
    items: writingExercises.map(exercise => ({ ...exerciseContent(exercise), recommended: recommended.has(exercise.id) })),
    categories: exerciseCategories,
    levels: exerciseLevels,
    durations: exerciseDurations,
  };
}

export function snapshotExercise(id, now) {
  const exercise = exerciseById(id);
  if (!exercise) throw Object.assign(new Error('Ortak katalogdan geçerli bir egzersiz seçin.'), { status: 400 });
  const content = exerciseContent(exercise);
  return { ...content, contentHash: contentHash(content), capturedAt: now };
}

export function randomWorkshopExercise(now, excluded = []) {
  const unused = writingExercises.filter(item => !excluded.includes(item.id));
  const available = unused.length ? unused : writingExercises;
  const recommendedExercises = available.filter(item => recommended.has(item.id));
  const choices = recommendedExercises.length ? recommendedExercises : available;
  return snapshotExercise(choices[randomInt(choices.length)].id, now);
}

export function eventExercise(body, now, previous) {
  if (body.customExercise) {
    const raw = body.customExercise;
    const field = (key, max, required = false) => {
      const value = raw[key] ?? '';
      if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
        throw Object.assign(new Error('Özel egzersiz başlığını ve yönergesini kontrol edin.'), { status: 400 });
      }
      return value.trim();
    };
    const content = { id: 'custom', title: field('title',120,true), prompt: field('prompt',5000,true),
      constraints: field('constraints',2000), gain: field('gain',500), hint: field('hint',500), examples: [] };
    const hash = contentHash(content);
    return previous?.contentHash === hash ? previous : { ...content, contentHash: hash, capturedAt: now };
  }
  if (body.exerciseId == null && body.organizationKind) return null;
  if (body.exerciseId === previous?.id && previous) return previous;
  return snapshotExercise(body.exerciseId, now);
}

export function exerciseRevealConfig(input, startsAt) {
  if (!input) return { mode: 'start' };
  const { mode, minutes, at } = input;
  if (mode === 'manual' || mode === 'start') return { mode };
  if (mode === 'offset' && [5,10,15].includes(minutes)) return { mode, minutes };
  if (mode === 'scheduled' && typeof at === 'string' && /Z$|[+-]\d\d:\d\d$/.test(at) &&
      Number.isFinite(Date.parse(at)) && new Date(at) <= startsAt) return { mode, at: new Date(at) };
  throw Object.assign(new Error('Geçerli bir egzersiz açıklama zamanı seçin.'), { status: 400 });
}

export function effectiveExerciseReveal(event) {
  if (event.exerciseReveal?.mode === 'scheduled') return event.exerciseReveal.at;
  if (event.exerciseReveal?.mode === 'offset') return new Date(+event.startsAt - event.exerciseReveal.minutes * 60000);
  return null;
}

export function publicExercise(event) {
  if (!event.exercise || !(event.exerciseRevealedAt || (event.writingStartedAt && event.exerciseReveal?.mode !== 'manual'))) return null;
  const { title, prompt, constraints, gain, category, level, hint, examples } = event.exercise;
  return { title, prompt, constraints, gain, category, level,
    ...(event.settings?.allowHint && { hint }), ...(event.settings?.allowExamples && { examples }) };
}
