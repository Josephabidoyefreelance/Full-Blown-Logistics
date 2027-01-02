'use client';
import { showNotice } from '@/lib/jaad-dialog';


import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { updateInvoiceStatus } from './actions';

export default function StatusSwitch({ id, status }: { id: string; status: string }) {
  const [current, setCurrent] = useState(status);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function handleChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const next = e.target.value;
    setCurrent(next);
    startTransition(async () => {
      const result = await updateInvoiceStatus(id, next);
      if (result?.error) {
        setCurrent(status);
        showNotice(result.error);
        return;
      }
      router.refresh();
    });
  }

  const colorClass =
    current === 'Paid'
      ? 'bg-green-100 text-green-700'
      : current === 'Overdue'
      ? 'bg-red-100 text-red-700'
      : 'bg-amber-100 text-amber-700';

  return (
    <select
      value={current}
      onChange={handleChange}
      disabled={isPending}
      className={`rounded-full border-0 px-2.5 py-1 text-xs font-semibold outline-none ${colorClass}`}
    >
      <option value="Pending">Pending</option>
      <option value="Paid">Paid</option>
      <option value="Overdue">Overdue</option>
    </select>
  );
}
