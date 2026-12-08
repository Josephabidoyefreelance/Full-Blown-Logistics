export function formatRecordedMoney(
  amount: number | null | undefined,
  currency: string | null | undefined
): string {
  if (amount == null || !Number.isFinite(Number(amount))) {
    return 'Not recorded';
  }

  const value = Number(amount);

  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    return value.toLocaleString('en', {
      maximumFractionDigits: 4
    }) + ' (currency unrecorded)';
  }

  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: 4
  }).format(value);
}
export function summarizeRecordedMoney<T extends {
  currency?: string | null;
}>(
  rows: T[],
  getAmount: (row: T) => number | null | undefined
): string {
  const totals = new Map<string, number>();
  let excluded = 0;

  for (const row of rows) {
    const currency = row.currency;
    const amount = getAmount(row);

    if (
      !currency ||
      !/^[A-Z]{3}$/.test(currency) ||
      amount == null ||
      !Number.isFinite(Number(amount))
    ) {
      excluded++;
      continue;
    }

    totals.set(
      currency,
      (totals.get(currency) ?? 0) + Number(amount)
    );
  }

  const parts = Array.from(totals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) =>
      `${formatRecordedMoney(amount, currency)} (${currency})`
    );

  if (excluded > 0) {
    parts.push(`${excluded} record(s) excluded: incomplete financial data`);
  }

  return parts.length ? parts.join(' | ') : 'No recorded amounts';
}

// Invoice amount is the pre-tax subtotal; do not deduct invoice VAT twice.
export function summarizeNetPosition(
  invoices: { currency?: string | null; amount?: number | null }[],
  expenses: { currency?: string | null; amount?: number | null }[],
  payroll: { currency?: string | null; gross_pay?: number | null; deductions?: number | null }[]
): string {
  return summarizeRecordedMoney([
    ...invoices.map(i => ({ currency: i.currency, amount: i.amount })),
    ...expenses.map(e => ({ currency: e.currency, amount: e.amount == null ? null : -Number(e.amount) })),
    ...payroll.map(p => ({ currency: p.currency, amount: p.gross_pay == null || p.deductions == null ? null : Number(p.deductions) - Number(p.gross_pay) }))
  ], row => row.amount);
}
