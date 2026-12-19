
'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { deactivateSubscription, resumeSubscription } from './subscription-admin-actions';

export default function SubscriptionDeactivation({
  companyId,
  companyName,
  suspended,
}: {
  companyId: string;
  companyName: string;
  suspended: boolean;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);

  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);

  function close() {
    if (!busy.current) dialog.current?.close();
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (busy.current || !confirmed || success) return;

    busy.current = true;
    setPending(true);
    setMessage('');

    try {
      const result = await (suspended ? resumeSubscription : deactivateSubscription)({
        companyId,
        reason,
      });

      setSuccess(result.ok);
      setMessage(result.message);

      if (result.ok) {
        setConfirmed(false);
        router.refresh();
      }
    } catch {
      setMessage('Unable to confirm subscription change. Refresh before retrying.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={pending}
        className="mt-2 w-full rounded-md border border-red-300 px-2 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-neutral-800"
        onClick={() => {
          setReason('');
          setConfirmed(false);
          setSuccess(false);
          setMessage('');
          dialog.current?.showModal();
        }}
      >
        {suspended ? 'Resume subscription' : 'Suspend subscription'}
      </button>

      <dialog
        ref={dialog}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:bg-neutral-900 dark:text-white"
        onCancel={e => {
          if (busy.current) e.preventDefault();
        }}
        onClick={e => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <form
          onSubmit={submit}
          className="flex max-h-[85dvh] flex-col text-left"
        >
          <header className="border-b p-4">
            <h2 className="text-base font-semibold">
              {suspended ? 'Resume subscription' : 'Suspend subscription'}
            </h2>
            <p className="mt-1 text-sm text-neutral-500">
              {companyName}
            </p>
          </header>

          <div className="space-y-4 overflow-y-auto p-4">
            <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
              {suspended
                ? 'Remove administrative suspension without changing the package, expiry date, payment records or user-level bans.'
                : 'Suspend subscription-controlled ERP access. Existing payment records and subscription dates are preserved.'}
            </p>

            <label className="block space-y-2">
              <span className="text-sm font-semibold">
                {suspended ? 'Reason for resumption' : 'Reason for suspension'}
              </span>

              <textarea
                required
                minLength={3}
                maxLength={1000}
                rows={4}
                value={reason}
                disabled={pending || success}
                onChange={e => setReason(e.target.value)}
                className="w-full rounded-lg border bg-transparent p-3 text-sm"
              />
            </label>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                required
                checked={confirmed}
                disabled={pending || success}
                onChange={e => setConfirmed(e.target.checked)}
              />
              {suspended ? 'I authorize this subscription resumption.' : 'I authorize this subscription suspension.'}
            </label>

            {message && (
              <p
                role="status"
                className={success
                  ? 'text-sm text-green-600'
                  : 'text-sm text-red-600'}
              >
                {message}
              </p>
            )}
          </div>

          <footer className="flex justify-end gap-2 border-t p-4">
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
                disabled={pending || !confirmed || success}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {pending ? 'Processing...' : suspended ? 'Resume' : 'Suspend'}
              </button>
            )}
          </footer>
        </form>
      </dialog>
    </>
  );
}
