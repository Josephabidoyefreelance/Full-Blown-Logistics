'use client';

import { useEffect, useState } from 'react';
import { formatRecordedMoney } from '@/lib/recorded-money';

type Line = {
  description: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number;
};

type Result = {
  error: string | null;
  items: Line[];
  currency?: string | null;
};

export default function SharedInvoiceLines({
  invoiceNo,
  loadLines,
}: {
  invoiceNo: string;
  loadLines: (invoiceNo: string) => Promise<Result>;
}) {
  const [currency, setCurrency] = useState<string | null>(null);
  const [items, setItems] = useState<Line[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    setLoading(true);
    setItems([]);
    setCurrency(null);
    setError('');

    loadLines(invoiceNo)
      .then(result => {
        if (!active) return;
        if (result.error) setError(result.error);
        else { setItems(result.items); setCurrency(result.currency ?? null); }
      })
      .catch(() => {
        if (active) setError('Invoice items could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [invoiceNo, loadLines]);

  if (loading) {
    return <p className="mb-6 text-sm">Loading invoice items...</p>;
  }

  if (error || !items.length) {
    return (
      <p role="alert" className="mb-6 text-sm text-red-600">
        {error || 'No recorded invoice items are available.'}
      </p>
    );
  }

  return (
    <div className="mb-6 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-neutral-900 text-white">
          <tr>
            <th className="p-2 text-left">S/N</th>
            <th className="p-2 text-left">Description</th>
            <th className="p-2 text-right">Qty</th>
            <th className="p-2 text-right">Unit price</th>
            <th className="p-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={index} className="border-t">
              <td className="p-2">{index + 1}</td>
              <td className="p-2">{item.description}</td>
              <td className="p-2 text-right">
                {item.quantity ?? '—'}
              </td>
              <td className="p-2 text-right">
                {item.unit_price == null
                  ? '—'
                  : formatRecordedMoney(item.unit_price, currency)}
              </td>
              <td className="p-2 text-right font-medium">
                {formatRecordedMoney(item.amount, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}