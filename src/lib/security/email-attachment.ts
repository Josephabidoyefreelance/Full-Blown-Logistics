import 'server-only';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveEmailTenant } from '@/lib/security/email-tenant';

export async function handleEmailAttachment(
  request: Request,
  scope: 'internal' | 'customer'
) {
  const denied = () => NextResponse.json(
    { error: 'Attachment not found.' },
    { status: 404, headers: { 'Cache-Control': 'private, no-store' } }
  );

  const tenant = await resolveEmailTenant(scope);
  if (!tenant) return denied();

  const path = new URL(request.url).searchParams.get('path') || '';
  const parts = path.split('/');

  if (
    parts.length !== 5 ||
    parts[0] !== tenant.companyId ||
    parts[1] !== tenant.userId ||
    parts.some(part =>
      !part ||
      part === '.' ||
      part === '..' ||
      /[\\%\x00-\x1f\x7f]/.test(part)
    )
  ) {
    return denied();
  }

  const requestPath = new URL(request.url).pathname;

  const allowedPaths = scope === 'customer'
    ? ['/customer/dashboard/workspace/support/api/support/email-attachment']
    : [
        '/support/api/support/email-attachment',
        '/erp/support/api/support/email-attachment'
      ];

  if (!allowedPaths.includes(requestPath)) return denied();

  const metadataUrl =
    `${requestPath}?path=${encodeURIComponent(path)}`;

  const sessionClient = await createClient();

  const { data: parentEmail, error: lookupError } =
    await sessionClient
      .from('support_emails')
      .select('id')
      .eq('company_id', tenant.companyId)
      .contains('attachments', JSON.stringify([{ url: metadataUrl }]))
      .limit(1)
      .maybeSingle();

  if (lookupError || !parentEmail) return denied();

  const confirmed = await resolveEmailTenant(scope);

  if (
    !confirmed ||
    confirmed.companyId !== tenant.companyId ||
    confirmed.userId !== tenant.userId
  ) return denied();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return NextResponse.json(
      { error: 'Storage unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const admin = createSupabaseClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data, error } = await admin.storage
    .from('email-attachments')
    .createSignedUrl(path, 60, { download: true });

  if (error || !data?.signedUrl) return denied();

  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer'
    }
  });
}