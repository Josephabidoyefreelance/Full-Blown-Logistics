'use client';

import type { SupabaseClient } from '@supabase/supabase-js';

type Portal = 'admin' | 'customer';

async function submit(
  portal: Portal,
  payload: Record<string, string>
) {
  const result = await fetch(
    `/api/${portal}/verified-login`,
    {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    }
  );

  const data = await result.json();

  if (!result.ok || data.success !== true) {
    throw new Error(
      typeof data.error === 'string'
        ? data.error
        : 'Authentication failed'
    );
  }

  return data;
}

export async function beginVerifiedLogin(
  portal: Portal,
  email: string,
  password: string,
  captchaToken: string
): Promise<boolean> {
  const result = await submit(portal, {
    action: 'begin',
    email: email.trim().toLowerCase(),
    password,
    captchaToken,
  });

  if (result.requiresOtp !== true) {
    throw new Error('Verification challenge unavailable');
  }
  return result.requiresPasswordChange === true;
}

export async function finishVerifiedLogin(
  supabase: SupabaseClient,
  portal: Portal,
  email: string,
  token: string,
  captchaToken: string,
  confirmed: boolean,
  newPassword?: string
): Promise<void> {
  const result = await submit(portal, {
    action: 'complete',
    email: email.trim().toLowerCase(),
    token: token.trim(),
    captchaToken,
    confirmed: confirmed ? 'true' : 'false',
    ...(newPassword ? {newPassword} : {}),
  });

  const session = result.session;

  if (
    typeof session?.access_token !== 'string' ||
    typeof session?.refresh_token !== 'string'
  ) {
    throw new Error('Verified session unavailable');
  }

  const { error } = await supabase.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });

  if (error) {
    throw new Error('Unable to establish verified session');
  }
}