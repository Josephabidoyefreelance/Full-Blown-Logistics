'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatRecordedMoney } from '@/lib/recorded-money';

type Item = {
  description: string;
  quantity: number;
  unit_price: number;
};

type LoadedItem = {
  description: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number;
};

type Invoice = {
  id: string;
  currency: string | null;
  tax_rate: number | null;
};

type LoadResult = {
  error: string | null;
  invoice?: Invoice | null;
  items?: LoadedItem[];
  version?: string | null;
};

type Props = {
  invoiceNo: string;
  status: string;
  loadInvoice: (invoiceNo: string) => Promise<LoadResult>;
  saveInvoice: (
    invoiceId: string,
    expectedVersion: string,
    items: Item[]
  ) => Promise<{ error: string | null }>;
  onSaved: () => void;
};

export default function SharedInvoiceEditor({
  invoiceNo, status, loadInvoice, saveInvoice, onSaved
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [version, setVersion] = useState('');
  const [items, setItems] = useState<Item[]>([]);

  async function begin() {
    setBusy(true);
    setError('');

    try {
      const result = await loadInvoice(invoiceNo);

      if (result.error || !result.invoice ||
          !result.items || !result.version) {
        throw new Error(result.error || 'Invoice could not be loaded.');
      }

      const loaded = result.items.map(item => {
        const legacy = item.quantity == null && item.unit_price == null;

        if (!legacy &&
            (item.quantity == null || item.unit_price == null)) {
          throw new Error('An invoice item has incomplete pricing information.');
        }

        return {
          description: item.description,
          quantity: legacy ? 1 : Number(item.quantity),
          unit_price: legacy ? Number(item.amount) : Number(item.unit_price),
        };
      });

      setInvoice(result.invoice);
      setVersion(result.version);
      setItems(loaded);
      setOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load invoice.');
    } finally {
      setBusy(false);
    }
  }

  function update(index: number, patch: Partial<Item>) {
    setItems(previous => previous.map(
      (item, i) => i === index ? {...item, ...patch} : item
    ));
  }

  const currency = invoice?.currency ?? null;
  const taxRate = Number(invoice?.tax_rate ?? 0);

  const scale = ['JPY','XOF','XAF','KRW','VND','CLP','RWF','UGX']
    .includes(currency ?? '') ? 0 : 2;

  const factor = 10 ** scale;
  const round = (n: number) =>
    Math.round((n + Number.EPSILON) * factor) / factor;

  const subtotal = round(items.reduce(
    (sum, item) => sum + round(item.quantity * item.unit_price), 0
  ));

  const tax = round(subtotal * taxRate / 100);
  const total = round(subtotal + tax);

  const valid = !!invoice && !!currency &&
    invoice.tax_rate != null &&
    Number.isFinite(taxRate) && taxRate >= 0 && taxRate <= 100 &&
    items.length > 0 && items.length <= 1000 &&
    Number.isFinite(subtotal) && subtotal > 0 &&
    items.every(item =>
      item.description.trim().length > 0 &&
      item.description.length <= 2000 &&
      Number.isFinite(item.quantity) &&
      item.quantity > 0 &&
      Number.isFinite(item.unit_price) &&
      item.unit_price >= 0
    );

  async function save() {
    if (!invoice || !valid || busy) return;

    setBusy(true);
    setError('');

    try {
      const result = await saveInvoice(invoice.id, version, items);

      if (result.error) throw new Error(result.error);

      setOpen(false);
      onSaved();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save invoice.');
    } finally {
      setBusy(false);
    }
  }

  if (status.toLowerCase() === 'paid') return null;

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={begin}
        className="rounded-lg border px-4 py-2 text-sm font-medium"
      >
        {busy && !open ? 'Loading...' : 'Edit invoice'}
      </button>

      {!open && error && (
        <p role="alert" className="text-sm text-red-600">{error}</p>
      )}

      {open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 print:hidden">
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`Edit invoice ${invoiceNo}`}
            className="max-h-[90vh] w-full max-w-4xl overflow-auto rounded-xl bg-white p-5 text-neutral-900 dark:bg-neutral-900 dark:text-neutral-100"
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-semibold">
                Edit invoice {invoiceNo}
              </h2>
              <button type="button" disabled={busy}
                onClick={() => setOpen(false)}>Close</button>
            </div>

            <fieldset disabled={busy}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[650px] text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="p-2">S/N</th>
                      <th className="p-2">Product / Service</th>
                      <th className="p-2">Quantity</th>
                      <th className="p-2">Unit price</th>
                      <th className="p-2">Amount</th>
                      <th className="p-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => (
                      <tr key={index} className="border-b">
                        <td className="p-2">{index + 1}</td>
                        <td className="p-2">
                          <input
                            aria-label={`Description ${index + 1}`}
                            className="w-full rounded border bg-transparent p-2"
                            maxLength={2000}
                            value={item.description}
                            onChange={e => update(index, {
                              description: e.target.value
                            })}
                          />
                        </td>
                        <td className="p-2">
                          <input
                            aria-label={`Quantity ${index + 1}`}
                            className="w-24 rounded border bg-transparent p-2"
                            type="number" min="0.0001" step="0.0001"
                            value={item.quantity}
                            onChange={e => update(index, {
                              quantity: Number(e.target.value)
                            })}
                          />
                        </td>
                        <td className="p-2">
                          <input
                            aria-label={`Unit price ${index + 1}`}
                            className="w-28 rounded border bg-transparent p-2"
                            type="number" min="0" step="0.0001"
                            value={item.unit_price}
                            onChange={e => update(index, {
                              unit_price: Number(e.target.value)
                            })}
                          />
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          {formatRecordedMoney(
                            round(item.quantity * item.unit_price), currency
                          )}
                        </td>
                        <td className="p-2">
                          <button
                            type="button"
                            disabled={items.length <= 1}
                            className="text-red-600"
                            onClick={() => setItems(previous =>
                              previous.filter((_, i) => i !== index)
                            )}
                          >Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <button
                type="button"
                disabled={items.length >= 1000}
                className="mt-4 rounded-lg border px-4 py-2 text-sm"
                onClick={() => setItems(previous => [
                  ...previous,
                  {description: '', quantity: 1, unit_price: 0}
                ])}
              >
                + Add product or service
              </button>
            </fieldset>

            <div className="ml-auto mt-6 max-w-xs space-y-2 text-sm">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatRecordedMoney(subtotal, currency)}</span>
              </div>
              <div className="flex justify-between">
                <span>Tax ({taxRate}%)</span>
                <span>{formatRecordedMoney(tax, currency)}</span>
              </div>
              <div className="flex justify-between border-t pt-3 text-lg font-bold">
                <span>Total</span>
                <span>{formatRecordedMoney(total, currency)}</span>
              </div>
            </div>

            {error && (
              <p role="alert" className="mt-4 text-sm text-red-600">
                {error}
              </p>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button type="button" disabled={busy}
                className="rounded-lg border px-4 py-2"
                onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" disabled={!valid || busy}
                className="rounded-lg bg-red-600 px-4 py-2 text-white disabled:opacity-50"
                onClick={save}>
                {busy ? 'Saving...' : 'Save invoice'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}