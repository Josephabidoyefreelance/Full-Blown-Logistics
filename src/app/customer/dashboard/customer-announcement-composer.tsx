'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { publishCustomerAnnouncement } from './customer-announcement-actions';
export default function CustomerAnnouncementComposer() {
  const [mode, setMode] = useState<'now' | 'schedule' | null>(null);
  const [message, setMessage] = useState('');
  const [autoExpire,setAutoExpire]=useState(true);
  const [hours,setHours]=useState('5');
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  function open(next: 'now' | 'schedule') { setMessage(''); setAutoExpire(true); setHours('5'); setMode(next); }
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    let publishAt: string | null = null;
    if (mode === 'schedule') {
      const date = new Date(String(data.get('publishAt') ?? ''));
      if (!Number.isFinite(date.getTime())) { setMessage('Choose a valid schedule date.'); return; }
      publishAt = date.toISOString();
    }
    setMessage('');
    startTransition(async () => {
      try {
        const result = await publishCustomerAnnouncement({ title: String(data.get('title') ?? ''), body: String(data.get('body') ?? ''), publishAt, priority: data.get('priority') === 'urgent' ? 'urgent' : 'normal', expiresInHours: autoExpire ? Number(hours) : null });
        if (result.error) { setMessage(result.error); return; }
        setMode(null); setMessage(result.message ?? 'Announcement saved.'); router.refresh();
      } catch { setMessage('Could not save the announcement. Please retry.'); }
    });
  }
  const field = 'mt-1 w-full rounded-lg border border-neutral-300 bg-white p-2 text-sm dark:border-neutral-700 dark:bg-neutral-900';
  return <div className="flex flex-col items-end gap-2">
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => open('now')} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white">+ Post Now</button>
      <button type="button" onClick={() => open('schedule')} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold dark:border-neutral-700">Schedule</button>
    </div>
    {!mode && message && <p role="status" className="text-xs">{message}</p>}
    {mode && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="customer-announcement-title" className="my-auto max-h-[calc(100vh-2rem)] w-full max-w-xl overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-6 shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
        <h3 id="customer-announcement-title" className="mb-4 font-semibold">{mode === 'schedule' ? 'Schedule announcement' : 'Post announcement'}</h3>
        <p className="mb-4 text-sm text-neutral-500">Only employees of your own company can see this announcement. Choose when to publish and whether it should expire.</p>
        <form onSubmit={submit} className="space-y-4">
          <label className="block text-sm">Priority<select name="priority" className={field} defaultValue="normal"><option value="normal">Normal</option><option value="urgent">Priority</option></select></label>
          <label className="block text-sm">Title<input name="title" required minLength={3} maxLength={120} className={field}/></label>
          <label className="block text-sm">Message<textarea name="body" required minLength={3} maxLength={5000} rows={4} className={field}/></label>
          {mode === 'schedule' && <label className="block text-sm">Publish date and time (local)<input name="publishAt" required type="datetime-local" className={field}/></label>}
          <section className="rounded-xl border border-neutral-200 p-4 dark:border-neutral-700">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="accent-red-600" checked={autoExpire} onChange={e=>setAutoExpire(e.target.checked)} /> Automatically expire announcement</label>
            {autoExpire&&<label className="mt-3 block text-sm">Hours after publication<input type="number" min={1} max={8760} step={1} required value={hours} onChange={e=>setHours(e.target.value)} className={field}/></label>}
            <p className="mt-2 text-xs text-neutral-500">Expired notices remain in your management history until you delete them.</p>
          </section>
          {message && <p role="alert" className="text-sm text-red-600">{message}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={pending} onClick={() => { setMode(null); setMessage(''); }} className="rounded-lg border px-3 py-2 text-sm">Cancel</button>
            <button type="submit" disabled={pending} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{pending ? 'Saving…' : mode === 'schedule' ? 'Schedule' : 'Post Now'}</button>
          </div>
        </form>
      </section>
    </div>}
  </div>;
}
