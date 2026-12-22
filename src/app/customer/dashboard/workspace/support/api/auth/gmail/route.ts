import { signGmailOAuthState } from '@/lib/gmail-oauth-state';
import { createClient } from '@/lib/supabase/server';
import { resolveEmailTenant } from '@/lib/security/email-tenant';
import { randomBytes, createHash } from 'node:crypto';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';


export const runtime = 'nodejs';

export async function GET(request: Request) {
  const tenant = await resolveEmailTenant('customer');
  if (!tenant) return NextResponse.json({ error: 'Support access denied.' }, { status: 403 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email || user.id !== tenant.userId || !user.email_confirmed_at) {
    return NextResponse.json({ error: 'Verified registration email required.' }, { status: 403 });
  }
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const redirectUri = process.env.GOOGLE_CUSTOMER_REDIRECT_URI;
  if (!clientId || !redirectUri) {
    return NextResponse.json({ error: 'Google connection is temporarily unavailable.' }, { status: 500 });
  }

  const state = randomBytes(32).toString('hex');
  const dbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const dbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!dbUrl || !dbKey) return NextResponse.json({ error: 'Google connection is temporarily unavailable.' }, { status: 500 });
  const current = await resolveEmailTenant('customer');
  if (!current || current.userId !== tenant.userId || current.companyId !== tenant.companyId) return NextResponse.json({ error: 'Workspace access changed.' }, { status: 403 });
  const admin = createAdminClient(dbUrl, dbKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await admin.rpc('jaad_google_oauth_begin', {
    p_integration: 'gmail', p_user_id: tenant.userId, p_company_id: tenant.companyId,
    p_portal: 'customer', p_state_hash: createHash('sha256').update(state).digest('hex'),
  });
  if (error || typeof data !== 'string' || !data) return NextResponse.json({ error: 'Google connection is temporarily unavailable.' }, { status: 500 });
  const cookieStore = await cookies();
  cookieStore.set('jaad_gmail_oauth_state', signGmailOAuthState({ state, userId: tenant.userId, companyId: tenant.companyId, portal: 'customer', issuedAt: Date.now() }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 10 * 60,
  });

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'false');
  url.searchParams.set('scope', 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send');
  url.searchParams.set('login_hint', user.email);
  url.searchParams.set('state', state);
  return NextResponse.redirect(url);
}
