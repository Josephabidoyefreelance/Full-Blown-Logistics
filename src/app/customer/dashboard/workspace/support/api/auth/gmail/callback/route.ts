import { createHash } from 'node:crypto';
import { verifyGmailOAuthState } from '@/lib/gmail-oauth-state';
import { createClient } from '@/lib/supabase/server';
import { resolveEmailTenant } from '@/lib/security/email-tenant';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';

import { encryptGmailTokenV2 } from '@/lib/gmail-token-v2';

export const runtime = 'nodejs';

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase server environment is not configured.');
  return createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const state = requestUrl.searchParams.get('state');
  const googleError = requestUrl.searchParams.get('error');
  const cookieStore = await cookies();
  const expectedState = cookieStore.get('jaad_gmail_oauth_state')?.value;
  cookieStore.delete('jaad_gmail_oauth_state');

  if (googleError) return NextResponse.redirect(new URL(`/customer/dashboard/workspace/support?view=email&gmail_error=${'authorization_failed'}`, request.url));
  const boundState = verifyGmailOAuthState(expectedState || '');
  if (!code || !state || !boundState || state !== boundState.state) {
    return NextResponse.redirect(new URL('/customer/dashboard/workspace/support?view=email&gmail_error=invalid_state', request.url));
  }

  const tenant = await resolveEmailTenant('customer');
  if (!tenant) return NextResponse.json({ error: 'Support access denied.' }, { status: 403 });

  if (boundState.userId !== tenant.userId || boundState.companyId !== tenant.companyId || boundState.portal !== 'customer') {
    return NextResponse.json({ error: 'OAuth workspace mismatch.' }, { status: 403 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email || user.id !== tenant.userId || !user.email_confirmed_at) {
    return NextResponse.json({ error: 'Verified registration email required.' }, { status: 403 });
  }
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_CUSTOMER_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    return NextResponse.redirect(new URL('/customer/dashboard/workspace/support?view=email&gmail_error=missing_google_config', request.url));
  }

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
      cache: 'no-store',
    });
    const tokens = await tokenResponse.json() as { access_token?: string; refresh_token?: string; error?: string; error_description?: string };
    if (!tokenResponse.ok || !tokens.access_token) throw new Error('Google token exchange failed.');

    const profileResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { authorization: `Bearer ${tokens.access_token}` }, cache: 'no-store',
    });
    const profile = await profileResponse.json() as { email?: string; verified_email?: boolean };
    if (!profileResponse.ok || !profile.email) throw new Error('Could not identify the connected Gmail account.');

    if (
      profile.verified_email !== true ||
      profile.email.trim().toLowerCase() !== user.email.trim().toLowerCase()
    ) {
      return NextResponse.redirect(new URL(
        '/customer/dashboard/workspace/support?view=email&gmail_error=registered_email_mismatch',
        request.url
      ));
    }
    const admin = adminClient();

    const { data: company, error: companyError } = await admin
      .from('companies')
      .select('owner_user_id')
      .eq('id', tenant.companyId)
      .maybeSingle();

    if (companyError || company?.owner_user_id !== tenant.userId) {
      return NextResponse.json(
        { error: 'Registered company mailbox owner required.' },
        { status: 403 }
      );
    }

    const { data: registration, error: registrationError } = await admin
      .from('customers')
      .select('email')
      .eq('company_id', tenant.companyId)
      .eq('user_id', tenant.userId)
      .maybeSingle();

    if (
      registrationError ||
      registration?.email?.trim().toLowerCase() !==
        profile.email.trim().toLowerCase()
    ) {
      return NextResponse.json(
        { error: 'Registered company mailbox mismatch.' },
        { status: 403 }
      );
    }

    const refreshToken = tokens.refresh_token;
    if (!refreshToken) {
      throw new Error('A new Gmail refresh token is required.');
    }

    const encrypted = encryptGmailTokenV2(refreshToken, {
      companyId: tenant.companyId,
      userId: tenant.userId,
      gmailAddress: profile.email.toLowerCase(),
    });

    const currentTenant = await resolveEmailTenant('customer');
    if (!currentTenant || currentTenant.userId !== tenant.userId || currentTenant.companyId !== tenant.companyId) return NextResponse.json({ error: 'Workspace access changed.' }, { status: 403 });
    const { data: completed, error: saveError } = await admin.rpc('jaad_google_oauth_complete', {
      p_integration: 'gmail', p_user_id: tenant.userId, p_company_id: tenant.companyId,
      p_portal: 'customer', p_state_hash: createHash('sha256').update(state).digest('hex'),
      p_refresh_token: encrypted, p_gmail_address: profile.email.trim().toLowerCase(),
    });
    if (saveError || completed !== true) throw new Error('Gmail authorization expired or invalidated.');
    return NextResponse.redirect(new URL('/customer/dashboard/workspace/support?view=email&gmail_connected=1', request.url));
  } catch (error) {
    console.error('Gmail OAuth callback failed.');
    return NextResponse.redirect(new URL('/customer/dashboard/workspace/support?view=email&gmail_error=connection_failed', request.url));
  }
}
