'use client';

import { useState, useTransition } from 'react';
import { generateInvoiceForBooking, updateShipmentFreight } from './actions';

export default function GenerateInvoiceButton({
  bookingId,
  compact = false,
  currency,
  freightCharge,
}: {
  bookingId: string;
  compact?: boolean;
  currency?: string | null;
  freightCharge?: number | string | null;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);

  const [freight, setFreight] = useState(
    freightCharge == null ? '' : String(freightCharge)
  );
  const [saved, setSaved] = useState(false);

  function saveFreight() {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await updateShipmentFreight(bookingId, freight);
      if (result.error) setError(result.error);
      else setSaved(true);
    });
  }

  function handleClick() {
    setError(null);
    startTransition(async () => {
      let res = await generateInvoiceForBooking(bookingId);

      if ('fxRequired' in res && res.fxRequired) {
        const rate = window.prompt(
          `Enter the exchange rate: 1 ${res.sourceCurrency} equals how many ${res.targetCurrency}? Use your approved exchange rate.`
        );

        if (rate === null) return;

        if (
          !/^\d{1,10}(\.\d{1,12})?$/.test(rate.trim()) ||
          Number(rate) <= 0 ||
          Number(rate) > 1000000000
        ) {
          setError('Enter a valid positive exchange rate.');
          return;
        }

        res = await generateInvoiceForBooking(
          bookingId,
          rate.trim(),
          res.targetCurrency
        );
      }
      if (res.error) setError(res.error);
      else setInvoiceId(res.invoiceId);
    });
  }

  const sizeClass = compact ? 'py-1.5 text-xs' : 'py-2 text-sm';

  if (invoiceId) {
    return (
      <a
        href={`/customer/dashboard/workspace/finance?view=invoices&open=${invoiceId}`}
        className={`block w-full rounded-lg bg-green-600 text-center font-semibold text-white hover:bg-green-700 ${sizeClass}`}
      >
        {compact ? 'View invoice' : 'Invoice created \u2192 view it'}
      </a>
    );
  }

  return (
    <div>
      {currency && (
        <>
      <label className="mb-1 block text-xs font-medium">
        Freight charge ({currency ?? 'Unknown currency'})
      </label>
      <input
        type="number"
        min="0"
        step="0.01"
        value={freight}
        disabled={isPending}
        onChange={(event) => {
          setFreight(event.target.value);
          setSaved(false);
        }}
        className="mb-2 w-full rounded-lg border border-neutral-300 bg-white px-2 py-2 text-sm text-black dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
      />
      <button
        type="button"
        onClick={saveFreight}
        disabled={isPending || !freight || !currency}
        className="mb-2 w-full rounded-lg border border-neutral-400 px-2 py-2 text-xs font-semibold disabled:opacity-50"
      >
        Save freight charge
      </button>
      {saved && (
        <p className="mb-2 text-xs text-green-600">
          Freight charge saved.
        </p>
      )}
        </>
      )}
      <button
        onClick={handleClick}
        disabled={isPending}
        className={`w-full rounded-lg bg-red-600 font-semibold text-white hover:bg-red-700 disabled:opacity-60 ${sizeClass}`}
      >
        {isPending ? 'Generating...' : 'Generate invoice'}
      </button>
      {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
