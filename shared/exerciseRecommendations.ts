import { exerciseById, randomExercise, type ExerciseCategory, type WritingExercise } from './writingExercises';

type Pool = ExerciseCategory | 'all';
export type ExerciseRecommendations = {
  seen: readonly string[];
  suggested: readonly string[];
  rounds: Partial<Record<Pool, readonly string[]>>;
};

export const emptyRecommendations: ExerciseRecommendations = { seen: [], suggested: [], rounds: {} };
const recentFirst = (ids: readonly string[], id: string) => [id, ...ids.filter(existing => existing !== id)];

export function recordExerciseEncounter(history: ExerciseRecommendations, exercise: WritingExercise, suggested = false): ExerciseRecommendations {
  return {
    seen: recentFirst(history.seen, exercise.id),
    suggested: suggested ? recentFirst(history.suggested, exercise.id) : history.suggested,
    rounds: {
      ...history.rounds,
      all: recentFirst(history.rounds.all ?? [], exercise.id),
      [exercise.category]: recentFirst(history.rounds[exercise.category] ?? [], exercise.id),
    },
  };
}

export function recommendExercise(history: ExerciseRecommendations, pool: readonly WritingExercise[], category?: ExerciseCategory,
  currentId?: string, random = Math.random) {
  const scope = category ?? 'all';
  const choices = category ? pool.filter(exercise => exercise.category === category) : pool;
  const eligible = choices.length > 1 ? choices.filter(exercise => exercise.id !== currentId) : choices;
  const unseen = eligible.filter(exercise => !history.seen.includes(exercise.id));
  const round = history.rounds[scope] ?? [];
  const unused = eligible.filter(exercise => !round.includes(exercise.id));
  const candidates = unseen.length ? unseen : unused.length ? unused : eligible;
  const previous = exerciseById(currentId ?? history.seen[0] ?? history.suggested[0] ?? '');
  const different = candidates.filter(exercise => exercise.id !== previous?.id);
  const ranked = (different.length ? different : candidates).map(exercise => ({
    exercise,
    overlap: exercise.skills.filter(skill => previous?.skills.includes(skill)).length
      + Number(exercise.skills[0] === previous?.skills[0]),
  }));
  const lowestOverlap = Math.min(...ranked.map(item => item.overlap));
  const exercise = randomExercise(ranked.filter(item => item.overlap === lowestOverlap).map(item => item.exercise), '', random);
  if (!exercise) return undefined;
  const base = unseen.length || unused.length ? history : { ...history, rounds: { ...history.rounds, [scope]: [] } };
  return { exercise, history: recordExerciseEncounter(base, exercise, true) };
}
