import { describe, expect, it } from 'vitest';
import { budgetInput, parseBudgetCents } from '../src/adminBudget';

describe('admin budget amounts', () => {
  it.each([['0', 0], ['0,05', 5], ['5.08', 508], [' 0,5 ', 50], ['1000000,00', 100_000_000]])('converts %s without rounding', (input, cents) => {
    expect(parseBudgetCents(input)).toBe(cents);
    expect(parseBudgetCents(budgetInput(cents))).toBe(cents);
  });

  it.each(['', '2,555', '-1', '3e2', '1000000,01', '5,'])('rejects %s', input => {
    expect(parseBudgetCents(input)).toBeNull();
  });
});
