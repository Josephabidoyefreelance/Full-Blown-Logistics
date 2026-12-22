import { NextRequest, NextResponse } from 'next/server';
import twilio from 'twilio';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';

function statusLabel(raw: string) {
  switch (raw.toLowerCase()) {
    case 'answered':
    case 'in-progress':
    case 'completed':
      return 'Answered';
    case 'busy':
    case 'rejected':
      return 'Declined / Busy';
    case 'no-answer':
      return 'Unanswered';
    case 'canceled':
    case 'cancelled':
      return 'Canceled';
    case 'failed':
      return 'Failed';
    case 'ringing':
      return 'Ringing';
    case 'initiated':
      return 'Initiated via Twilio';
    default:
      return 'Call attempt logged';
  }
}

export async function POST(request: NextRequest) {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Twilio status callback: Supabase server configuration is missing.');
    return NextResponse.json({ error: 'Call status storage is not configured.' }, { status: 503 });
  }

  if (!request.headers.get('x-twilio-signature')?.trim()) {
    return NextResponse.json(
      { error: 'Invalid Twilio signature.' },
      { status: 403 }
    );
  }

  if (!authToken || authToken === 'STAGING_DISABLED') {
    return NextResponse.json(
      { error: 'Twilio callback verification is not configured.' },
      { status: 503 }
    );
  }

  let formData: FormData;

  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: 'Invalid callback body.' },
      { status: 400 }
    );
  }
  const params: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value !== 'string' || ['__proto__', 'constructor', 'prototype', 'hasOwnProperty'].includes(key) || Object.prototype.hasOwnProperty.call(params, key)) {
      return NextResponse.json({ error: 'Invalid callback parameters.' }, { status: 400 });
    }
    params[key] = value;
  }

  // Validate the callback when the auth token is configured.
  if (!authToken) {
    return NextResponse.json(
      { error: 'Twilio callback verification is not configured.' },
      { status: 503 }
    );
  }
  {
    const signature = request.headers.get('x-twilio-signature') ?? '';
    let callbackUrl = request.url;
    const configuredUrl = process.env.TWILIO_WEBHOOK_PUBLIC_ORIGIN?.trim();

    if (configuredUrl) {
      try {
        const configured = new URL(configuredUrl);
        const incoming = new URL(request.url);

        if (configured.protocol !== 'https:' && configured.hostname !== 'localhost') {
          return NextResponse.json({ error: 'Invalid callback configuration.' }, { status: 503 });
        }

        const basePath = configured.pathname.replace(/\/$/, '');
        callbackUrl = `${configured.origin}${basePath}${incoming.pathname}${incoming.search}`;
      } catch {
        return NextResponse.json({ error: 'Invalid callback configuration.' }, { status: 503 });
      }
    }
    if (!configuredUrl || params.AccountSid !== process.env.TWILIO_ACCOUNT_SID || !signature || !twilio.validateRequest(authToken, signature, callbackUrl, params)) {
      return NextResponse.json({ error: 'Invalid Twilio signature.' }, { status: 403 });
    }
  }

  const rawStatus = String(params.DialCallStatus ?? params.CallStatus ?? 'unknown');
  const callSid = String(params.CallSid ?? params.DialCallSid ?? '').trim();
  const destination = String(params.To ?? params.Called ?? '').trim();
  const label = statusLabel(rawStatus);

  if (label === 'Call attempt logged') {
    return NextResponse.json(
      { error: 'Unsupported Twilio call status.' },
      { status: 400 }
    );
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    // Never guess a tenant's call using phone numbers or recent history.
    if (!/^CA[a-f0-9]{32}$/i.test(callSid)) {
      return NextResponse.json({ error: 'Missing Twilio Call SID.' }, { status: 400 });
    }

    const { data: target, error: readError } = await supabase
      .from('support_calls')
      .select('id, company_id, status')
      .eq('twilio_call_sid', callSid)
      .maybeSingle();

    if (readError) {
      console.error('Twilio call lookup failed:', readError.message);
      return NextResponse.json({ error: 'Call lookup failed.' }, { status: 500 });
    }

    if (!target || !target.company_id) {
      console.warn('No tenant-owned support call matches this Twilio Call SID.');
      return new NextResponse('<Response/>', { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
    }

    const finalStatuses = ['Answered', 'Declined / Busy', 'Unanswered', 'Failed', 'Canceled'];

    if (finalStatuses.includes(target.status)) {
      return new NextResponse('<Response/>', { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
    }
    const { error: updateError } = await supabase
      .from('support_calls')
      .update({ status: label })
      .eq('id', target.id)
      .eq('company_id', target.company_id)
      .eq('twilio_call_sid', callSid)
      .not('status', 'in', '(Answered,Declined / Busy,Unanswered,Failed,Canceled)');

    if (updateError) {
      console.error('Twilio call status update failed:', updateError.message);
      return NextResponse.json({ error: 'Call status update failed.' }, { status: 500 });
    }
    return new NextResponse('<Response/>', { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
  } catch (error) {
    console.error('Twilio status callback failed:', error);
    return NextResponse.json({ error: 'Call status callback failed.' }, { status: 500 });
  }
}
