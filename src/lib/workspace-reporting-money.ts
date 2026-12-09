import 'server-only';
import { formatRecordedMoney } from './recorded-money';

type Row = { currency?: string | null };
type Amount = number | null | undefined;
export async function createReportingMoney(currency: string) {
  let rates: Record<string, number> = {};
  let date = '';
  try {
    const response = await fetch('https://open.er-api.com/v6/latest/USD', {
      next: { revalidate: 3600 }, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('FX unavailable');
    const data = await response.json();
    const timestamp = Number(data.time_last_update_unix) * 1000;
    if (data.result !== 'success' || data.base_code !== 'USD' || !Number.isFinite(timestamp) || timestamp > Date.now() + 300000 || Date.now() - timestamp > 172800000 || data.rates?.USD !== 1) throw new Error('Invalid FX data');
    rates = data.rates;
    date = new Date(timestamp).toISOString().slice(0, 10);
  } catch { /* Never substitute a fabricated exchange rate. */ }
  function convert(amount: Amount, source: string | null | undefined): number | null {
    if (amount == null || !Number.isFinite(Number(amount)) || !source || !/^[A-Z]{3}$/.test(source)) return null;
    if (source === currency) return Number(amount);
    const a = rates[source], b = rates[currency];
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
    const result = Number(amount) / a * b;
    return Number.isFinite(result) ? result : null;
  }
  function format(amount: Amount, source: string | null | undefined): string {
    const converted = convert(amount, source);
    if (converted === null) return `${formatRecordedMoney(amount, source)} (not converted)`;
    return `${formatRecordedMoney(converted, currency)} (${currency})${source !== currency ? ` · FX ${date}` : ''}`;
  }
  function summarize<T extends Row>(rows: T[], getAmount: (row: T) => Amount): string {
    if (!rows.length) return 'No recorded amounts';
    let total = 0, excluded = 0, converted = false;
    for (const row of rows) {
      const value = convert(getAmount(row), row.currency);
      if (value === null) excluded++;
      else { total += value; converted ||= row.currency !== currency; }
    }
    if (excluded) return `Incomplete ${currency} total (${excluded} record(s) unavailable)`;
    return `${formatRecordedMoney(total, currency)} (${currency})${converted ? ` · FX ${date}` : ''}`;
  }
  function net(invoices: (Row & {amount?: Amount})[], expenses: (Row & {amount?: Amount})[], payroll: (Row & {gross_pay?: Amount; deductions?: Amount})[]) {
    return summarize([...invoices, ...expenses.map(e => ({currency:e.currency, amount:e.amount == null ? null : -Number(e.amount)})), ...payroll.map(p => ({currency:p.currency, amount:p.gross_pay == null || p.deductions == null ? null : Number(p.deductions)-Number(p.gross_pay)}))], r => r.amount);
  }
  return { format, summarize, net };
}
