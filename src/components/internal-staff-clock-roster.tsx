'use client';
import { useEffect, useState } from 'react';
import { listInternalStaffClock, type StaffClockRow } from '@/lib/security/internal-staff-clock-actions';

export default function InternalStaffClockRoster({ initial }: { initial: StaffClockRow[] }) {
  const [rows, setRows] = useState<StaffClockRow[] | null>(initial);
  useEffect(() => {
    let stopped = false, running = false;
    async function refresh() {
      if (stopped || running || document.hidden) return;
      running = true;
      try { const result = await listInternalStaffClock(); if (!stopped) setRows(result); }
      catch { if (!stopped) setRows(null); }
      finally { running = false; }
    }
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener('visibilitychange',refresh);
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener('visibilitychange',refresh); };
  }, []);
  return <section className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-sm font-semibold">Staff clock status</h2>
      {rows && <span className="text-xs text-neutral-500">{rows.filter(r => r.status === 'Clocked in' || r.status === 'Paused').length} on shift · {rows.length} staff</span>}
    </div>
    {rows === null ? <p role="alert" className="mt-3 text-sm text-neutral-500">Staff roster is unavailable or your access has changed.</p> :
    <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="text-xs text-neutral-500"><tr><th className="py-2">Name</th><th>Status</th><th>Clock-in (WAT)</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id} className="border-t border-neutral-100 dark:border-neutral-800">
        <td className="py-2">{r.name}</td><td className={r.status === 'Clocked in' ? 'text-green-600' : r.status === 'Paused' ? 'text-amber-600' : 'text-neutral-500'}>{r.status}</td>
        <td>{r.clockIn ? new Date(r.clockIn).toLocaleString('en-GB',{timeZone:'Africa/Lagos',dateStyle:'short',timeStyle:'short'}) : '—'}</td>
      </tr>)}</tbody></table>{rows.length === 0 && <p className="py-2 text-sm text-neutral-500">No enrolled staff.</p>}</div>}
  </section>;
}
