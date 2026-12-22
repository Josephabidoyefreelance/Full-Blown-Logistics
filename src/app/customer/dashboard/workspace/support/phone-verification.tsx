'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const endpoint =
  '/api/customer/phone-verification';

type PhoneStatus = {
  verified: boolean;
  owner: boolean;
  maskedPhone: string;
};

export default function PhoneVerification({
  onVerified,
}: {
  onVerified: (verified: boolean) => void;
}) {
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [expiresAt, setExpiresAt] = useState(0);
  const lock = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(endpoint, {
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
      });

      if (!response.ok) {
        throw new Error('Phone verification status unavailable.');
      }

      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(`Verification API returned an unexpected response (HTTP ${response.status}).`);
      }

      const result = await response.json();

      setStatus(result);
      onVerified(result.verified === true);

      if (result.verified === true) {
        setCode('');
        setError('');
      }

    } catch {
      setStatus(null);
      onVerified(false);
      setError('Unable to check phone verification status.');
    }
  }, [onVerified]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!code) return;

    const timer = window.setInterval(() => {
      if (Date.now() >= expiresAt) {
        setCode('');
        setError('Verification expired. Request a new code.');
        void refresh();
        return;
      }

      void refresh();
    }, 5000);

    return () => window.clearInterval(timer);
  }, [code, expiresAt, refresh]);

  async function verify() {
    if (lock.current || !status?.owner) return;

    lock.current = true;
    setBusy(true);
    setError('');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({}),
        credentials: 'same-origin',
        redirect: 'error',
      });

      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(`Verification API returned an unexpected response (HTTP ${response.status}).`);
      }

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error || 'Verification could not be started.'
        );
      }

      if (result.verified === true) {
        await refresh();
        return;
      }

      if (!/^\d{6}$/.test(result.code ?? '')) {
        throw new Error('Invalid verification response.');
      }

      setCode(result.code);
      setExpiresAt(Date.now() + 600000);

    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Verification failed.'
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (status?.verified) return null;

  return (
    <section className="rounded-lg border border-amber-500/40 bg-white p-3 text-sm text-neutral-900 shadow-lg dark:bg-neutral-900 dark:text-white">
      <p className="font-semibold">
        Activate your registered phone
      </p>

      {status?.maskedPhone && (
        <p className="mt-1">{status.maskedPhone}</p>
      )}

      {!status && !error && (
        <p className="mt-1">Checking phone authorization...</p>
      )}

      {status && !status.owner && (
        <p className="mt-1">
          Your company owner must verify the registered phone.
        </p>
      )}

      {status?.owner && !code && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void verify()}
          className="mt-2 rounded-md bg-blue-600 px-3 py-2 text-white disabled:opacity-50"
        >
          {busy ? 'Requesting...' : 'Verify registered phone'}
        </button>
      )}

      {code && (
        <div className="mt-2">
          <p>Answer the verification call and enter this code:</p>
          <p className="my-2 text-2xl font-bold tracking-widest">
            {code}
          </p>
          <p>Waiting for verification confirmation...</p>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-red-500">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => void refresh()}
        className="mt-2 block text-sm underline"
      >
        Refresh verification status
      </button>
    </section>
  );
}