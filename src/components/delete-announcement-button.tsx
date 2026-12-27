'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

type Result = { error?: string | null; message?: string | null; warning?: string | null };
export default function DeleteAnnouncementButton({ announcementId, deleteAction }: {
  announcementId: string;
  deleteAction: (id: string) => Promise<Result>;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();
  function remove() {
    setMessage('');
    startTransition(async () => {
      try {
        const result = await deleteAction(announcementId);
        if (result.error) { setMessage(result.error); return; }
        setConfirm(false);
        setMessage(result.warning ?? result.message ?? 'Announcement deleted.');
        router.refresh();
      } catch { setMessage('Could not delete the announcement. Please retry.'); }
    });
  }
  return <div className="mt-3 flex flex-wrap items-center gap-2">
    {!confirm ? <button type="button" onClick={() => { setConfirm(true); setMessage(''); }} className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-700 dark:text-red-300">Delete</button> :
      <><span className="text-xs">Delete this announcement?</span><button type="button" disabled={pending} onClick={remove} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Yes, delete</button><button type="button" disabled={pending} onClick={() => setConfirm(false)} className="rounded-lg border px-3 py-1.5 text-xs">No</button></>}
    {message && <p role="status" className="text-xs">{message}</p>}
  </div>;
}
