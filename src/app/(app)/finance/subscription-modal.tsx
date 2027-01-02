'use client';

import { useRef, type ReactNode } from 'react';
import { printInternalDocument } from '@/lib/jaad-internal-print';

export default function SubscriptionModal({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  function printDetails() {
    const source = dialog.current;
    if (!source) return;

    const body = source.querySelector('[data-subscription-print]');
    if (!body) return;

    const record = document.createElement('div');
    const company = document.createElement('h2');
    company.textContent = name;
    company.className = 'text-lg font-bold';
    record.appendChild(company);
    const printed = document.createElement('p');
    printed.textContent = 'Printed: ' + new Date().toLocaleString('en-GB', {timeZone:'Africa/Lagos'});
    record.appendChild(printed);
    record.appendChild(body.cloneNode(true));
    const footer = document.createElement('footer');
    footer.className = 'jaad-receipt-footer';
    footer.textContent = 'www.jaadlogistics.com | support@jaadlogistics.com | +234 707 568 8573';
    record.appendChild(footer);
    void printInternalDocument(record, 'Subscription record', `.jaad-subscription-receipt{border:1px solid #ddd;border-radius:12px;padding:16px;margin:12px 0;break-inside:avoid}.jaad-receipt-heading{text-align:center;border-bottom:1px dashed #ccc;padding:10px 0 18px;display:grid;gap:7px}.jaad-receipt-heading strong{font-size:28px;color:#111}.jaad-receipt-confirmed{color:#147a48;font-weight:bold}.jaad-receipt-details{display:grid;grid-template-columns:1fr 2fr;gap:10px;margin-top:18px}.jaad-receipt-details dd{text-align:right;overflow-wrap:anywhere;margin:0}.jaad-receipt-footer{border-top:2px solid #e30613;text-align:center;padding:12px;font-size:11px}`);

  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="text-left font-semibold text-red-600 hover:underline"
      >
        {name}
      </button>

      <dialog
        ref={dialog}
        aria-label={name}
        onClick={event => {
          if (event.target === event.currentTarget) {
            dialog.current?.close();
          }
        }}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-2xl border-0 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:bg-neutral-900 dark:text-white"
      >
        <div className="flex max-h-[85dvh] flex-col">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-neutral-200 px-5 py-4 dark:border-neutral-700">
            <div>
              <h2 className="text-lg font-semibold">{name}</h2>
              <p className="text-xs text-neutral-500">
                Customer subscription information
              </p>
            </div>

            <button
              type="button"
              aria-label="Close"
              onClick={() => dialog.current?.close()}
              className="rounded-lg px-3 py-2 text-xl hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              &times;
            </button>
          </header>

          <div data-subscription-print className="min-h-0 flex-1 overflow-y-auto p-5 text-sm">
            {children}
          </div>

          <footer className="flex shrink-0 justify-end gap-3 border-t border-neutral-200 p-4 dark:border-neutral-700">
<button
    type="button"
    onClick={printDetails}
    className="rounded-lg bg-red-600 px-5 py-2 text-sm font-semibold text-white"
>
    Print data
</button>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="rounded-lg bg-neutral-900 px-5 py-2 text-sm font-semibold text-white dark:bg-neutral-700"
            >
              Close
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}