import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { recommendExercise } from '../../shared/exerciseRecommendations';
import { writingExercises as sharedWritingExercises } from '../../shared/writingExercises';
import { exerciseTime } from '../src/exerciseTimer';
import { dailyExercise, exerciseById, exerciseCategories, exerciseDurations, exerciseLevels, filterExercises,
  exerciseSessionBrief, exerciseSessionDuration, exerciseSkills, randomExercise, writingExercises, type ExerciseCategory } from '../src/writingExercises';

const legacyIds = [
  'room', 'sound-interval', 'station-tide', 'cold-crossing', 'empty-factory', 'scent-arrival',
  'dialogue', 'key-negotiation', 'silent-answer', 'shared-phrase', 'speaker-voices', 'overheard-promise',
  'bag', 'small-injustice', 'borrowed-coat', 'private-ritual', 'old-rule', 'former-friend',
  'last-ferry', 'consequence-chain', 'visible-seal', 'changed-objective', 'planted-tool',
  'viewpoint', 'limited-witness', 'unreliable-postcard', 'narrative-distance', 'old-narrator', 'chorus-voice',
  'scarcity-rule', 'bridge-border', 'public-calendar', 'repair-institution', 'layered-place',
  'sentence-rhythm', 'precise-verbs', 'extended-image', 'intentional-ellipsis', 'lexical-register',
  'misdelivered-letter', 'found-footnote', 'constraint-collage', 'counterfactual-object', 'story-in-negative-space',
];

const existingIds = [
  ...legacyIds,
  'object-memory', 'three-textures', 'weather-through-action', 'unfamiliar-familiar', 'atmosphere-edit', 'light-in-motion',
  'shared-past', 'oblique-reply', 'unexpected-agreement', 'spoken-repair', 'subtext-edit', 'interrupted-telling',
  'proud-request', 'competence-mismatch', 'pattern-break', 'desire-and-need', 'credible-opponent', 'old-role-new-setting',
  'shifted-deadline', 'false-opening', 'reversible-choice', 'staged-disclosure', 'parallel-pressures', 'quiet-barrier',
  'external-camera', 'narrator-omission', 'pronoun-shift', 'free-indirect-speech', 'blind-spot', 'narrator-address',
  'mundane-technology', 'distance-cost', 'naming-and-status', 'ritual-dispute', 'language-gap', 'institution-side-effect',
  'style-shift', 'compression-pass', 'repetition-audit', 'paragraph-turn', 'anti-cliche-image', 'refrain-with-shift',
  'sideways-instructions', 'perspective-object', 'structural-inversion', 'word-bank-change', 'blank-page-score', 'single-vowel-limit',
];

const counts: Record<ExerciseCategory, number> = {
  description: 14, dialogue: 12, character: 13, plot: 11, viewpoint: 12, world: 11, style: 13, creative: 14,
};

describe('writing exercise catalogue and timer', () => {
  it('has 100 complete entries with the target distribution and preserves all 92 existing IDs', () => {
    expect(writingExercises).toBe(sharedWritingExercises);
    expect(writingExercises).toHaveLength(100);
    for (const field of ['id', 'title', 'prompt', 'hint', 'gain'] as const) {
      expect(new Set(writingExercises.map(exercise => exercise[field])).size).toBe(writingExercises.length);
    }
    for (const category of Object.keys(exerciseCategories) as ExerciseCategory[]) {
      expect(filterExercises(category)).toHaveLength(counts[category]);
      expect(new Set(filterExercises(category).map(exercise => exercise.level)).size).toBe(3);
    }
    for (const exercise of writingExercises) {
      expect(exercise.constraints.trim()).not.toBe('');
      expect(exercise.hint.trim()).not.toBe('');
      expect(exercise.gain.trim()).not.toBe('');
      expect(exercise.examples).toHaveLength(3);
      expect(new Set(exercise.examples.map(example => example.trim().toLocaleLowerCase('tr-TR'))).size).toBe(3);
      expect(exercise.examples.every(example => !!example.trim())).toBe(true);
      expect(exercise.skills.every(skill => !!exerciseSkills[skill])).toBe(true);
      expect(exercise.id).toMatch(/^[a-z0-9-]{1,80}$/);
      expect(exerciseCategories[exercise.category]).toBeDefined();
      expect(exerciseLevels[exercise.level]).toBeDefined();
      expect(exerciseDurations).toContain(exercise.duration);
    }
    expect(existingIds).toHaveLength(92);
    expect(writingExercises.slice(0, existingIds.length).map(exercise => exercise.id)).toEqual(existingIds);
    expect(exerciseById('room')?.legacyDuration).toBe(3);
    expect(exerciseById('viewpoint')?.legacyDuration).toBe(7);
    expect(new Set(writingExercises.map(exercise => exercise.duration))).toEqual(new Set(exerciseDurations));
  });

  it('keeps the Markdown catalogue aligned with all shared entries and restores archived wording', () => {
    const markdown = readFileSync(new URL('../YAZI_EGZERSIZLERI_KATALOGU.md', import.meta.url), 'utf8');
    const sections = markdown.split(/^## /m).slice(1);
    expect(sections).toHaveLength(Object.keys(counts).length);
    for (const [category, name] of Object.entries(exerciseCategories)) {
      const section = sections.find(value => value.startsWith(name + '\n')) ?? '';
      const entries = section.split(/^### /m).slice(1);
      const expected = filterExercises(category as ExerciseCategory);
      expect(entries).toHaveLength(expected.length);
      expected.forEach((exercise, index) => {
        const entry = entries[index] ?? '';
        expect(entry.startsWith(exercise.title + '\n')).toBe(true);
        for (const text of [exercise.id, exercise.prompt, exercise.constraints, exercise.gain, exercise.hint, ...exercise.examples]) {
          expect(entry).toContain(text);
        }
      });
    }
    const exercise = exerciseById('visible-seal')!;
    expect(exercise.title).toBe('Okurun bildiği sır');
    expect(exerciseSessionBrief(exercise, { data: { title: '' } }).title).toBe('Mühür açılmadan önce');
    const storedDuration = { exerciseDuration: 5 as const, exerciseTimer: { phase: 'paused' } };
    expect(exerciseSessionDuration(exerciseById('quiet-barrier')!, storedDuration)).toBe(5);
  });

  it('includes each new exercise in the unseen pool without resetting an existing suggestion history', () => {
    const additions = [
      ['color-over-time', 'description', 'starter', 10],
      ['shape-of-a-feeling', 'description', 'starter', 5],
      ['self-deception', 'character', 'intermediate', 15],
      ['thought-in-motion', 'style', 'intermediate', 15],
      ['ordinary-beauty', 'style', 'starter', 5],
      ['unlived-event', 'creative', 'intermediate', 15],
      ['another-possibility', 'creative', 'starter', 10],
      ['sentence-association', 'creative', 'starter', 5],
    ] as const;
    let history = { seen: existingIds as readonly string[], suggested: ['room'] as readonly string[], rounds: { all: existingIds } };
    const picked: string[] = [];
    for (const [id, category, level, duration] of additions) {
      expect(exerciseById(id)).toMatchObject({ category, level, duration });
      const suggestion = recommendExercise(history, writingExercises, undefined, undefined, () => 0)!;
      picked.push(suggestion.exercise.id);
      history = { ...suggestion.history, rounds: { all: [...(suggestion.history.rounds.all ?? [])] } };
    }
    expect(picked.sort()).toEqual(additions.map(([id]) => id).sort());
    expect(history.suggested).toContain('room');
  });

  it('combines filters and never offers the current exercise as an alternate', () => {
    const pool = filterExercises('dialogue', 'advanced');
    expect(pool.map(exercise => exercise.id)).toEqual(['shared-phrase', 'speaker-voices', 'subtext-edit']);
    expect(pool.every(exercise => exercise.category === 'dialogue' && exercise.level === 'advanced')).toBe(true);
    expect(randomExercise(pool, 'shared-phrase', () => 0)?.id).toBe('speaker-voices');
    expect(randomExercise(pool.slice(0, 1), 'shared-phrase')).toBeUndefined();
    expect(randomExercise([], 'room')).toBeUndefined();
  });

  it('keeps the daily selection stable until the next local calendar day', () => {
    const start = dailyExercise(new Date(2026, 11, 7, 0, 1));
    expect(dailyExercise(new Date(2026, 11, 7, 23, 59))).toBe(start);
    expect(dailyExercise(new Date(2026, 11, 8, 0, 0)).id).not.toBe(start.id);
    for (const base of [new Date(2026, 11, 7), new Date(1969, 11, 10)]) {
      const days = Date.UTC(base.getFullYear(), base.getMonth(), base.getDate()) / 86_400_000;
      for (let offset = 0; offset < legacyIds.length; offset++) {
        const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset);
        expect(dailyExercise(date).id).toBe(legacyIds[((days + offset) % legacyIds.length + legacyIds.length) % legacyIds.length]);
      }
    }
  });

  it('distinguishes a fresh prompt from older drafts and preserves legacy timer minutes', () => {
    const ferry = exerciseById('last-ferry')!;
    const legacy = { data: { title: '' } };
    expect(exerciseSessionBrief(ferry).title).toBe('Zamanla yarış');
    expect(exerciseSessionBrief(ferry, legacy)).toMatchObject({ title: 'Son vapura üç dakika', prompt: expect.stringContaining('iskelede') });
    const snapshot = { title: 'Kayıtlı başlık', prompt: 'Önceki yönerge.', constraints: 'Önceki kural.' };
    expect(exerciseSessionBrief(ferry, { ...legacy, exerciseBrief: snapshot })).toEqual(snapshot);
    expect(exerciseSessionDuration(exerciseById('room')!, { exerciseTimer: { phase: 'paused' } })).toBe(3);
    expect(exerciseSessionDuration(exerciseById('viewpoint')!, { exerciseTimer: { phase: 'paused' } })).toBe(7);
    expect(exerciseSessionDuration(exerciseById('viewpoint')!, { exerciseDuration: 'free', exerciseTimer: { phase: 'paused' } })).toBe('free');
  });

  it('keeps a paused countdown fixed and expires a running timer by wall clock', () => {
    const start = 1_000;
    const duration = 15 * 60_000;
    expect(exerciseTime(undefined, duration, start)).toEqual({ phase: 'ready', remainingMs: duration });
    const running = { phase: 'running', endsAt: start + duration } as const;
    expect(exerciseTime(running, duration, start + 30_000)).toEqual({ phase: 'running', remainingMs: 870_000 });
    expect(exerciseTime({ phase: 'paused', remainingMs: 870_000 }, duration, start + duration)).toEqual({ phase: 'paused', remainingMs: 870_000 });
    expect(exerciseTime(running, duration, start + duration)).toEqual({ phase: 'expired', remainingMs: 0 });
    expect(exerciseTime({ phase: 'finished' }, 0, start)).toEqual({ phase: 'finished', remainingMs: 0 });
  });
});
