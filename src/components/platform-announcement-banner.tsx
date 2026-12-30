'use client';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import type { AnnouncementPortal, PlatformAnnouncement } from '@/lib/platform-announcement-types';

export default function PlatformAnnouncementBanner({ portal, initial }: { portal: AnnouncementPortal; initial: PlatformAnnouncement[] }) {
  const [notices, setNotices] = useState(initial);

  useEffect(() => { setNotices(initial); }, [initial]);
  useEffect(() => {
    let stopped = false;
    let controller: AbortController | null = null;
    let lastRequest = 0;
    let timer: number;
    async function refresh() {
      if (stopped || document.visibilityState !== 'visible' || controller || Date.now() - lastRequest < 5000) return;
      lastRequest = Date.now();
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), 12000);
      try {
        const response = await fetch(`/api/platform-announcements?portal=${portal}`, {
          cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: controller.signal,
        });
        if (!response.ok) { if (!stopped && (response.status === 401 || response.status === 403)) setNotices([]); return; }
        const result = await response.json();
        if (!stopped && Array.isArray(result.notices)) setNotices(result.notices.filter((row: PlatformAnnouncement) =>
          row.audience === 'external' || (portal === 'internal' && row.audience === 'internal')));
      } catch { if (!stopped) setNotices([]); }
      finally { window.clearTimeout(timeout); controller = null; }
    }
    function tick() {
      void refresh();
      if (!stopped) timer = window.setTimeout(tick, 60000 + Math.random() * 15000);
    }
    function resume() { if (document.visibilityState === 'visible') void refresh(); }
    timer = window.setTimeout(tick, 60000 + Math.random() * 15000);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      controller?.abort();
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [portal]);

  // Hide expired notices even when the network is temporarily unavailable.
  useEffect(() => {
    const now = Date.now();
    const expiry = Math.min(...notices.flatMap(n => n.expires_at && Date.parse(n.expires_at) > now ? [Date.parse(n.expires_at)] : []));
    if (!Number.isFinite(expiry)) return;
    const timer = window.setTimeout(() => setNotices(old =>
      old.filter(n => !n.expires_at || Date.parse(n.expires_at) > Date.now())),
    Math.min(2147483647, Math.max(100, expiry - now + 100)));
    return () => window.clearTimeout(timer);
  }, [notices]);

  const visible = notices.filter(n => (portal === 'internal' || n.audience === 'external') &&
    (!n.expires_at || Date.parse(n.expires_at) > Date.now()));
  if (!visible.length) return null;

  return <section aria-label="JAAD platform announcements" aria-live="polite" className="mb-4 space-y-2 print:hidden">
    {visible.map(notice => <article key={notice.id} className="flex items-start gap-3 rounded-xl border border-slate-700 bg-[#18212e] px-4 py-3 text-white shadow-sm sm:px-5">
      <div className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-black p-1">
        <Image src="/logo.png" alt="JAAD Logistics" width={36} height={36} className="h-auto max-h-9 w-auto max-w-9 object-contain"/>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-wide text-red-300">{notice.audience === 'external' ? 'JAAD Platform Announcement' : 'JAAD Internal Announcement'} · {notice.priority === 'urgent' ? 'Priority' : 'Normal'}</p>
        <h2 className="mt-0.5 break-words text-sm font-semibold text-white">{notice.title}</h2>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-100">{notice.body}</p>
      </div>
    </article>)}
  </section>;
}
