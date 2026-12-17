'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { setCustomerAccountBan } from './subscription-admin-actions';
export default function CustomerAccountControl({ userId, accountLabel }: { userId: string; accountLabel: string }) {
 const router = useRouter();
 const dialog = useRef<HTMLDialogElement>(null);
 const busy = useRef(false);
 const [banned, setBanned] = useState(true);
 const [reason, setReason] = useState('');
 const [confirmed, setConfirmed] = useState(false);
 const [pending, setPending] = useState(false);
 const [done, setDone] = useState(false);
 const [message, setMessage] = useState('');
 function open(value: boolean) { setBanned(value); setReason(''); setConfirmed(false); setDone(false); setMessage(''); dialog.current?.showModal(); }
 async function submit(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault(); if (busy.current || !confirmed || done) return;
  busy.current = true; setPending(true); setMessage('');
  try { const result = await setCustomerAccountBan({ userId, banned, reason }); setMessage(result.message); setDone(result.ok); if (result.ok) router.refresh(); }
  catch { setMessage('Unable to confirm change. Refresh before retrying.'); }
  finally { busy.current = false; setPending(false); }
 }
 return <>
 <div className="mt-2 flex gap-1"><button type="button" className="flex-1 rounded border border-red-300 p-2 text-xs text-red-600" onClick={() => open(true)}>Ban owner</button><button type="button" className="flex-1 rounded border p-2 text-xs" onClick={() => open(false)}>Unban owner</button></div>
 <dialog ref={dialog} onCancel={e => { if (busy.current) e.preventDefault(); }} className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-white p-4 text-neutral-900 shadow-xl backdrop:bg-black/60 dark:bg-neutral-900 dark:text-white">
 <form onSubmit={submit} className="space-y-3 text-left">
 <h2 className="font-semibold">{banned ? 'Ban' : 'Unban'} customer account</h2><p className="break-all text-sm">{accountLabel}</p>
 <p className="text-sm">This applies to the individual owner across customer workspaces, not the company subscription. Unbanning does not restore expired subscriptions or revoked sessions.</p>
 <label className="block text-sm">Administrative reason<textarea className="mt-1 w-full rounded border bg-transparent p-2" required minLength={3} maxLength={1000} value={reason} disabled={pending || done} onChange={e => setReason(e.target.value)} /></label>
 <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} required disabled={pending || done} onChange={e => setConfirmed(e.target.checked)} />Confirm account change</label>
 {message && <p role="status" className="text-sm">{message}</p>}
 <div className="flex justify-end gap-2"><button type="button" disabled={pending} className="rounded border p-2" onClick={() => dialog.current?.close()}>{done ? 'Done' : 'Cancel'}</button>{!done && <button type="submit" disabled={pending || !confirmed || reason.trim().length < 3} className="rounded bg-neutral-800 p-2 text-white disabled:opacity-50">{pending ? 'Processing...' : banned ? 'Confirm ban' : 'Confirm unban'}</button>}</div>
 </form></dialog></>;
}
