'use client';

import { useState } from 'react';
import { loadPersistentLetters } from './persistent-letter-actions';

type SavedLetter = {
  id: string;
  employee_id: string;
  letter_type: string;
  body: string;
  letter_heading: string;
  signature_data: string;
  header_color: string;
  created_at: string;
};

export default function SavedLetters({
  employeeId,
  onSelect
}: {
  employeeId: string;
  onSelect: (letter: SavedLetter) => void;
}) {
  const [rows, setRows] = useState<SavedLetter[]>([]);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function load(nextPage: number) {
    setLoading(true);
    setError('');
    setOpen(true);

    try {
      const result = await loadPersistentLetters(
        employeeId,
        nextPage
      );

      setRows(result.rows);
      setError(result.error || '');
      setPage(nextPage);
    } catch {
      setRows([]);
      setError('Unable to retrieve saved letters.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="mt-4 rounded-xl border border-slate-200 bg-white p-4 text-slate-900">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">Saved employee letters</h3>
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            if (!employeeId) {
              setRows([]);
              setError('Select an employee to view saved letters.');
              setOpen(true);
              return;
            }
            if (open) setOpen(false);
            else void load(0);
          }}
          className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white"
        >
          {open ? 'Close history' : 'View saved letters'}
        </button>
      </div>

      {open && (
        <div className="mt-3 space-y-2">
          {loading && <p role="status">Loading letters...</p>}
          {error && <p role="alert" className="text-red-700">{error}</p>}
          {!loading && !error && rows.length === 0 &&
            <p className="text-sm text-slate-500">No letters on this page.</p>}

          {!loading && rows.map(letter => (
            <div
              key={letter.id}
              className="flex items-center justify-between rounded-lg border p-3"
            >
              <div>
                <p className="text-sm font-semibold">{letter.letter_type}</p>
                <p className="text-xs text-slate-500">
                  {new Date(letter.created_at).toLocaleString()}
                  {letter.signature_data ? ' - Signed' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelect(letter);
                  setOpen(false);
                }}
                className="rounded-lg border px-3 py-2 text-xs font-semibold"
              >
                Open letter
              </button>
            </div>
          ))}

          <div className="flex items-center justify-between">
            <button
              type="button"
              disabled={loading || page === 0}
              onClick={() => void load(page - 1)}
            >Previous</button>

            <span className="text-xs">Page {page + 1}</span>

            <button
              type="button"
              disabled={loading || rows.length < 10}
              onClick={() => void load(page + 1)}
            >Next</button>
          </div>
        </div>
      )}
    </section>
  );
}