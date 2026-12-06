'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { leadSortOptions } from '@/lib/crm-lead-sort';

export default function CrmLeadSort({
  sort
}: {
  sort: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="Sort leads"
        title="Sort CRM leads"
        value={sort}
        disabled={pending}
        onChange={(event) => {
          const next = event.target.value;
          const url = new URL(window.location.href);
          url.searchParams.set('sort', next);
          url.searchParams.set('view', 'leads');

          startTransition(() => {
            router.replace(
              url.pathname + url.search,
              { scroll: false }
            );
          });
        }}
        className="max-w-[230px] rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 disabled:opacity-50"
      >
        {leadSortOptions.map(([value, label]) => (
          <option key={value} value={value}>
            Sort: {label}
          </option>
        ))}
      </select>
    </div>
  );
}