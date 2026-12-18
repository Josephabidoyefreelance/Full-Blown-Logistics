'use client';

import { useEffect, useState } from 'react';
import { getRecognitionSummary } from './recognition-summary-action';

type Summary = {
  total_ratings: number;
  total_points: number;
  average_score: number;
  average_appearance: number;
  average_behavior: number;
  average_communication: number;
  average_teamwork: number;
  average_reliability: number;
  average_leadership: number;
  feedback_count: number;
};

const criteria = [
  ['average_appearance', 'Appearance'],
  ['average_behavior', 'Behaviour'],
  ['average_communication', 'Communication'],
  ['average_teamwork', 'Teamwork'],
  ['average_reliability', 'Reliability'],
  ['average_leadership', 'Leadership']
] as const;

export default function RecognitionSummary({
  employeeId
}: {
  employeeId: string;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    setSummary(null);
    setError('');

    getRecognitionSummary(employeeId)
      .then(result => {
        if (!active) return;

        if (result.error) {
          setError(result.error);
        } else {
          setSummary(result.summary as Summary);
        }
      })
      .catch(() => {
        if (active) setError('Unable to load rating summary.');
      });

    return () => { active = false; };
  }, [employeeId]);

  if (error) {
    return <p role="alert" className="text-sm text-red-700">{error}</p>;
  }

  if (!summary) {
    return <p role="status" className="text-sm text-neutral-500">Loading overall ratings...</p>;
  }

  return (
    <section className="space-y-4 rounded-2xl border border-neutral-200 bg-white p-4 text-neutral-900">
      <h3 className="text-lg font-bold">Overall employee performance</h3>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900">
          <p className="text-xs font-semibold">Overall average</p>
          <p className="text-2xl font-bold">
            {Number(summary.average_score).toFixed(2)}/5
          </p>
        </div>

        <div className="rounded-xl bg-blue-50 p-3 text-blue-900">
          <p className="text-xs font-semibold">Total ratings</p>
          <p className="text-2xl font-bold">{summary.total_ratings}</p>
        </div>

        <div className="rounded-xl bg-green-50 p-3 text-green-900">
          <p className="text-xs font-semibold">Total points</p>
          <p className="text-2xl font-bold">{summary.total_points}</p>
        </div>

        <div className="rounded-xl bg-purple-50 p-3 text-purple-900">
          <p className="text-xs font-semibold">Written feedback</p>
          <p className="text-2xl font-bold">{summary.feedback_count}</p>
        </div>
      </div>

      {criteria.map(([key, label]) => {
        const score = Number(summary[key] || 0);

        return (
          <div key={key} className="space-y-1">
            <div className="flex justify-between text-sm">
              <span>{label}</span>
              <span className="font-semibold">{score.toFixed(2)}/5</span>
            </div>

            <div className="h-2 overflow-hidden rounded-full bg-neutral-100">
              <div
                className="h-full rounded-full bg-amber-500"
                style={{ width: `${Math.max(0, Math.min(100, score * 20))}%` }}
              />
            </div>
          </div>
        );
      })}

      <p className="text-xs text-neutral-500">
        Calculated from all recorded public ratings for this employee.
      </p>
    </section>
  );
}