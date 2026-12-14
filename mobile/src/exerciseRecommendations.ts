import { activeAccountId } from './api';
import { listExerciseDrafts } from './formDrafts';
import { readPrivate, writePrivate } from './privateVault';
import { exerciseById, type ExerciseCategory, type WritingExercise } from './writingExercises';
import { emptyRecommendations, recommendExercise, recordExerciseEncounter, type ExerciseRecommendations } from '../../shared/exerciseRecommendations';
export { emptyRecommendations, recommendExercise, recordExerciseEncounter, type ExerciseRecommendations } from '../../shared/exerciseRecommendations';

const pending = new Map<string, Promise<unknown>>();
function updateRecommendations<T>(account: string, update: (history: ExerciseRecommendations) =>
  { value: T; history: ExerciseRecommendations } | undefined) {
  const operation = (pending.get(account) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (activeAccountId() !== account) return undefined;
    const key = `exercise-recommendations:${account}`;
    const data = await readPrivate(account, key);
    // The archive supplies encounter evidence only when initializing a device's recommendation history.
    const history = data ? JSON.parse(data) as ExerciseRecommendations : (await listExerciseDrafts(account, { localOnly: true })).reverse()
      .reduce((state, draft) => {
        const exercise = exerciseById(draft.category!.slice('atelier-'.length));
        return exercise ? recordExerciseEncounter(state, exercise) : state;
      }, emptyRecommendations);
    if (activeAccountId() !== account) return undefined;
    const next = update(history);
    if (!next) return undefined;
    await writePrivate(account, key, JSON.stringify(next.history));
    return activeAccountId() === account ? next.value : undefined;
  });
  pending.set(account, operation);
  return operation.finally(() => { if (pending.get(account) === operation) pending.delete(account); });
}

export function rememberExerciseEncounter(account: string, exercise: WritingExercise) {
  return updateRecommendations(account, history => ({ value: undefined, history: recordExerciseEncounter(history, exercise) }));
}

export function nextRecommendedExercise(account: string, pool: readonly WritingExercise[], category?: ExerciseCategory, currentId?: string) {
  return updateRecommendations(account, history => {
    const next = recommendExercise(history, pool, category, currentId);
    return next && { value: next.exercise, history: next.history };
  });
}
