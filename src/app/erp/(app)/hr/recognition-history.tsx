'use client';

import RecognitionSummary from './recognition-summary';

import { useState, useTransition } from 'react';
import { getRecognitionHistory } from './recognition-actions';

type Rating = {
  id: string;
  appearance: number;
  behavior: number;
  communication: number;
  teamwork: number;
  reliability: number;
  leadership: number;
  total_score: number;
  rating_reason: string | null;
  created_at: string;
};

const criteria = [
  ['appearance', 'Appearance'],
  ['behavior', 'Behaviour'],
  ['communication', 'Communication'],
  ['teamwork', 'Teamwork'],
  ['reliability', 'Reliability'],
  ['leadership', 'Leadership']
] as const;

export default function RecognitionHistory({
  employeeId
}: {
  employeeId: string;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Rating[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  function load(nextPage: number) {
    setError('');

    startTransition(async () => {
      try {
        const result = await getRecognitionHistory(employeeId, nextPage);

        if (result.error) {
          setRows([]);
          setCount(0);
          setError(result.error);
          return;
        }

        setRows(result.rows as Rating[]);
        setCount(result.count);
        setPage(nextPage);
      } catch {
        setRows([]);
        setCount(0);
        setError('Unable to load rating history.');
      }
    });
  }

  const average = rows.length
    ? rows.reduce((sum, row) => sum + Number(row.total_score || 0), 0)
      / rows.length / 6
    : 0;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          load(0);
        }}
        className="w-full rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white"
      >
        View ratings and feedback
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
          onClick={() => setOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Employee rating history"
            onClick={e => e.stopPropagation()}
            className="flex max-h-[85dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white text-neutral-900 shadow-2xl"
          >
            <header className="flex items-center justify-between bg-neutral-950 p-5 text-white">
              <div>
                <h2 className="text-xl font-bold">Employee rating history</h2>
                <p className="text-xs text-neutral-300">
                  Private HR feedback
                </p>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-neutral-600 px-3 py-2"
              >
                Close
              </button>
            </header>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <RecognitionSummary employeeId={employeeId} />
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-blue-50 p-4 text-blue-900">
                  <p className="text-xs font-semibold">Total public ratings</p>
                  <p className="text-3xl font-bold">{count}</p>
                </div>

                <div className="rounded-xl bg-amber-50 p-4 text-amber-900">
                  <p className="text-xs font-semibold">Average on this page</p>
                  <p className="text-3xl font-bold">
                    {average.toFixed(2)}/5
                  </p>
                </div>
              </div>

              {pending && <p>Loading ratings...</p>}
              {error && <p role="alert" className="text-red-700">{error}</p>}

              {!pending && !error && rows.length === 0 && (
                <p className="rounded-xl bg-neutral-50 p-5">
                  No public ratings recorded.
                </p>
              )}

              {!pending && !error && rows.map(row => (
                <article
                  key={row.id}
                  className="space-y-3 rounded-xl border border-neutral-200 p-4"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-bold text-green-700">
                      Total: {row.total_score}/30
                    </span>

                    <time className="text-xs text-neutral-500">
                      {new Date(row.created_at).toLocaleString()}
                    </time>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    {criteria.map(([key, label]) => (
                      <div
                        key={key}
                        className="flex justify-between rounded-lg bg-neutral-50 p-2 text-sm"
                      >
                        <span>{label}</span>
                        <span className="font-semibold text-amber-700">
                          {row[key]}/5
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-lg bg-blue-50 p-3">
                    <p className="mb-2 text-xs font-bold text-blue-900">
                      Why did the voter give these ratings?
                    </p>

                    <p className="whitespace-pre-wrap break-words text-sm">
                      {row.rating_reason || 'No feedback recorded for this historical rating.'}
                    </p>
                  </div>
                </article>
              ))}
            </div>

            <footer className="flex items-center justify-between border-t p-4">
              <button
                type="button"
                disabled={pending || page === 0}
                onClick={() => load(page - 1)}
                className="rounded-lg border px-4 py-2 disabled:opacity-40"
              >
                Previous
              </button>

              <span className="text-sm">
                Page {page + 1} of {Math.max(1, Math.ceil(count / 25))}
              </span>

              <button
                type="button"
                disabled={pending || (page + 1) * 25 >= count}
                onClick={() => load(page + 1)}
                className="rounded-lg border px-4 py-2 disabled:opacity-40"
              >
                Next
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}