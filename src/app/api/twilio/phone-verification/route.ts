import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import twilio from 'twilio';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const token = process.env.TWILIO_AUTH_TOKEN;
    const account = process.env.TWILIO_ACCOUNT_SID;
    const signature = request.headers.get('x-twilio-signature');

    if (!token || !account || !signature) {
      return new NextResponse(null, { status: 403 });
    }

    const origin = new URL(
      process.env.TWILIO_WEBHOOK_PUBLIC_ORIGIN ?? ''
    );

    if (origin.protocol !== 'https:' ||
        origin.pathname !== '/' ||
        origin.search || origin.hash ||
        origin.username || origin.password) {
      return new NextResponse(null, { status: 503 });
    }

    const incoming = new URL(request.url);
    const id = incoming.searchParams.get('request') ?? '';

    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) {
      return new NextResponse(null, { status: 400 });
    }

    const values: Record<string, string> = {};
    const form = await request.formData();

    for (const [key, value] of form.entries()) {
      if (typeof value !== 'string' ||
          ['__proto__', 'constructor', 'prototype', 'hasOwnProperty'].includes(key) ||
          Object.prototype.hasOwnProperty.call(values, key)) {
        return new NextResponse(null, { status: 400 });
      }

      values[key] = value;
    }

    const url = origin.origin +
      '/api/twilio/phone-verification' +
      incoming.search;

    if (values.AccountSid !== account ||
        !twilio.validateRequest(token, signature, url, values)) {
      return new NextResponse(null, { status: 403 });
    }

    const db = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );

    const { data: pending, error } = await db
      .from('jaad_phone_verifications')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    if (!pending) return new NextResponse(null, { status: 404 });

    if (!pending.provider_call_sid) {
      return new NextResponse(null, { status: 503 });
    }

    if (pending.provider_call_sid !== values.CallSid) {
      return new NextResponse(null, { status: 403 });
    }

    if (pending.status !== 'pending') {
      return new NextResponse(null, { status: 204 });
    }

    if (new Date(pending.expires_at).getTime() <= Date.now()) {
      return new NextResponse(null, { status: 410 });
    }

    if (values.VerificationStatus !== 'success') {
      if (values.VerificationStatus === 'failed') {
        await db.from('jaad_phone_verifications')
          .update({
            status: 'failed',
            completed_at: new Date().toISOString(),
          })
          .eq('id', id)
          .eq('status', 'pending');
      }

      return new NextResponse(null, { status: 204 });
    }

    const callerId = values.OutgoingCallerIdSid ?? '';

    if (!/^PN[a-f0-9]{32}$/i.test(callerId)) {
      return new NextResponse(null, { status: 403 });
    }

    const provider = twilio(account, token);
    const verified = await provider.outgoingCallerIds(callerId).fetch();

    if (verified.accountSid !== account ||
        verified.phoneNumber !== pending.phone_number ||
        verified.phoneNumber === process.env.TWILIO_CALLER_ID) {
      return new NextResponse(null, { status: 403 });
    }

    const { data: completed, error: completeError } = await db.rpc(
      'jaad_complete_phone_verification', {
        p_request_id: id,
        p_call_sid: values.CallSid,
        p_caller_id_sid: callerId,
      }
    );

    if (completeError) throw completeError;

    return new NextResponse(null, {
      status: completed === true ? 204 : 409,
    });

  } catch {
    console.error('[JAAD_PHONE_VERIFY] Callback processing failed');
    return new NextResponse(null, { status: 500 });
  }
}
