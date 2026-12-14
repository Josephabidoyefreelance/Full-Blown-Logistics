'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import TurnstileBox from '@/components/turnstile-box';
import { createClient } from '@/lib/supabase/client';
import { finishVerifiedLogin } from '@/lib/security/verified-login-client';

export default function AdminVerifyPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const pending = sessionStorage.getItem(
      'jaad-admin-pending-email'
    );

    if (!pending) {
      router.replace('/admin/login');
      return;
    }

    setEmail(pending);
    setReady(true);
  }, [router]);

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (loading || !ready) return;

    if (!confirmed || !captchaToken) {
      setError('Complete the confirmation and Cloudflare security check.');
      return;
    }

    setError('');

    if (!/^\d{6,10}$/.test(otp.trim())) {
      setError('Enter the verification code sent to your email.');
      return;
    }

    setLoading(true);

    const supabase = createClient();

    try {
      await finishVerifiedLogin(
        supabase,
        'admin',
        email,
        otp,
        captchaToken,
        confirmed
      );

      const { data, error: sessionError } =
        await supabase.auth.getSession();

      if (sessionError || !data.session) {
        throw new Error('Verified session unavailable.');
      }

      const check = await fetch('/api/admin/session-check', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accessToken: data.session.access_token,
        }),
        cache: 'no-store',
      });

      if (!check.ok) {
        throw new Error('Administrator authorization failed.');
      }

      sessionStorage.removeItem(
        'jaad-admin-pending-email'
      );

      setOtp('');
      router.replace('/dashboard');
      router.refresh();

    } catch (err) {
      await supabase.auth.signOut({
        scope: 'local',
      }).catch(() => undefined);

      setError(
        err instanceof Error
          ? err.message
          : 'Verification failed.'
      );
    } finally {
      setCaptchaToken('');
      setCaptchaReset(value => value + 1);
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#09090b] flex items-center justify-center px-4 py-12">
      <section className="w-full max-w-md overflow-hidden rounded-2xl border border-red-600/60 bg-white text-zinc-900 shadow-2xl">
        <div className="flex h-28 w-full shrink-0 items-center justify-center bg-black">
          <Image
            src="/logo.png"
            alt="JAAD Logistics"
            width={144}
            height={88}
            priority
            className="object-contain"
          />
        </div>

        <div className="p-6">
        <p className="text-xs font-bold uppercase tracking-widest text-red-600">
          Administrator portal
        </p>

        <h1 className="mt-2 text-2xl font-bold">
          Verify your identity
        </h1>

        <p className="mt-3 text-sm text-zinc-600">
          Enter the verification code sent to your email.
        </p>

        <form onSubmit={verify} className="mt-6 space-y-4">
          <label
            htmlFor="admin-verification-code"
            className="block text-sm font-semibold"
          >
            Verification code
          </label>

          <input
            id="admin-verification-code"
            value={otp}
            onChange={event =>
              setOtp(
                event.target.value
                  .replace(/\D/g, '')
                  .slice(0, 10)
              )
            }
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={10}
            required
            autoFocus
            disabled={!ready || loading}
            className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-4 text-center text-xl tracking-widest"
          />

          <label className="flex items-start gap-2 text-sm text-zinc-700">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={event => setConfirmed(event.target.checked)}
              required
              className="mt-1 accent-red-600"
            />
            I confirm that I am authorized to access this account.
          </label>

          <TurnstileBox
            action="admin_verify"
            resetKey={captchaReset}
            onToken={setCaptchaToken}
          />

          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}

          <button
            disabled={!ready || loading || !confirmed || !captchaToken}
            className="w-full rounded-xl bg-red-600 py-3 text-sm font-bold text-white disabled:opacity-50"
          >
            {loading ? 'Verifying...' : 'Verify and sign in'}
          </button>
        </form>

        <Link
          href="/admin/login"
          onClick={() =>
            sessionStorage.removeItem(
              'jaad-admin-pending-email'
            )
          }
          className="mt-5 block text-center text-sm text-red-600 underline"
        >
          Restart sign-in
        </Link>
        </div>
      </section>
    </main>
  );
}