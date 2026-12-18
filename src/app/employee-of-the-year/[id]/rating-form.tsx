'use client';

import { useState, useTransition } from 'react';
import { submitRating } from './actions';

const criteria = [
  'Appearance', 'Behaviour', 'Communication',
  'Teamwork', 'Reliability', 'Leadership'
];

export default function RatingForm({ id }: { id: string }) {
  const [scores, setScores] = useState<number[]>([0,0,0,0,0,0]);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  const valid = scores.every(n => n >= 1 && n <= 5)
    && reason.trim().length >= 10;

  return (
    <div className="space-y-4 text-neutral-900">
      {criteria.map((label, i) => (
        <div key={label} className="rounded-xl border bg-neutral-50 p-4">
          <div className="font-semibold">{label}</div>
          <div className="mt-2 flex gap-3">
            {[1,2,3,4,5].map(n => (
              <button
                key={n}
                type="button"
                disabled={pending || done}
                aria-label={`${label}: ${n} stars`}
                aria-pressed={scores[i] === n}
                onClick={() => setScores(old =>
                  old.map((v,j) => i === j ? n : v))}
                className={`text-3xl ${
                  scores[i] >= n
                    ? 'text-amber-500'
                    : 'text-neutral-300'
                }`}
              >
                {'\u2605'}
              </button>
            ))}
          </div>
        </div>
      ))}

      <div className="font-semibold">
        Total score: {scores.reduce((a,b) => a+b,0)}/30
      </div>

      <label className="block font-semibold" htmlFor="rating-reason">
        Why did you give this employee these ratings?
      </label>

      <textarea
        id="rating-reason"
        required
        minLength={10}
        maxLength={2000}
        rows={5}
        disabled={pending || done}
        value={reason}
        onChange={e => setReason(e.target.value)}
        className="w-full rounded-xl border bg-white p-3 text-neutral-900"
        placeholder="Please explain your ratings."
      />

      <button
        disabled={!valid || pending || done}
        className="w-full rounded-xl bg-red-600 p-3 font-bold text-white disabled:opacity-50"
        onClick={() => startTransition(async () => {
          try {
            const result = await submitRating(id, scores, reason);
            setMessage(result.error || 'Thank you. Your rating has been recorded.');
            if (!result.error) setDone(true);
          } catch {
            setMessage('Unable to submit. Please try again.');
          }
        })}
      >
        {done ? 'Rating submitted' : pending ? 'Submitting...' : 'Submit rating'}
      </button>

      <p role="status">{message}</p>
    </div>
  );
}