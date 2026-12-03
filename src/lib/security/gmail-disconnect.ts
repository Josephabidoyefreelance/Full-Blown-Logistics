import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { resolveEmailTenant } from '@/lib/security/email-tenant';

export async function disconnectGmail(request: Request, scope: 'internal' | 'customer') {
  try {
    const origin = request.headers.get('origin');
    if (!origin || origin !== new URL(request.url).origin) {
      return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
    }
    const tenant = await resolveEmailTenant(scope);
    if (!tenant) return NextResponse.json({ error: 'Support access denied.' }, { status: 403 });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Storage configuration unavailable.');
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const current = await resolveEmailTenant(scope);
    if (!current || current.companyId !== tenant.companyId || current.userId !== tenant.userId) {
      return NextResponse.json({ error: 'Workspace access changed.' }, { status: 403 });
    }
    const { data: disconnected, error } = await admin.rpc('jaad_google_oauth_disconnect', { p_integration: 'gmail', p_user_id: tenant.userId, p_company_id: tenant.companyId });
    if (error || disconnected !== true) throw new Error('Connection removal failed.');
    const response = NextResponse.json({ ok: true, connected: false, message: 'Gmail disconnected. Imported emails are retained.' });
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.delete('jaad_gmail_oauth_state');
    return response;
  } catch {
    console.error('Gmail disconnection failed.');
    return NextResponse.json({ error: 'Unable to disconnect Gmail.' }, { status: 500 });
  }
}
