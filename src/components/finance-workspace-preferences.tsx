'use client';

import { useEffect, useState } from 'react';

type Preferences = {
  currency: string;
  tax_rate: number;
};

export default function FinanceWorkspacePreferences({
  showTax = false
}: {
  showTax?: boolean;
}) {
  const [settings, setSettings] =
    useState<Preferences | null>(null);

  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let request = 0;

    async function refresh() {
      const current = ++request;
      setSettings(null);
      setFailed(false);

      try {
        const response = await fetch(
          '/api/internal/workspace-settings',
          {
            credentials: 'same-origin',
            cache: 'no-store'
          }
        );

        if (!response.ok) {
          throw new Error('Settings unavailable');
        }

        const data = await response.json();
        const currency = String(data.currency ?? '');
        const tax = Number(data.tax_rate);

        if (
          typeof data.company_id !== 'string' ||
          !/^[A-Z]{3}$/.test(currency) ||
          data.tax_rate == null ||
          !Number.isFinite(tax) ||
          tax < 0 || tax > 100
        ) {
          throw new Error('Invalid settings');
        }

        if (active && current === request) {
          setSettings({ currency, tax_rate: tax });
        }
      } catch {
        if (active && current === request) {
          setFailed(true);
        }
      }
    }

    void refresh();

    window.addEventListener('focus', refresh);
    window.addEventListener(
      'jaad:workspace-preferences-updated',
      refresh
    );

    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener(
        'jaad:workspace-preferences-updated',
        refresh
      );
    };
  }, []);

  return (
    <div className="rounded-lg border border-neutral-300 p-3 text-xs dark:border-neutral-700">
      {settings ? (
        <>
          <p>Workspace currency: <strong>{settings.currency}</strong></p>
          {showTax && (
            <p>Configured tax rate: <strong>{settings.tax_rate}%</strong></p>
          )}
        </>
      ) : (
        <p>
          {failed
            ? 'Unable to load workspace financial settings.'
            : 'Loading workspace financial settings...'}
        </p>
      )}
    </div>
  );
}