import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';

const XML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
const e164 = /^\+[1-9]\d{1,14}$/;

function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  }) : null;
}

function signatureValid(url: string, params: URLSearchParams, signature: string, token: string): boolean {
  const keys = [...new Set(params.keys())].sort();
  // Twilio form signatures are calculated from the exact public URL and sorted form keys.
  const base = url + keys.map((key) => key + params.getAll(key).join('')).join('');
  const expected = createHmac('sha1', token).update(base, 'utf8').digest('base64');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function verifiedRequest(request: NextRequest): Promise<
  | { ok: true; params: URLSearchParams; db: SupabaseClient }
  | { ok: false; response: NextResponse }
> {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const db = serviceClient();
  if (!token || token === "STAGING_DISABLED" || !db) return { ok: false, response: new NextResponse('Webhook not configured.', { status: 503 }) };
  let params: URLSearchParams;
  try {
    const body = await request.text();
    if (body.length > 100000) return { ok: false, response: new NextResponse('Payload too large.', { status: 413 }) };
    params = new URLSearchParams(body);
  } catch {
    return { ok: false, response: new NextResponse('Invalid form body.', { status: 400 }) };
  }
  const signature = request.headers.get('x-twilio-signature') || '';
  if ([...params.keys()].length !== new Set(params.keys()).size) {
    return { ok: false, response: new NextResponse('Duplicate form parameters.', { status: 400 }) };
  }
  // IMPORTANT: Set TWILIO_WEBHOOK_PUBLIC_ORIGIN to the exact externally visible
  // origin when behind a reverse proxy. Do not trust client-supplied forwarded headers.
  const configuredOrigin = process.env.TWILIO_WEBHOOK_PUBLIC_ORIGIN;
  let signedUrl = request.url;
  if (configuredOrigin) {
    try {
      const origin = new URL(configuredOrigin);
      if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash) throw Error('origin');
      const incoming = new URL(request.url);
      signedUrl = origin.origin + incoming.pathname + incoming.search;
    } catch {
      return { ok: false, response: new NextResponse('Webhook URL misconfigured.', { status: 503 }) };
    }
  }
  if (params.get('AccountSid') !== process.env.TWILIO_ACCOUNT_SID || !signatureValid(signedUrl, params, signature, token)) {
    return { ok: false, response: new NextResponse('Invalid Twilio signature.', { status: 403 }) };
  }
  return { ok: true, params, db };
}

export async function handleInboundSms(request: NextRequest): Promise<NextResponse> {
  const verified = await verifiedRequest(request);
  if (!verified.ok) return verified.response;
  const { params, db } = verified;
  const from_number = (params.get('From') || '').trim();
  const to_number = (params.get('To') || '').trim();
  const provider_sid = (params.get('MessageSid') || params.get('SmsMessageSid') || '').trim();
  const message = params.get('Body') || '';
  if (!e164.test(from_number) || !e164.test(to_number) || !/^SM[a-fA-F0-9]{32}$/.test(provider_sid)) {
    return new NextResponse('Invalid SMS fields.', { status: 400 });
  }
  try {
    const { data: ownership, error: ownershipError } = await db.from('support_phone_numbers')
      .select('company_id').eq('phone_number', to_number).eq('provider', 'twilio')
      .not('verified_at', 'is', null).eq('is_active', true).limit(2);
    if (ownershipError) return new NextResponse('Number ownership lookup failed.', { status: 503 });
    if (!ownership || ownership.length !== 1 || !ownership[0].company_id) {
      return new NextResponse('Unregistered destination.', { status: 403 });
    }
    const companyId = ownership[0].company_id;
    const { data: existing, error: existingError } = await db.from('support_sms')
      .select('id,company_id,from_number,to_number,direction').eq('provider_sid', provider_sid).limit(2);
    if (existingError) return new NextResponse('Message lookup failed.', { status: 503 });
    if (existing && existing.length > 1) return new NextResponse('Conflicting message SID.', { status: 409 });
    if (existing && existing.length === 1) {
      const row = existing[0];
      if (row.company_id !== companyId || row.from_number !== from_number ||
          row.to_number !== to_number || row.direction !== 'inbound') {
        return new NextResponse('Conflicting message SID.', { status: 409 });
      }
      return new NextResponse(XML, { status: 200, headers: { 'content-type': 'text/xml; charset=utf-8' } });
    }
    const { error: insertError } = await db.from('support_sms').insert({
      company_id: companyId, from_number, to_number, message,
      status: 'Received', direction: 'inbound', provider_sid,
    });
    if (insertError) {
      // A concurrent retry can race the existence check. Fail closed; Twilio can retry.
      return new NextResponse('Could not store inbound SMS.', { status: 503 });
    }
    return new NextResponse(XML, { status: 200, headers: { 'content-type': 'text/xml; charset=utf-8' } });
  } catch {
    return new NextResponse('SMS handler failed.', { status: 503 });
  }
}

export async function handleSmsStatus(request: NextRequest): Promise<NextResponse> {
  const verified = await verifiedRequest(request);
  if (!verified.ok) return verified.response;
  const { params, db } = verified;
  const sid = (params.get('MessageSid') || params.get('SmsSid') || '').trim();
  const status = (params.get('MessageStatus') || params.get('SmsStatus') || '').trim().toLowerCase();
  const errorCode = (params.get('ErrorCode') || '').trim();
  if (!/^SM[a-fA-F0-9]{32}$/.test(sid) || !/^(accepted|queued|sending|sent|delivered|undelivered|failed|received|receiving|scheduled|read|canceled)$/.test(status)) {
    return new NextResponse('Invalid status fields.', { status: 400 });
  }
  try {
    const { data: rows, error: lookupError } = await db.from('support_sms')
      .select('id,company_id,direction,to_number').eq('provider_sid', sid).limit(2);
    if (lookupError) return new NextResponse('Message lookup failed.', { status: 503 });
    if (!rows || rows.length !== 1 || !rows[0].company_id) {
      return new NextResponse('Message not found.', { status: 404 });
    }
    const row = rows[0];
    // Inbound records must still belong to the verified receiving number.
    if (row.direction === 'inbound') {
      const { data: owned, error: ownedError } = await db.from('support_phone_numbers')
        .select('company_id').eq('phone_number', row.to_number).eq('provider', 'twilio')
        .not('verified_at', 'is', null).eq('is_active', true).limit(2);
      if (ownedError || !owned || owned.length !== 1 || owned[0].company_id !== row.company_id) {
        return new NextResponse('Message ownership unavailable.', { status: 403 });
      }
    }
    const { data: updated, error: updateError } = await db.from('support_sms')
      .update({ status, error_code: errorCode || null,
        status_message: errorCode ? `Twilio error code ${errorCode}` : null })
      .eq('id', row.id).eq('company_id', row.company_id).eq('provider_sid', sid).select('id');
    if (updateError || !updated || updated.length !== 1) {
      return new NextResponse('Could not update SMS status.', { status: 503 });
    }
    return new NextResponse('OK', { status: 200 });
  } catch {
    return new NextResponse('SMS status handler failed.', { status: 503 });
  }
}
