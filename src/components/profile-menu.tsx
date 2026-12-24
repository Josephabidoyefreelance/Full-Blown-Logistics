'use client';
import { validateImageUpload, IMAGE_ACCEPT } from '@/lib/security/image-upload';

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';

type Props = {
  portal?: 'internal' | 'erp' | 'customer';
  userId: string;
  name: string;
  role: string;
  email: string;
  avatarUrl: string | null;
  workspaceDisplayName?: string;
};

type Settings = {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  company_name: string;
  business_address: string;
  currency: string;
  tax_rate: string;
  logo_url: string;
};

const CURRENCIES = [
  ['NGN', 'Nigerian Naira (₦)'], ['USD', 'US Dollar ($)'], ['GBP', 'British Pound (£)'],
  ['EUR', 'Euro (€)'], ['CAD', 'Canadian Dollar (C$)'], ['AUD', 'Australian Dollar (A$)'],
  ['NZD', 'New Zealand Dollar (NZ$)'], ['GHS', 'Ghanaian Cedi (GH₵)'], ['KES', 'Kenyan Shilling (KSh)'],
  ['ZAR', 'South African Rand (R)'], ['INR', 'Indian Rupee (₹)'], ['AED', 'UAE Dirham (د.إ)'],
  ['XOF', 'West African CFA franc'], ['XAF', 'Central African CFA franc'], ['JPY', 'Japanese Yen (¥)'],
  ['CNY', 'Chinese Yuan (¥)'], ['CHF', 'Swiss Franc (CHF)'], ['SGD', 'Singapore Dollar (S$)'],
  ['BRL', 'Brazilian Real (R$)'], ['MXN', 'Mexican Peso ($)'], ['SAR', 'Saudi Riyal (﷼)'],
] as const;

const emptySettings = (email: string): Settings => ({
  first_name: '', last_name: '', email, phone: '', company_name: '', business_address: '',
  currency: '', tax_rate: '', logo_url: '',
});

export default function ProfileMenu({ userId, name, role, email, avatarUrl, workspaceDisplayName, portal = 'customer' }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const settingsEndpoint = portal === 'customer'
    ? '/api/customer/workspace-settings'
    : '/api/internal/workspace-settings';
  const logoEndpoint = portal === 'customer'
    ? '/api/customer/workspace-logo'
    : '/api/internal/workspace-logo';
  const [canEditWorkspace, setCanEditWorkspace] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [signedLogoUrl, setSignedLogoUrl] = useState('');
  const [settings, setSettings] = useState<Settings>(emptySettings(email));
  const removeImageDialog = useRef<HTMLDialogElement>(null);
  const keepImageButton = useRef<HTMLButtonElement>(null);

  // Never leave a confirmation open after its workspace or image changes.
  useEffect(() => {
    if (removeImageDialog.current?.open) removeImageDialog.current.close();
  }, [userId, portal, customerId, settings.logo_url, canEditWorkspace, busy]);


  useEffect(() => {
    let cancelled = false;
    setCanEditWorkspace(false);
    setProfileReady(false);
    setWorkspaceReady(false);
    setCustomerId('');
    setSignedLogoUrl('');
    (async () => {
      setError(''); setMessage('');
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('first_name,last_name,full_name,email,phone')
        .eq('id', userId).maybeSingle();
      if (cancelled) return;
      if (profileError) setError('Personal profile could not be loaded. Please refresh or sign in again.');

       // Always load personal details, even when the customer ERP is locked.
       // Display name comes from the same server-rendered workspace header.
       // It is display-only: profile affiliation is not proof of tenant write access.
       setProfileReady(!profileError);
        const fallbackNames = (profile?.full_name ?? name).trim().split(/\s+/);
       const personal = {
         first_name: profile?.first_name ?? fallbackNames[0] ?? '',
         last_name: profile?.last_name ?? fallbackNames.slice(1).join(' '),
         email: profile?.email ?? email,
         phone: profile?.phone ?? '',
       };
       setCustomerId('');
       setSettings({ ...emptySettings(email), ...personal, company_name: workspaceDisplayName ?? "" });
       try {
         const response = await fetch(settingsEndpoint, { cache: 'no-store' });
         if (cancelled) return;
         if (!response.ok) {
           const info = await response.json().catch(() => ({}));
           setError(`Workspace settings could not be loaded (${response.status}): ${info.error || 'Please check workspace membership and database preferences policy.'}`);
           return;
         }
         const tenant = await response.json();
         if (cancelled) return;
         if (typeof tenant.company_id !== 'string' || !CURRENCIES.some(([code]) => code === tenant.currency) || tenant.tax_rate == null || !Number.isFinite(Number(tenant.tax_rate))) {
           setError('Invalid workspace preferences. Please reload.');
           return;
         }
         setWorkspaceReady(true);
         setCustomerId(tenant.company_id);
          setCanEditWorkspace(tenant.is_owner === true);
         // Logo image uses a short-lived signed URL, even when the bucket is private.
         void fetch(logoEndpoint, { cache: 'no-store' })
           .then((r) => r.ok ? r.json() : null)
           .then((data) => { if (!cancelled) setSignedLogoUrl(typeof data?.url === 'string' ? data.url : ''); })
           .catch(() => { if (!cancelled) setSignedLogoUrl(''); });
         setSettings({
           ...emptySettings(email), ...personal,
           company_name: tenant.company_name ?? workspaceDisplayName,
           business_address: tenant.business_address ?? '',
           currency: tenant.currency ?? '',
           tax_rate: String(tenant.tax_rate ?? ''),
           logo_url: tenant.logo_url ?? '',
         });
       } catch {
         if (!cancelled) setMessage('Workspace settings are temporarily unavailable. Personal details can still be edited.');
       }
    })();
    return () => { cancelled = true; };
  }, [userId, email, name, supabase, workspaceDisplayName, settingsEndpoint, logoEndpoint]);

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  // The owner can retry workspace resolution even if the initial GET failed.
  // The logo button must remain interactive; backend authorization is final.
  async function resolveCompanyId(): Promise<string | null> {
    if (customerId) return customerId;
    try {
      const response = await fetch(settingsEndpoint, { cache: 'no-store' });
      const info = await response.json().catch(() => ({}));
      if (!response.ok || typeof info.company_id !== 'string' ||
          !/^[0-9a-f-]{36}$/i.test(info.company_id)) {
        setError(`Cannot identify your authorized company (${response.status}): ${info.error || 'Please sign in and select your workspace.'}`);
        return null;
      }
      setCustomerId(info.company_id);
      return info.company_id;
    } catch {
      setError('Cannot contact workspace settings. Please check the server and try again.');
      return null;
    }
  }

  function requestRemoveCustomerLogo() {
    if (portal !== 'customer' || busy || !canEditWorkspace || !customerId || !settings.logo_url) return;
    const dialog = removeImageDialog.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    keepImageButton.current?.focus();
  }

  function cancelRemoveCustomerLogo() {
    removeImageDialog.current?.close();
  }

  async function confirmRemoveCustomerLogo() {
    if (!removeImageDialog.current?.open) return;
    removeImageDialog.current.close();
    await removeCustomerLogo();
  }

  async function removeCustomerLogo() {
    if (portal !== 'customer' || busy || !canEditWorkspace || !customerId || !settings.logo_url) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch(settingsEndpoint, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_id: customerId, logo_path: null }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok || result.company_id !== customerId || result.logo_url !== '') {
        throw new Error('Company image removal could not be confirmed. Please reload and retry.');
      }
      update('logo_url', '');
      setSignedLogoUrl('');
      window.dispatchEvent(new CustomEvent('jaad:customer-logo-updated', {
        detail: { companyId: customerId, logoUrl: '' },
      }));
      setMessage('Company image removed.');
      router.refresh();
    } catch {
      setError('Company image removal could not be confirmed. Please reload and retry.');
    } finally {
      setBusy(false);
    }
  }

  async function uploadLogo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // Selecting the same image twice should still trigger upload
    if (!file) return;
    if (!canEditWorkspace || !customerId) {
      setError('Workspace logo editing is not authorized.');
      return;
    }
    setError(''); setMessage('');
    const companyId = await resolveCompanyId();
    if (!companyId) return;
    const validation = validateImageUpload(file); if (!validation.ok) { setError(validation.error); return; }

    setBusy(true);
    let path: string;
    try {
      const endpoint =
        settingsEndpoint === '/api/customer/workspace-settings'
          ? '/api/customer/image-upload'
          : settingsEndpoint === '/api/internal/workspace-settings'
            ? '/api/internal/image-upload'
            : null;

      if (!endpoint) {
        throw new Error('Invalid workspace context.');
      }

      const form = new FormData();
      form.append('file', file);

      const response = await fetch(endpoint, {
        method: 'POST',
        body: form,
        credentials: 'same-origin',
        cache: 'no-store',
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok || result.ok !== true) {
        throw new Error(result.error || 'Logo upload failed.');
      }

      if (
        result.bucket !== 'logos' ||
        typeof result.path !== 'string' ||
        !result.path.startsWith(`${companyId}/`)
      ) {
        throw new Error('Workspace upload verification failed.');
      }

      path = result.path;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Logo upload failed.');
      setBusy(false);
      return;
    }
    // Persist by *storage object key*; the server constructs the canonical URL
    // from the authenticated workspace and verifies ownership and existence.
    let saved: Response;
    try {
      saved = await fetch(settingsEndpoint, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_name: settings.company_name, currency: settings.currency, tax_rate: Number(settings.tax_rate),
          company_id: companyId, business_address: settings.business_address, logo_path: path,
        }),
      });
    } catch {
      setError('Logo uploaded, but saving company branding failed. Check your connection and retry.');
      setBusy(false); return;
    }
    if (!saved.ok) {
      const result = await saved.json().catch(() => ({}));
      setError(`Logo uploaded, but saving company branding failed: ${result.error || 'Permission denied'}`);
      setBusy(false); return;
    }
    const savedLogoResult = await saved.json().catch(() => ({}));
    if (!savedLogoResult.ok || savedLogoResult.company_id !== companyId || typeof savedLogoResult.logo_url !== 'string') {
      setError('Logo uploaded, but the workspace could not confirm its saved branding.');
      setBusy(false); return;
    }
    update('logo_url', savedLogoResult.logo_url);
    window.dispatchEvent(new CustomEvent('jaad:customer-logo-updated', {
      detail: { companyId, logoUrl: savedLogoResult.logo_url },
    }));
    window.dispatchEvent(new Event('jaad:workspace-preferences-updated'));
    const preview = await fetch(logoEndpoint, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
    setSignedLogoUrl(typeof preview?.url === 'string' ? preview.url : '');
    setMessage('Company logo saved to your workspace.');
    setBusy(false);
    router.refresh();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceReady || !profileReady) return;
    setBusy(true); setError(''); setMessage('');
    const tax = Number(settings.tax_rate);
    if (canEditWorkspace && (!Number.isFinite(tax) || tax < 0 || tax > 100)) {
      setError('Tax must be a number from 0 to 100.'); setBusy(false); return;
    }
    // Never grant broad UPDATE on profiles: a narrow, self-only RPC edits
    // contact fields without exposing company_id, role_id or account status.
    const { error: profileError } = await supabase.rpc(
      portal === 'customer'
        ? 'jaad_customer_update_own_profile'
        : 'jaad_internal_update_own_profile',
      {
      p_first_name: settings.first_name.trim(),
      p_last_name: settings.last_name.trim(),
      p_phone: settings.phone.trim(),
    });
    if (profileError) { setError(`Could not save personal details: ${profileError.message}`); setBusy(false); return; }
    const { data: authData, error: authError } = await supabase.auth.getUser();

    if (authError || !authData.user) {
      setError('Your session has expired. Sign in again.');
      setBusy(false);
      return;
    }
    const requestedEmail = settings.email.trim();
    let emailConfirmationPending = false;
    if (requestedEmail && authData.user?.email && requestedEmail.toLowerCase() !== authData.user.email.toLowerCase()) {
      // Auth email changes require Supabase verification; do not directly
      // rewrite profiles.email and create an identity mismatch.
      const { error: emailError } = await supabase.auth.updateUser({ email: requestedEmail });
      if (emailError) { setError(`Personal details saved, but email update failed: ${emailError.message}`); setBusy(false); return; }
      emailConfirmationPending = true;
    }
    const verifiedCompanyId = canEditWorkspace ? customerId : '';
    if (verifiedCompanyId) {
      const response = await fetch(settingsEndpoint, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        // No logo_url here: a stale browser image must never block currency/tax saving.
        body: JSON.stringify({company_id:verifiedCompanyId,company_name:settings.company_name,currency:settings.currency,tax_rate:tax,business_address:settings.business_address}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok || result.company_id !== verifiedCompanyId || result.currency !== settings.currency || Number(result.tax_rate) !== tax) {
        setError(`Personal details saved, but workspace settings failed: ${result.error || 'Save was not confirmed'}`);
        setBusy(false); return;
      }
      // Only show success after the server has independently read back the
      // committed settings from this particular authenticated workspace.
      setSettings((previous) => ({ ...previous,
        company_name: String(result.company_name ?? previous.company_name),
        currency: String(result.currency),
        tax_rate: String(result.tax_rate),
        business_address: String(result.business_address ?? ''),
        logo_url: String(result.logo_url ?? ''),
      }));
      window.dispatchEvent(new Event('jaad:workspace-preferences-updated'));
      window.dispatchEvent(new CustomEvent('jaad:customer-logo-updated', {
        detail: { companyId: verifiedCompanyId, logoUrl: String(result.logo_url ?? '') },
      }));
    } else {
      setMessage(emailConfirmationPending ? 'Personal details saved. Confirm your new email.' : 'Personal details saved. Workspace settings unchanged.');
      setBusy(false); return;
    }
    setMessage(emailConfirmationPending ? 'Settings saved. Confirm your new email using the verification message.' : 'Workspace settings saved and verified.');
    setBusy(false);
    router.refresh();
  }

  async function changePassword() {
    setBusy(true); setError(''); setMessage('');
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/${portal === 'customer' ? 'customer' : 'admin'}/reset-password`,
    });
    if (resetError) setError(`Password reset email could not be sent: ${resetError.message}`);
    else setMessage(`Password reset instructions sent to ${email}.`);
    setBusy(false);
  }

  async function signOut() {
    setBusy(true);
    await supabase.auth.signOut();
    window.location.assign(portal === 'customer' ? '/customer/login' : '/admin/login');
  }

  const initials = `${settings.first_name[0] ?? name[0] ?? '?'}${settings.last_name[0] ?? ''}`.toUpperCase();

  return (
    <>
      <button type="button" aria-label="Profile and workspace settings" title="Profile and workspace settings"
        aria-busy={!profileReady || !workspaceReady} onClick={() => { if (profileReady && workspaceReady) setOpen(true); }} className="flex h-9 w-9 items-center justify-center rounded-full bg-red-600 text-sm font-bold text-white shadow-sm hover:bg-red-500 focus:outline-none focus:ring-2 focus:ring-red-400">
        <SafeAvatar key={signedLogoUrl || avatarUrl || "initials"} src={signedLogoUrl || avatarUrl} initials={initials} />
      </button>
      {open && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="workspace-settings-title" className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-neutral-700 bg-white p-5 text-neutral-900 shadow-2xl dark:bg-neutral-900 dark:text-neutral-100 sm:p-7">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div><p className="text-xs font-semibold uppercase tracking-[.18em] text-red-600">Account settings</p><h2 id="workspace-settings-title" className="mt-1 text-xl font-bold">Profile &amp; workspace</h2><p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">Manage your details and the company identity used in your workspace.</p></div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close settings" className="rounded-lg px-3 py-2 text-xl hover:bg-neutral-100 dark:hover:bg-neutral-800">×</button>
          </div>
          <div className="mb-5 flex items-center gap-3 rounded-xl border border-neutral-200 p-3 dark:border-neutral-700">
            <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-red-50 text-sm font-bold text-red-700 dark:bg-red-950 dark:text-red-200"><SafeAvatar key={signedLogoUrl || "initials"} src={signedLogoUrl} initials={initials} contain /></div>
            <div className="min-w-0 flex-1"><div className="font-semibold">{settings.company_name || 'Your company / workspace'}</div><div className="truncate text-xs text-neutral-500">{email} · {role}</div></div>
            <label className="cursor-pointer rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-600 dark:hover:bg-neutral-800">Upload logo<input type="file" disabled={busy || !canEditWorkspace} accept={IMAGE_ACCEPT} className="hidden" onChange={uploadLogo} /></label>
            {portal === 'customer' && canEditWorkspace && settings.logo_url && <button type="button" disabled={busy} onClick={requestRemoveCustomerLogo} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-neutral-600 dark:hover:bg-neutral-800">Remove image</button>}
          </div>
          <form onSubmit={save} className="space-y-5">
            <div><h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-neutral-500">Personal details</h3><div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="First name" value={settings.first_name} onChange={(v) => update('first_name', v)} required />
              <Field label="Last name" value={settings.last_name} onChange={(v) => update('last_name', v)} required />
              <Field label="Email address" type="email" value={settings.email} onChange={(v) => update('email', v)} required />
              <Field label="Phone number" value={settings.phone} onChange={(v) => update('phone', v)} />
            </div></div>
            <div><h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-neutral-500">Company / tenant workspace</h3><div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Company name" value={settings.company_name} readOnly onChange={(v) => update('company_name', v)} />
              <Field label="Business address" readOnly={!canEditWorkspace} value={settings.business_address} onChange={(v) => update('business_address', v)} />
              <label className="block text-sm"><span className="mb-1.5 block font-medium">Workspace currency</span><select disabled={busy || !workspaceReady || !canEditWorkspace} value={settings.currency} onChange={(e) => update('currency', e.target.value)} className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 outline-none focus:border-red-500 dark:border-neutral-600 dark:bg-neutral-800"><option value="" disabled>{workspaceReady ? "Select currency" : "Loading workspace currency…"}</option>{CURRENCIES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
              <Field label="Tax rate (%) — default 7.5" type="number" readOnly={!canEditWorkspace} value={settings.tax_rate} onChange={(v) => update('tax_rate', v)} min="0" max="100" step="0.01" />
            </div><p className="mt-2 text-xs text-neutral-500">Currency and tax apply to features that read the workspace settings. Existing invoices are not automatically recalculated.</p></div>
            {error && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
            {message && <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">{message}</p>}
            <div className="flex flex-col-reverse gap-2 border-t border-neutral-200 pt-4 dark:border-neutral-700 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex gap-2"><button type="button" onClick={changePassword} disabled={busy} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-600 dark:hover:bg-neutral-800">Send password reset</button><button type="button" onClick={signOut} disabled={busy} className="rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950/30">Log out</button></div>
              <div className="flex gap-2"><button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-neutral-300 px-4 py-2 text-sm dark:border-neutral-600">Cancel</button><button type="submit" disabled={busy || !profileReady || !workspaceReady} className="rounded-lg bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50">{busy ? 'Saving…' : 'Save changes'}</button></div>
            </div>
          </form>
          {portal === 'customer' && canEditWorkspace && settings.logo_url && (
            <dialog
              ref={removeImageDialog}
              aria-labelledby="remove-company-image-title"
              aria-describedby="remove-company-image-description"
              onCancel={(event) => { event.preventDefault(); cancelRemoveCustomerLogo(); }}
              className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-2xl backdrop:bg-black/50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
            >
              <h3 id="remove-company-image-title" className="text-lg font-bold">Remove image?</h3>
              <p id="remove-company-image-description" className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
                Do you want to remove this image from your workspace and chats?
              </p>
              <div className="mt-6 flex justify-end gap-2">
                <button ref={keepImageButton} type="button" onClick={cancelRemoveCustomerLogo}
                  className="min-w-20 rounded-lg border border-neutral-300 px-4 py-2.5 text-sm font-medium hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-500 dark:border-neutral-600 dark:hover:bg-neutral-800">No</button>
                <button type="button" disabled={busy} onClick={confirmRemoveCustomerLogo}
                  className="min-w-20 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 disabled:opacity-50">Yes</button>
              </div>
            </dialog>
          )}
        </section>
      </div>}
    </>
  );
}

function Field({ label, value, onChange, type = 'text', required, readOnly, min, max, step }: {
  label: string; value: string; onChange: (value: string) => void; type?: string;
  required?: boolean; readOnly?: boolean; min?: string; max?: string; step?: string;
}) {
  return <label className="block text-sm"><span className="mb-1.5 block font-medium">{label}</span><input type={type} value={value} onChange={(e) => onChange(e.target.value)} required={required} readOnly={readOnly} min={min} max={max} step={step} className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/10 dark:border-neutral-600 dark:bg-neutral-800" /></label>;
}



function SafeAvatar({ src, initials, contain = false }: { src: string | null; initials: string; contain?: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return <span className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[inherit]">
    {(!loaded || failed) && <span>{initials || '?'}</span>}
    {src && !failed && <img src={src} alt="" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} className={`absolute inset-0 h-full w-full ${contain ? 'object-contain' : 'object-cover'} ${loaded ? 'opacity-100' : 'opacity-0'}`} />}
  </span>;
}
