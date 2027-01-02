'use client';
import { requestText } from '@/lib/jaad-dialog';


import { useState, useTransition } from 'react';
import {
  generateInvoiceForBooking,
  updateShipmentFreight,
} from './actions';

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
  const [open, setOpen] = useState(false);
  const [freight, setFreight] = useState(
    freightCharge == null ? '' : String(freightCharge)
  );
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);

  function createInvoice() {
    setError(null);

    if (currency && (
      !/^\d{1,12}(\.\d{1,2})?$/.test(freight.trim()) ||
      Number(freight) <= 0
    )) {
      setError('Enter a valid freight charge.');
      return;
    }

    startTransition(async () => {
      try {
        if (
          currency &&
          Number(freight) !== Number(freightCharge)
        ) {
          const saved = await updateShipmentFreight(
            bookingId,
            freight.trim()
          );

          if (saved.error) {
            setError(saved.error);
            return;
          }
        }

        let result = await generateInvoiceForBooking(bookingId);

        if ('fxRequired' in result && result.fxRequired) {
          const rate = await requestText(
            `Enter the approved exchange rate: 1 ${result.sourceCurrency} = ? ${result.targetCurrency}`
          );

          if (rate === null) return;

          if (
            !/^\d{1,10}(\.\d{1,12})?$/.test(rate.trim()) ||
            Number(rate) <= 0 ||
            Number(rate) > 1000000000
          ) {
            setError('Enter a valid exchange rate.');
            return;
          }

          result = await generateInvoiceForBooking(
            bookingId,
            rate.trim(),
            result.targetCurrency
          );
        }

        if (result.error) {
          setError(result.error);
          return;
        }

        if (!result.invoiceId) {
          setError('Invoice could not be generated.');
          return;
        }

        setInvoiceId(result.invoiceId);
        setOpen(false);

        window.location.assign(
          `/customer/dashboard/workspace/finance?view=invoices&open=${result.invoiceId}`
        );
      } catch {
        setError('Unable to prepare invoice. Please try again.');
      }
    });
  }

  const sizeClass = compact
    ? 'py-1.5 text-xs'
    : 'py-2 text-sm';

  if (invoiceId) {
    return (
      <a
        href={`/customer/dashboard/workspace/finance?view=invoices&open=${invoiceId}`}
        className={`block w-full rounded-lg bg-green-600 text-center font-semibold text-white ${sizeClass}`}
      >
        View invoice
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className={`w-full rounded-lg bg-red-600 font-semibold text-white hover:bg-red-700 ${sizeClass}`}
      >
        Generate invoice
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Prepare shipment invoice"
            className="w-full max-w-lg rounded-xl bg-white p-6 text-left text-neutral-900 shadow-xl dark:bg-neutral-900 dark:text-white"
          >
            <h2 className="text-lg font-bold">
              Prepare shipment invoice
            </h2>

            <p className="mt-2 text-sm text-neutral-500">
              Prepare the shipment service charge before
              creating the invoice.
            </p>

            {currency && (
              <div className="mt-5">
                <label className="mb-2 block text-sm font-medium">
                  Freight charge ({currency})
                </label>

                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={freight}
                  disabled={isPending}
                  onChange={(event) => setFreight(event.target.value)}
                  className="w-full rounded-lg border   px-3 py-2 bg-white text-zinc-900 border-zinc-300 placeholder:text-zinc-400 dark:bg-zinc-900 dark:text-white dark:border-zinc-700"
                />

                <p className="mt-2 text-xs text-neutral-500">
                  Enter the transportation service charge,
                  not the declared cargo value.
                </p>
              </div>
            )}

            <p className="mt-4 text-xs text-neutral-500">
              The invoice will use the workspace billing
              currency and configured VAT rate.
            </p>

            {error && (
              <p className="mt-3 text-sm text-red-600">
                {error}
              </p>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setOpen(false)}
                className="rounded-lg border px-4 py-2 text-sm"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isPending}
                onClick={createInvoice}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {isPending ? 'Creating...' : 'Create invoice'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
