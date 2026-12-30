'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useWorkspaceBranding } from './workspace-branding-provider';

type Branding = {
  company_id: string;
  company_name: string;
  business_address: string;
  business_email: string;
  business_phone: string;
  url: string | null;
};

export default function CustomerDocumentBranding({
  details = false,
  hideEmail = false,
}: {
  details?: boolean;
  hideEmail?: boolean;
}) {
  const pathname = usePathname();
  const shared = useWorkspaceBranding();
  const managed = pathname.startsWith('/customer/dashboard/workspace');

  const [localBranding, setBranding] = useState<Branding | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (managed) return;
    let active = true;
    let sequence = 0;
    let controller: AbortController | null = null;

    async function refresh() {
      const request = ++sequence;

      controller?.abort();
      controller = new AbortController();

      setBranding(null);
      setFailed(false);

      try {
        const response = await fetch(
          '/api/customer/workspace-logo',
          {
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal,
          }
        );

        if (!response.ok) throw new Error('Branding unavailable');

        const data = await response.json();

        if (!active || request !== sequence) return;

        if (
          typeof data.company_id !== 'string' ||
          typeof data.company_name !== 'string'
        ) {
          throw new Error('Invalid branding response');
        }

        const origin = (
          process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
        ).replace(/\/$/, '');

        const prefix =
          `${origin}/storage/v1/object/sign/logos/${data.company_id}/`;

        const logo =
          origin.startsWith('https://') &&
          typeof data.url === 'string' &&
          data.url.startsWith(prefix)
            ? data.url
            : null;

        setBranding({
          company_id: data.company_id,
          company_name: data.company_name,
          business_address:
            typeof data.business_address === 'string'
              ? data.business_address
              : '',
          business_email:
              typeof data.business_email === 'string'
                ? data.business_email : '',
            business_phone:
              typeof data.business_phone === 'string'
                ? data.business_phone : '',
            url: logo,
        });
      } catch {
        if (active && request === sequence) {
          setBranding(null);
          setFailed(true);
        }
      }
    }

    void refresh();

    const events = [
      'jaad:workspace-preferences-updated',
      'jaad:customer-logo-updated',
      'focus',
      'pageshow',
    ];

    events.forEach(event =>
      window.addEventListener(event, refresh)
    );

    const timer = window.setInterval(refresh, 600000);

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);

      events.forEach(event =>
        window.removeEventListener(event, refresh)
      );
    };
  }, [pathname, managed]);

  const branding = managed ? shared.branding : localBranding;

  const initials = branding?.company_name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => word.charAt(0).toUpperCase())
    .join('') || '';

  useEffect(() => { setFailed(false); }, [branding?.url]);

  if (details) {
    return (
      <div className="min-w-0">
        <div className="break-words text-lg font-bold">
          {branding?.company_name ?? ''}
        </div>

        {!hideEmail && branding?.business_email && (
          <div className="break-all text-sm">
            {branding.business_email}
          </div>
        )}

        {branding?.business_phone && (
          <div className="break-words text-sm">
            {branding.business_phone}
          </div>
        )}

        {branding?.business_address && (
          <div className="whitespace-pre-line break-words text-sm">
            {branding.business_address}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-[80px] w-[160px] shrink-0 items-center justify-center overflow-hidden">
      {branding?.url && !failed ? (
        <img
          src={branding.url}
          alt={`${branding.company_name} logo`}
          className="h-full w-full object-contain"
          key={branding.url} onError={() => setFailed(true)}
        />
      ) : (
        <span className="text-2xl font-bold">
          {initials}
        </span>
      )}
    </div>
  );
}