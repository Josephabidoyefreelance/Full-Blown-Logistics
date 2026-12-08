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
    currencyDisplay: 'code',
    maximumFractionDigits: 4
  }).format(value);
}