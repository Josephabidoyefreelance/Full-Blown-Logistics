'use client';

import { useOptimistic, useTransition, useState } from 'react';
import { setKbPublication } from './actions';

export default function KbPublicationButton({
  id,
  published,
}: {
  id: string;
  published: boolean;
}) {
  const [optimistic, setOptimistic] = useOptimistic(published);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');

  function toggle() {
    if (pending) return;

    const next = !optimistic;
    setError('');

    startTransition(async () => {
      setOptimistic(next);

      const form = new FormData();
      form.set('is_public', String(next));

      try {
        await setKbPublication(id, form);
      } catch {
        setError('Could not save. Please try again.');
      }
    });
  }

  return (
    <div className="flex items-center gap-2">
      <span
        aria-live="polite"
        className="text-xs text-neutral-500"
      >
        {optimistic ? 'Published' : 'Private'}
        {pending ? ' (Saving...)' : ''}
      </span>

      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        aria-busy={pending}
        className="rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-neutral-100 disabled:opacity-70 dark:border-neutral-700 dark:hover:bg-neutral-800"
      >
        {optimistic ? 'Unpublish' : 'Publish'}
      </button>

      {error && (
        <span role="alert" className="text-xs text-red-600">
          {error}
        </span>
      )}
    </div>
  );
}