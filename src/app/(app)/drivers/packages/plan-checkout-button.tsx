'use client';

import { useState } from 'react';
import type { JaadPlanCode } from '@/lib/billing/plans';

const PLAN_BUTTON_STYLES: Record<JaadPlanCode, string> = {
  basic: 'bg-neutral-950 text-white hover:bg-neutral-800 dark:border dark:border-neutral-600',
  standard: 'bg-red-600 text-white hover:bg-red-700',
  business: 'bg-yellow-400 text-neutral-950 hover:bg-yellow-500',
  premium: 'bg-violet-700 text-white hover:bg-violet-800',
};

export default function PlanCheckoutButton({ planCode, label }: { planCode: JaadPlanCode; label: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function startCheckout() {
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planCode }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.authorizationUrl !== 'string') {
        throw new Error(result.error || 'Could not start bank transfer checkout. Please try again.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not start bank transfer checkout.');
      setLoading(false);
    }
  }

  return (
    <div className="mt-auto pt-5">
      <button
        type="button"
        onClick={startCheckout}
        disabled={loading}
        className={`inline-flex min-h-12 w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-wait disabled:opacity-60 ${PLAN_BUTTON_STYLES[planCode]}`}
      >
        {loading ? 'Connecting to Flutterwave…' : label}
      </button>
      {error && <p role="alert" className="mt-2 text-xs leading-5 text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
