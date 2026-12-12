'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export default function CustomerErpSignupPage() {
  const router = useRouter();
  const [companyName, setCompanyName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'details' | 'verify'>('details');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function sendCode(e: React.FormEvent) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const supabase = createClient();
      const { error: otpError } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, data: { full_name: fullName.trim(), company_name: companyName.trim(), account_type: 'jaad_erp_tenant' } } });
      if (otpError) throw otpError;
      setStep('verify');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not send the email verification code.'); }
    finally { setBusy(false); }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const supabase = createClient();
      const { error: otpError } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
      if (otpError) throw otpError;
      const response = await fetch('/api/customer/tenant-provision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyName, fullName }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) throw new Error(payload.error || 'Could not set up your company workspace.');
      router.push('/packages?onboarding=company-created');
      router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not verify the code.'); }
    finally { setBusy(false); }
  }

  const field = 'mt-2 w-full';

  return (
    <main className="jaad-auth-page">
      <style>{`
        .jaad-auth-page{min-height:100svh;width:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;position:relative;overflow-x:hidden;overflow-y:auto;padding:92px 18px 38px;background:radial-gradient(ellipse at 84% 8%,rgba(143,22,25,.42),transparent 42%),radial-gradient(ellipse at 12% 90%,rgba(36,36,40,.25),transparent 42%),#09090b;color:#111114}
        .jaad-back{position:fixed!important;left:20px!important;top:20px!important;z-index:10000!important;display:inline-flex!important;align-items:center!important;gap:8px!important;padding:10px 15px!important;border:1px solid #ff6b64!important;border-radius:999px!important;background:#e5231b!important;color:#fff!important;text-decoration:none!important;font-size:13px!important;font-weight:800!important;line-height:1.2!important;box-shadow:0 4px 18px #0008!important;visibility:visible!important;opacity:1!important;filter:none!important}
        .jaad-back:hover{background:#c91c16!important;color:#fff!important}
        .jaad-back:focus-visible{outline:3px solid #e5231b!important;outline-offset:3px!important}
        .jaad-shell{position:relative;width:min(100%,680px);margin:0 auto;flex:0 1 680px}
        .jaad-card{width:100%;overflow:hidden;box-sizing:border-box;background:#fff;border:1px solid #b91c1c99;border-radius:20px;display:grid;grid-template-columns:.9fr 1.1fr;box-shadow:0 24px 80px #0008;}
        .jaad-card-header{height:116px!important;min-height:116px!important;box-sizing:border-box!important;display:flex!important;align-items:center!important;justify-content:center!important;background:#09090b!important;padding:12px 24px!important;border-bottom:1px solid #242428!important;overflow:hidden!important;position:relative!important}
        .jaad-logo{display:block!important;width:132px!important;height:86px!important;max-width:100%!important;object-fit:contain!important;object-position:center!important;margin:0 auto!important;position:static!important;z-index:1!important;filter:drop-shadow(0 2px 10px #0008)!important}
        .jaad-card-body{box-sizing:border-box;padding:26px 30px 28px;background:#fff;color:#111114}
        .jaad-card-body h1{margin:0!important;text-align:center!important;color:#111114!important;font-size:25px!important;line-height:1.2!important;font-weight:800!important;letter-spacing:-.035em}
        .jaad-card-body .jaad-subtitle{margin:8px 0 0!important;text-align:center;color:#686872;font-size:11px;line-height:1.55}
        .jaad-card-body label:not(.jaad-remember){display:block;color:#555560;font-size:10px;font-weight:750;letter-spacing:.045em;margin-bottom:7px}
        .jaad-card-body input:not([type="checkbox"]),.jaad-card-body select{display:block;width:100%;min-width:0;box-sizing:border-box;border:1px solid #d8dbe2!important;border-radius:9px!important;background:#eaf1ff!important;padding:12px 13px!important;color:#111114!important;font-size:13px!important;line-height:1.35!important;outline:none;box-shadow:none!important}
        .jaad-card-body input:not([type="checkbox"]):focus,.jaad-card-body select:focus{border-color:#e5231b!important;box-shadow:0 0 0 3px #e5231b18!important}
        .jaad-card-body input[type="checkbox"]{accent-color:#16a34a;flex:0 0 auto}
        .jaad-card-body button:not(.jaad-secondary):not(.jaad-legal):not(.jaad-password-toggle){box-sizing:border-box;min-height:43px;border:0;border-radius:9px;background:#e5231b;color:#fff;font-size:12px;font-weight:800;line-height:1.25;padding:12px 14px;cursor:pointer}
        .jaad-card-body button:not(.jaad-secondary):not(.jaad-legal):not(.jaad-password-toggle):hover{background:#c91c16}
        .jaad-card-body button:disabled{opacity:.6;cursor:not-allowed}
        .jaad-card-body button.jaad-password-toggle{position:absolute!important;right:12px!important;top:0!important;bottom:0!important;transform:none!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;width:auto!important;min-height:0!important;height:100%!important;padding:6px 8px!important;margin:0!important;background:transparent!important;border:0!important;border-radius:5px!important;box-shadow:none!important;color:#62626b!important;font-size:12px!important;font-weight:650!important;line-height:1.25!important;cursor:pointer!important}
        .jaad-card-body button.jaad-password-toggle:hover{background:transparent!important;color:#e5231b!important}
        .jaad-card-body .jaad-secondary{display:block;width:100%;min-height:0!important;margin-top:12px!important;padding:7px 4px!important;border:0!important;background:transparent!important;color:#62626b!important;font-size:12px!important;font-weight:650!important}
        .jaad-card-body .jaad-secondary:hover{color:#e5231b!important}
        .jaad-card-body .jaad-legal{min-height:0!important;padding:0!important;background:transparent!important;color:inherit!important;border:0!important;font-size:inherit!important;font-weight:inherit!important;text-decoration:underline;cursor:pointer}
        .jaad-card-body .jaad-auth-error{margin:12px 0 0;color:#b91c1c;font-size:12px;line-height:1.5}
        .jaad-card-body .jaad-remember{display:flex!important;align-items:center;gap:8px;margin:16px 0 0!important;color:#62626b!important;font-size:11px!important;font-weight:500!important;letter-spacing:0!important}
        .jaad-card-body .jaad-turnstile{display:flex;justify-content:center;max-width:100%;overflow:hidden;margin-top:18px}
        .jaad-card-body .jaad-account-link{margin:20px 0 0;text-align:center;color:#62626b;font-size:12px;line-height:1.6}
        .jaad-card-body .jaad-account-link a{color:#e5231b;font-weight:700;text-decoration:underline}
        .jaad-legal-footer{margin:18px 0 0;text-align:center;color:#ffffffa6;font-size:11px;line-height:1.6}
        .jaad-legal-footer button{color:#fff;text-decoration:underline}

        .jaad-card-body .jaad-name-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
        .jaad-card-body .jaad-name-grid>div{min-width:0}
        .jaad-card-body .jaad-name-grid input{width:100%}
        .jaad-card-body .jaad-form-field{margin-top:22px}
        .jaad-card-body .jaad-form-stack{display:grid;gap:15px;margin-top:24px}
        @media(max-width:420px){.jaad-card-body .jaad-name-grid{grid-template-columns:1fr}}
        @media(max-width:520px){.jaad-auth-page{padding:84px 14px 28px}.jaad-back{left:14px!important;top:14px!important}.jaad-shell{width:100%;flex-basis:100%}.jaad-card-header{height:106px!important;min-height:106px!important;padding:10px 20px!important}.jaad-logo{width:122px!important;height:82px!important}.jaad-card-body{padding:24px 21px 25px}.jaad-card-body h1{font-size:23px!important}}

        .jaad-card-header{height:auto!important;min-height:410px!important;flex-direction:column!important;gap:14px!important;border-bottom:0!important;border-right:1px solid #991b1b88!important}
        .jaad-card-body{display:flex;flex-direction:column;justify-content:center;min-width:0}
        .jaad-card-header:after{content:"Secure customer access";position:absolute;top:calc(50% + 70px);left:0;right:0;text-align:center;color:#a1a1aa;font-size:12px}
        @media(max-width:640px){.jaad-card{grid-template-columns:1fr!important}.jaad-card-header{height:170px!important;min-height:170px!important;border-right:0!important;border-bottom:1px solid #991b1b88!important}.jaad-card-header:after{top:calc(50% + 48px);font-size:11px}.jaad-shell{width:min(100%,440px)}}

        .jaad-card-body input:not([type="checkbox"]) {
            background: #09090b !important;
            color: #ffffff !important;
            caret-color: #ffffff !important;
            border: 1px solid #52525b !important;
            color-scheme: dark;
        }

        .jaad-card-body input::placeholder {
            color: #a1a1aa !important;
            opacity: 1;
        }

        .jaad-card-body input:-webkit-autofill,
        .jaad-card-body input:-webkit-autofill:hover,
        .jaad-card-body input:-webkit-autofill:focus {
            -webkit-text-fill-color: #ffffff !important;
            -webkit-box-shadow: 0 0 0 1000px #09090b inset !important;
            caret-color: #ffffff !important;
        }

        .jaad-card-header:after {
            content: "Secure company registration";
        }

        .jaad-card-body form {
            width: 100%;
        }

        .jaad-card-body form > label {
            margin-top: 16px;
        }

        .jaad-card-body form > button {
            margin-top: 12px;
        }
`}</style>

      <Link href="/" className="jaad-back">
        Back to website
      </Link>

      <div className="jaad-shell">
        <div className="jaad-card">
          <div className="jaad-card-header">
            <Image
              src="/logo.png"
              alt="JAAD Logistics"
              width={132}
              height={86}
              className="jaad-logo"
              priority
            />
          </div>

          <div className="jaad-card-body">
            <h1>Register your company ERP</h1>

            <p className="jaad-subtitle">
              Create a private workspace for your company.
              Your business records are separated from other
              JAAD tenants. Choose your subscription after
              email verification.
            </p>

            {step === 'details' ? (
              <form onSubmit={sendCode} className="mt-4">
                <label>
                  Company name
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    autoComplete="organization"
                    className={field}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                  />
                </label>

                <label>
                  Your full name
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    autoComplete="name"
                    className={field}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </label>

                <label>
                  Business email
                  <input
                    required
                    type="email"
                    autoComplete="email"
                    className={field}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full"
                >
                  {busy ? 'Sending codeâ€¦' : 'Send verification code'}
                </button>
              </form>
            ) : (
              <form onSubmit={verify} className="mt-4">
                <p className="jaad-subtitle">
                  Enter the verification code sent to
                  {' '}<strong>{email}</strong>.
                </p>

                <label>
                  Email verification code
                  <input
                    required
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className={field}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full"
                >
                  {busy ? 'Verifyingâ€¦' : 'Verify and create workspace'}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  className="jaad-secondary"
                  onClick={() => {
                    setError('');
                    setCode('');
                    setStep('details');
                  }}
                >
                  Back
                </button>
              </form>
            )}

            {error && (
              <p role="alert" className="jaad-auth-error">
                {error}
              </p>
            )}

            <p className="jaad-account-link">
              Already registered?{' '}
              <Link href="/customer/login">Sign in</Link>
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}