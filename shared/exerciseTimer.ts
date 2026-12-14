export type ExerciseTimer =
  | { phase: 'running'; endsAt: number }
  | { phase: 'paused'; remainingMs: number }
  | { phase: 'finished' };

export function exerciseTime(timer: ExerciseTimer | undefined, duration: number, now: number) {
  if (!timer) return { phase: 'ready', remainingMs: duration } as const;
  if (timer.phase === 'finished') return { phase: 'finished', remainingMs: 0 } as const;
  if (timer.phase === 'paused') return timer;
  const remainingMs = timer.endsAt - now;
  return remainingMs > 0 ? { phase: 'running', remainingMs } as const : { phase: 'expired', remainingMs: 0 } as const;
}
