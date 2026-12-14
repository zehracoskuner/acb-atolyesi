import { afterEach, expect, it, vi } from 'vitest';
import { createAutosave } from '../src/autosave';

afterEach(() => vi.useRealTimers());

it('batches frequent edits and saves within the deadline even during continuous typing', () => {
  vi.useFakeTimers();
  const save = vi.fn();
  const timer = createAutosave(save);
  timer.schedule();
  for (let i = 0; i < 9; i++) {
    vi.advanceTimersByTime(500);
    timer.schedule();
  }
  expect(save).not.toHaveBeenCalled();
  vi.advanceTimersByTime(500);
  expect(save).toHaveBeenCalledOnce();
  timer.schedule();
  vi.advanceTimersByTime(1399);
  expect(save).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1);
  expect(save).toHaveBeenCalledTimes(2);
  timer.schedule();
  timer.cancel();
  vi.advanceTimersByTime(5000);
  expect(save).toHaveBeenCalledTimes(2);
});
