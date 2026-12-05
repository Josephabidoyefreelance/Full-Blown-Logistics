import 'server-only';
import { resolveInboundTenant } from '@/lib/security/inbound-tenant';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';



const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export async function handleResendInbound(request: NextRequest) {
  if (!resend || !supabaseUrl || !serviceRoleKey || !process.env.RESEND_WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'Inbound email integration is not configured.' }, { status: 503 });
  }

  const rawBody = await request.text();
  let event: { type?: string; data?: { email_id?: string; from?: string; to?: string[]; subject?: string; created_at?: string } };
  try {
    const headers = {
      id: request.headers.get('svix-id') || '',
      timestamp: request.headers.get('svix-timestamp') || '',
      signature: request.headers.get('svix-signature') || '',
    };
    event = await resend.webhooks.verify({
      payload: rawBody,
      headers,
      webhookSecret: process.env.RESEND_WEBHOOK_SECRET,
    }) as typeof event;
  } catch {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 400 });
  }

  if (event.type !== 'email.received' || !event.data?.email_id) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const emailId = event.data.email_id;
  const { data: message, error: messageError } = await resend.emails.receiving.get(emailId);
  if (messageError || !message) {
    return NextResponse.json({ error: 'Could not retrieve inbound message.' }, { status: 502 });
  }

  const { data: attachmentResponse } = await resend.emails.receiving.attachments.list({ emailId });
  const attachmentRows = Array.isArray(attachmentResponse) ? attachmentResponse : (attachmentResponse as { data?: unknown[] } | null)?.data ?? [];
  const attachments = attachmentRows.map((item) => {
    const file = item as { id?: string; filename?: string | null; content_type?: string; size?: number; download_url?: string; expires_at?: string };
    return { id: file.id, filename: file.filename || 'attachment', content_type: file.content_type, size: file.size, download_url: file.download_url, expires_at: file.expires_at };
  });

  let companyId:string|null;
  try { companyId=await resolveInboundTenant(db,message.to || event.data.to); }
  catch { return NextResponse.json({error:'Tenant routing lookup unavailable'},{status:503}); }
  if (!companyId) return NextResponse.json({error:'No unique registered tenant recipient'},{status:422});

  const { data: existing, error: existingError } = await db
    .from('support_emails')
    .select('id, company_id')
    .eq('provider_email_id', emailId)
    .maybeSingle();

  if (existingError) {
    return NextResponse.json({ error: 'Email lookup unavailable.' }, { status: 503 });
  }

  if (existing) {
    if (existing.company_id !== companyId) {
      return NextResponse.json({ error: 'Email ownership conflict.' }, { status: 409 });
    }
    return NextResponse.json({ received: true, duplicate: true });
  }

  const row = {
    company_id: companyId,
    direction: 'inbound',
    provider_email_id: emailId,
    from_address: message.from || event.data.from || 'Unknown sender',
    to_address: Array.isArray(message.to) ? message.to[0] : (event.data.to?.[0] || ''),
    subject: message.subject || event.data.subject || '(no subject)',
    body: (message.text || message.html) ? `<pre>${escapeHtml(message.text || message.html || '')}</pre>` : '',
    status: 'Received',
    read: false,
    created_at: message.created_at || event.data.created_at || new Date().toISOString(),
    attachments,
  };
  const { error: insertError } = await db.from('support_emails').insert(row);
  if (insertError?.code === '23505') {
    const { data: duplicate, error: duplicateError } = await db
      .from('support_emails')
      .select('id, company_id')
      .eq('provider_email_id', emailId)
      .maybeSingle();

    if (duplicateError || !duplicate) {
      return NextResponse.json(
        { error: 'Duplicate verification unavailable.' },
        { status: 503 }
      );
    }

    if (duplicate.company_id !== companyId) {
      return NextResponse.json(
        { error: 'Email ownership conflict.' },
        { status: 409 }
      );
    }

    return NextResponse.json({ received: true, duplicate: true });
  }

  if (insertError) return NextResponse.json({ error: 'Inbound email could not be saved.' }, { status: 500 });
  return NextResponse.json({ received: true });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] || char);
}
