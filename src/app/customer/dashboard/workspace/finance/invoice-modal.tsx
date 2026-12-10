'use client';
import CustomerDocumentBranding from '@/app/customer/dashboard/customer-document-branding';
import { formatRecordedMoney } from '@/lib/recorded-money';

import { useState } from 'react';
import SharedInvoiceLines from '@/components/shared-invoice-lines';
import { loadInvoiceDocumentLines } from './actions';
import SharedInvoiceEditor from '@/components/shared-invoice-editor';
import { loadEditableInvoice, saveEditableInvoice } from './actions';



function statusColor(status: string) {
  if (status === 'Paid') return { text: 'text-green-600', border: 'border-green-600' };
  if (status === 'Overdue') return { text: 'text-red-600', border: 'border-red-600' };
  return { text: 'text-amber-600', border: 'border-amber-600' };
}

export default function InvoiceModal({
  recordedCurrency,
  invoiceNo,
  customerName,
  amount,
  date,
  status,
  autoOpen = false,
  savedTaxRate, savedTaxAmount, savedTotalAmount,
}: {
  recordedCurrency?: string | null;
  invoiceNo: string;
  customerName: string;
  amount: number;
  date: string;
  status: string;
  autoOpen?: boolean;
  savedTaxRate?: number | null;
  savedTaxAmount?: number | null;
  savedTotalAmount?: number | null;
}) {
  const nairaFmt = (amount: number | null | undefined) => formatRecordedMoney(amount, recordedCurrency);
  const [open, setOpen] = useState(autoOpen);
  const rate = savedTaxRate;

  const subtotal = amount;
  const vat = savedTaxAmount;
  const total = savedTotalAmount;
  const colors = statusColor(status);

  return (
    <>
      <button onClick={() => setOpen(true)} className="font-mono text-red-700 hover:underline dark:text-red-500">
        {invoiceNo}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 print:bg-white">
          <style>{`
            @media print {
              body * { visibility: hidden; }
              .finance-print-area, .finance-print-area * { visibility: visible; }
              .finance-print-area { position: absolute; left: 0; top: 0; width: 100%; padding: 24px; }
            }
          `}</style>

          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white dark:bg-neutral-900">
            <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4 dark:border-neutral-800">
              <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                Invoice, {invoiceNo}
              </h2>
              <button
                onClick={() => setOpen(false)}
                className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
              >
                ✕
              </button>
            </div>

            <div className="finance-print-area">
              <div className="flex items-center justify-between bg-black px-6 py-5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <CustomerDocumentBranding />
                <div className="text-xl font-bold tracking-wide text-white">INVOICE</div>
              </div>

              <div className="p-6">
                <div className="mb-6 flex items-start justify-between text-sm">
                  <div>
                    <CustomerDocumentBranding details />




                  </div>
                  <div className="text-right">
                    <div><span className="text-neutral-500">Invoice No.: </span><span className="font-semibold text-neutral-900">{invoiceNo}</span></div>
                    <div><span className="text-neutral-500">Invoice Date: </span><span className="font-semibold text-neutral-900">{date}</span></div>
                    <div><span className="text-neutral-500">Status: </span><span className={`font-semibold ${colors.text}`}>{status}</span></div>
                  </div>
                </div>

                <div className="mb-6 rounded-lg border border-neutral-200">
                  <div className="bg-neutral-900 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-white">
                    Bill to
                  </div>
                  <div className="px-4 py-3 text-sm text-neutral-700">{customerName}</div>
                </div>

                <SharedInvoiceLines
                  invoiceNo={invoiceNo}
                  loadLines={loadInvoiceDocumentLines}
                />

                <div className="mb-4 flex justify-center py-2">
                  <div
                    className={`select-none rounded border-4 px-4 py-1.5 text-lg font-black uppercase tracking-widest ${colors.border} ${colors.text}`}
                    style={{ opacity: 0.75 }}
                  >
                    {status}
                  </div>
                </div>

                <div className="mb-6 flex justify-end">
                  <div className="w-56 space-y-1 text-sm">
                    <div className="flex justify-between text-neutral-600">
                      <span>Subtotal</span>
                      <span>{nairaFmt(subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-neutral-600">
                      <span>Tax / VAT {rate == null ? "(rate not recorded)" : `${rate}%`}</span>
                      <span>{nairaFmt(vat)}</span>
                    </div>
                    <div className="flex justify-between border-t-2 border-neutral-900 pt-2 text-base font-bold">
                      <span className="text-neutral-900">Total</span>
                      <span className="text-neutral-900">{nairaFmt(total)}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-neutral-200 px-5 py-4 dark:border-neutral-800">
              <SharedInvoiceEditor
                invoiceNo={invoiceNo}
                status={status}
                loadInvoice={loadEditableInvoice}
                saveInvoice={saveEditableInvoice}
                onSaved={() => setOpen(false)}
              />
              <button
                onClick={() => setOpen(false)}
                className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
              >
                Close
              </button>
              <button
                onClick={() => window.print()}
                className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
              >
                Download
              </button>
              <button
                onClick={() => window.print()}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                Print
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
