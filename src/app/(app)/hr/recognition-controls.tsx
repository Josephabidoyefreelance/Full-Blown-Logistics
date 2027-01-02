'use client';
import { requestConfirmation } from '@/lib/jaad-dialog';


import { useState, useTransition } from 'react';
import { setRecognitionPublication } from './recognition-actions';
import RecognitionHistory from './recognition-history';

export default function RecognitionControls({
  employeeId,
  initialEnabled
}: {
  employeeId: string;
  initialEnabled: boolean;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();

  async function changePublication() {
    const next = !enabled;

    if (next && !await requestConfirmation(
      'Publish this employee name, department and role for public voting?'
    )) return;

    setMessage('');

    startTransition(async () => {
      try {
        const result = await setRecognitionPublication(employeeId, next);

        if (result.error) {
          setMessage(result.error);
          return;
        }

        setEnabled(next);
        setMessage(next ? 'Public voting enabled.' : 'Public voting disabled.');
      } catch {
        setMessage('Unable to update publication.');
      }
    });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/employee-of-the-year/${employeeId}`
      );
      setMessage('Voting link copied.');
    } catch {
      setMessage('Unable to copy link.');
    }
  }

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-neutral-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-xs font-semibold ${
          enabled ? 'text-green-700' : 'text-neutral-500'
        }`}>
          {enabled ? 'Public voting enabled' : 'Private profile'}
        </span>

        <button
          type="button"
          disabled={pending}
          onClick={changePublication}
          className="rounded-lg border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50"
        >
          {pending ? 'Saving...' : enabled ? 'Disable voting' : 'Enable voting'}
        </button>
      </div>

      <button
        type="button"
        disabled={!enabled || pending}
        onClick={copyLink}
        className="w-full rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
      >
        Copy public voting link
      </button>

      <RecognitionHistory employeeId={employeeId} />
      <p role="status" className="text-xs text-neutral-600">
        {message}
      </p>
    </div>
  );
}