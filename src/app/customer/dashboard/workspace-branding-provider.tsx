'use client';

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode
} from 'react';

import { usePathname } from 'next/navigation';

type Branding = {
  company_id: string;
  company_name: string;
  business_address: string;
  business_email: string;
  business_phone: string;
  url: string | null;
};

type BrandingState = {
  branding: Branding | null;
  ready: boolean;
};

const BrandingContext = createContext<BrandingState>({
  branding: null,
  ready: false
});

export function useWorkspaceBranding() {
  return useContext(BrandingContext);
}

export function WorkspaceBrandingProvider({
  companyId,
  children
}: {
  companyId: string;
  children: ReactNode;
}) {
  const pathname = usePathname();

  const [snapshot, setSnapshot] = useState<{
    companyId: string;
    pathname: string;
    branding: Branding | null;
    ready: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    let sequence = 0;
    let controller: AbortController | null = null;

    async function refresh() {
      const request = ++sequence;

      controller?.abort();
      controller = new AbortController();

      setSnapshot(null);

      try {
        const response = await fetch(
          '/api/customer/workspace-logo',
          {
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error('Branding unavailable');
        }

        const data = await response.json();

        if (!active || request !== sequence) return;

        if (
          data.company_id !== companyId ||
          typeof data.company_name !== 'string' ||
          !data.company_name.trim()
        ) {
          throw new Error('Workspace branding mismatch');
        }

        let logo: string | null = null;

        if (typeof data.url === 'string' && data.url) {
          const parsed = new URL(data.url);

          const origin = new URL(
            process.env.NEXT_PUBLIC_SUPABASE_URL || ''
          ).origin;

          const prefix =
            '/storage/v1/object/sign/logos/' +
            companyId + '/';

          if (
            parsed.protocol === 'https:' &&
            parsed.origin === origin &&
            parsed.pathname.startsWith(prefix)
          ) {
            logo = parsed.href;
          }
        }

        setSnapshot({
          companyId,
          pathname,
          ready: true,
          branding: {
            company_id: companyId,
            company_name: data.company_name,
            business_address:
              typeof data.business_address === 'string'
                ? data.business_address : '',
            business_email:
              typeof data.business_email === 'string'
                ? data.business_email : '',
            business_phone:
              typeof data.business_phone === 'string'
                ? data.business_phone : '',
            url: logo
          }
        });

      } catch {
        if (active && request === sequence) {
          setSnapshot(null);
        }
      }
    }

    const events = [
      'jaad:workspace-preferences-updated',
      'jaad:customer-logo-updated',
      'focus',
      'pageshow',
      'storage'
    ];

    events.forEach(event =>
      window.addEventListener(event, refresh)
    );

    const timer = window.setInterval(refresh, 600000);

    void refresh();

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);

      events.forEach(event =>
        window.removeEventListener(event, refresh)
      );
    };
  }, [companyId, pathname]);

  const current =
    snapshot?.companyId === companyId &&
    snapshot?.pathname === pathname
      ? snapshot : null;

  return (
    <BrandingContext.Provider value={{
      branding: current?.branding ?? null,
      ready: current?.ready ?? false
    }}>
      {children}
    </BrandingContext.Provider>
  );
}