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
  const [firstPassword, setFirstPassword] = useState(false);
  const [newPassword,setNewPassword]=useState('');
  const [confirmPassword,setConfirmPassword]=useState('');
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
    setFirstPassword(sessionStorage.getItem('jaad-admin-first-password')==='yes');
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

    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Enter the verification code sent to your email.');
      return;
    }

    if(firstPassword && (newPassword.length<12 || newPassword.length>128 || newPassword!==confirmPassword)){setError('Enter a new password of at least 12 characters and confirm it.');return;}
    setLoading(true);

    const supabase = createClient();

    try {
      await finishVerifiedLogin(
        supabase,
        'admin',
        email,
        otp,
        captchaToken,
        confirmed,
        firstPassword?newPassword:undefined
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
      setNewPassword('');setConfirmPassword('');
      sessionStorage.removeItem('jaad-admin-first-password');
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
    <main className="min-h-screen bg-[#09090b] text-[#18181b] flex items-center justify-center px-4 py-12">
      <section className="w-full max-w-[680px] overflow-hidden rounded-[20px] border border-red-600/60 bg-white text-zinc-900 shadow-[0_24px_100px_rgba(0,0,0,.65)] grid grid-cols-1 md:grid-cols-[.9fr_1.1fr]">
        <div className="bg-[#09090b] min-h-[180px] md:min-h-[410px] flex flex-col items-center justify-center gap-3 p-6 border-b md:border-b-0 md:border-r border-red-700/50">
          <Image
            src="/logo.png"
            alt="JAAD Logistics"
            width={144}
            height={88}
            priority
            className="object-contain"
          />
          <p className="text-zinc-400 text-xs text-center">
            Secure platform administration
          </p>
          <div className="hidden md:block w-14 h-[2px] bg-red-600" />
          <p className="hidden md:block text-zinc-500 text-xs text-center max-w-[240px]">
            Private access for authorized JAAD administrators.
          </p>
        </div>

        <div className="px-6 py-7 sm:px-8 sm:py-8 flex flex-col justify-center min-w-0">
        <p className="text-center text-[11px] font-bold uppercase tracking-[.16em] text-red-600">
          Administrator portal
        </p>

        <h1 className="mt-2 text-center text-[26px] font-extrabold tracking-tight">
          Verify your identity
        </h1>

        <p className="mt-3 text-center text-sm text-zinc-600">
          Enter the verification code sent to your email.
        </p>

        <form onSubmit={verify} className="mt-6 space-y-4">
          <label
            htmlFor="admin-verification-code"
            className="block text-center text-sm font-semibold"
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
                  .slice(0, 6)
              )
            }
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            autoFocus
            disabled={!ready || loading}
            className="w-full rounded-xl border border-zinc-300 bg-zinc-50 p-4 text-center text-xl tracking-widest"
          />

          {firstPassword&&<fieldset className="space-y-3 rounded-xl border border-zinc-300 p-4">
            <legend className="px-1 font-semibold text-zinc-900">Welcome — change your temporary password</legend>
            <label className="block text-sm">New password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={newPassword} onChange={e=>setNewPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-zinc-300 p-2"/></label>
            <label className="block text-sm">Confirm password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} className="mt-1 w-full rounded-lg border border-zinc-300 p-2"/></label>
          </fieldset>}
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