'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { activateSubscription } from './subscription-admin-actions';

export default function SubscriptionActivation({
  companyId,
  companyName,
  currentPlan,
  suspended,
}: {
  companyId: string;
  companyName: string;
  currentPlan: string;
  suspended: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);

  const [plan, setPlan] = useState(
    ['basic', 'standard', 'premium'].includes(currentPlan)
      ? currentPlan : ''
  );
  const [duration, setDuration] = useState('7');
  const [unit, setUnit] = useState('days');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);

  const field = 'w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-white';

  function close() {
    if (!busy.current) dialog.current?.close();
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (busy.current || !confirmed) return;

    busy.current = true;
    setPending(true);
    setMessage('');

    try {
      const result = await activateSubscription({
        companyId,
        plan,
        duration: Number(duration),
        unit,
        reason,
      });

      setSuccess(result.ok);
      setMessage(result.message);

      if (result.ok) {
        setConfirmed(false);
        router.refresh();
      }
    } catch {
      setSuccess(false);
      setMessage('Unable to confirm activation. Refresh before retrying.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="rounded-md border border-neutral-300 px-2 py-2 text-xs font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
        onClick={() => {
          setMessage('');
          setSuccess(false);
          setConfirmed(false);
          dialog.current?.showModal();
        }}
      >
        {suspended ? 'Reactivate subscription' : 'Manually activate'}
      </button>

      <dialog
        ref={dialog}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-neutral-200 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
        onClick={e => {
          if (e.target === e.currentTarget) close();
        }}
        onCancel={e => {
          if (busy.current) e.preventDefault();
        }}
      >
        <form onSubmit={submit} className="flex max-h-[85dvh] flex-col">
          <header className="flex items-center justify-between border-b p-4 dark:border-neutral-700">
            <div>
              <h2 className="text-base font-semibold">
                Manual subscription activation
              </h2>
              <p className="mt-1 text-xs text-neutral-500">
                {companyName}
              </p>
            </div>
            <button type="button" onClick={close} disabled={pending}>
              Close
            </button>
          </header>

          <div className="space-y-4 overflow-y-auto p-4">
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Package</span>
              <select
                required
                className={field}
                value={plan}
                disabled={pending || success}
                onChange={e => setPlan(e.target.value)}
              >
                <option value="">Select package</option>
                <option value="basic">Basic - NGN 5,000/month</option>
                <option value="standard">Standard - NGN 10,000/month</option>
                <option value="premium">Premium - NGN 15,000/month</option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-xs font-semibold">Duration</span>
                <input
                  required
                  type="number"
                  min="1"
                  step="1"
                  className={field}
                  value={duration}
                  disabled={pending || success}
                  onChange={e => setDuration(e.target.value)}
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-semibold">Period</span>
                <select
                  className={field}
                  value={unit}
                  disabled={pending || success}
                  onChange={e => setUnit(e.target.value)}
                >
                  <option value="hours">Hours</option>
                  <option value="days">Days</option>
                  <option value="weeks">Weeks</option>
                  <option value="months">Months</option>
                  <option value="years">Years</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold">Reason</span>
              <textarea
                required
                minLength={3}
                maxLength={1000}
                rows={3}
                className={field}
                value={reason}
                disabled={pending || success}
                onChange={e => setReason(e.target.value)}
                placeholder="Reason for complimentary access"
              />
            </label>

            <div className="rounded-lg bg-neutral-100 p-3 text-xs dark:bg-neutral-800">
              <p>Payment required: NGN 0</p>
              <p className="mt-2">
                Valid subscriptions are extended. Expired subscriptions
                restart immediately. The selected package applies immediately.
              </p>
              <p className="mt-2">
                This operation does not record a payment. Manual activation also removes administrative suspension.
              </p>
            </div>

            <label className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                required
                checked={confirmed}
                disabled={pending || success}
                onChange={e => setConfirmed(e.target.checked)}
              />
              I authorize this complimentary subscription.
            </label>

            {message && (
              <p
                role="status"
                className={success ? 'text-sm text-green-600' : 'text-sm text-red-600'}
              >
                {message}
              </p>
            )}
          </div>

          <footer className="flex justify-end gap-2 border-t p-4 dark:border-neutral-700">
            <button
              type="button"
              disabled={pending}
              onClick={close}
              className="rounded-lg border px-4 py-2 text-sm"
            >
              {success ? 'Done' : 'Cancel'}
            </button>
            {!success && (
              <button
                type="submit"
                disabled={pending || !confirmed}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {pending ? 'Activating...' : 'Activate subscription'}
              </button>
            )}
          </footer>
        </form>
      </dialog>
    </>
  );
}
