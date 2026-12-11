'use client';

import { useEffect, useMemo, useState } from 'react';

type Props = {
  companyId: string | null;
  companyName: string;
  logoUrl: string | null;
  allowedPrefix: string | null;
};

/** Display branding only for the verified customer workspace. No auth decisions here. */
export default function CustomerSidebarLogo({ companyId, companyName, logoUrl, allowedPrefix }: Props) {
  const [liveLogoUrl, setLiveLogoUrl] = useState(logoUrl);
  const [imageFailed, setImageFailed] = useState(false);
  // The canonical logo is saved in the workspace settings, but the actual
  // image uses a short-lived authenticated URL so PRIVATE buckets still work.
  useEffect(() => {
    if (!companyId) {
      setLiveLogoUrl(null);
      return;
    }

    let cancelled = false;
    let sequence = 0;
    let controller: AbortController | null = null;

    async function refresh() {
      const request = ++sequence;

      controller?.abort();
      controller = new AbortController();

      try {
        const res = await fetch(
          '/api/customer/workspace-logo',
          {
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal
          }
        );

        if (!res.ok) throw new Error('Logo unavailable');

        const data = await res.json();

        if (cancelled || request !== sequence) return;

        if (data.company_id !== companyId) {
          setLiveLogoUrl(null);
          setImageFailed(false);
          return;
        }

        setLiveLogoUrl(
          typeof data.url === 'string' ? data.url : null
        );
        setImageFailed(false);

      } catch {
        if (!cancelled && request === sequence) {
          setLiveLogoUrl(null);
        }
      }
    }

    void refresh();

    const changed = () => { void refresh(); };

    const events = [
      'jaad:workspace-preferences-updated',
      'jaad:customer-logo-updated',
      'focus',
      'pageshow'
    ];

    events.forEach(event =>
      window.addEventListener(event, changed)
    );

    const timer = window.setInterval(changed, 600000);

    return () => {
      cancelled = true;
      controller?.abort();
      window.clearInterval(timer);

      events.forEach(event =>
        window.removeEventListener(event, changed)
      );
    };
  }, [companyId]);

  useEffect(() => {
    setLiveLogoUrl(logoUrl);
    setImageFailed(false);
  }, [logoUrl, companyId]);


  const initials = useMemo(() => {
    const words = companyName.trim().split(/[\s_-]+/).filter(Boolean);
    const firstTwo = words.slice(0, 2).map(word => word.charAt(0)).join('');
    return (firstTwo || companyName.slice(0, 2) || 'CO').toUpperCase();
  }, [companyName]);

  let trustedOrigin: string | null = null;

  try {
    if (allowedPrefix) {
      const parsed = new URL(allowedPrefix);

      if (parsed.protocol === 'https:') {
        trustedOrigin = parsed.origin;
      }
    }
  } catch {
    trustedOrigin = null;
  }
  const safeSrc = liveLogoUrl && trustedOrigin && liveLogoUrl.startsWith(`${trustedOrigin}/storage/v1/object/sign/logos/${companyId}/`)
    ? liveLogoUrl : null;
  if (safeSrc && !imageFailed) {
    return <img
      src={safeSrc}
      alt={`${companyName} company logo`}
      className="h-12 w-12 shrink-0 rounded-md border border-neutral-200 bg-white object-contain p-0.5"
      onError={() => setImageFailed(true)}
    />;
  }

  return <span
    role="img"
    aria-label={`${companyName} logo not uploaded`}
    className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-red-100 bg-red-50 text-[10px] font-bold text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
  >{initials}</span>;
}
