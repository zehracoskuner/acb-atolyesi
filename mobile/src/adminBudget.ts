export function parseBudgetCents(value: string): number | null {
  const parts = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!parts) return null;
  const cents = Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0'));
  return cents <= 100_000_000 ? cents : null;
}

export function budgetInput(cents: number) {
  return (cents / 100).toFixed(2).replace('.', ',');
}

const usd = new Intl.NumberFormat('tr-TR', { currency: 'USD', style: 'currency', maximumFractionDigits: 6 });
export const budgetAmount = (micros: number) => usd.format(micros / 1_000_000);
