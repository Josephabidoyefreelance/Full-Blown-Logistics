import { bindVerifiedCall } from '@/lib/security/twilio-call-binding';
import { NextRequest, NextResponse } from 'next/server';
import twilio from 'twilio';

export const runtime = 'nodejs';

function xml(body: string, status = 200, diagnostic = '') {
  return new NextResponse(body, {
    status,
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(diagnostic ? {'X-JAAD-Voice-Diagnostic': diagnostic} : {}),
    },
  });
}

function publicBaseUrl(_request: NextRequest) {
  try {
    const origin = new URL(
      process.env.TWILIO_WEBHOOK_PUBLIC_ORIGIN ?? ''
    );

    if (
      origin.protocol !== 'https:' ||
      origin.pathname !== '/' ||
      origin.search || origin.hash ||
      origin.username || origin.password
    ) return null;

    return origin.origin;
  } catch {
    return null;
  }
}


/** Twilio voice TwiML must never be generated for unsigned web requests. */
async function verifyTwilioRequest(request: NextRequest, token: string): Promise<{ valid: boolean; to: string; callerId?: string; customer?: boolean; diagnostic?: string }> {
  const signature = request.headers.get('x-twilio-signature') ?? '';
  if (!signature || !publicBaseUrl(request)) {
    console.warn('[JAAD_VOICE] Missing signature or invalid public origin');
    return { valid: false, to: '', diagnostic: 'VOICE-01' };
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { valid: false, to: '', diagnostic: 'VOICE-02' };
  }
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    // Twilio's form-signature verifier expects unique string parameters.
    if (typeof value !== 'string' || ['__proto__', 'constructor', 'prototype', 'hasOwnProperty'].includes(key) || Object.prototype.hasOwnProperty.call(values, key)) {
      return { valid: false, to: '', diagnostic: 'VOICE-02' };
    }
    values[key] = value;
  }
  const origin = publicBaseUrl(request);

  if (!origin) {
    return { valid: false, to: '', diagnostic: 'VOICE-01' };
  }

  const incoming = new URL(request.url);

  if (incoming.pathname !== '/api/twilio/voice') {
    return { valid: false, to: '', diagnostic: 'VOICE-02' };
  }

  const callbackUrl =
    origin + '/api/twilio/voice' + incoming.search;

  const accountSid = process.env.TWILIO_ACCOUNT_SID;

  if (!accountSid || values.AccountSid !== accountSid) {
    console.warn('[JAAD_VOICE] Account SID mismatch');
    return { valid: false, to: '', diagnostic: 'VOICE-02' };
  }

  if (!twilio.validateRequest(
    token, signature, callbackUrl, values
  )) {
    console.warn('[JAAD_VOICE] Signature mismatch', {
      callbackUrl: origin + '/api/twilio/voice',
      hasQuery: Boolean(incoming.search)
    });
    return { valid: false, to: '', diagnostic: 'VOICE-02' };
  }

  console.info('[JAAD_VOICE] Signature and account verified');

  const binding = await bindVerifiedCall(values);

  if (!binding) {
    console.warn('[JAAD_VOICE] Authorized call binding rejected');
  } else {
    console.info('[JAAD_VOICE] Authorized call binding accepted');
  }

  return {
    valid: Boolean(binding),
    to: String(values.To ?? '').trim(),
    callerId: binding?.callerId,
    customer: binding?.customer,
    diagnostic: binding ? undefined : 'VOICE-04',
  };
}

export async function POST(request: NextRequest) {
  const authToken = process.env.TWILIO_AUTH_TOKEN;


  if (!authToken || authToken === "STAGING_DISABLED") {
    return xml('<?xml version="1.0" encoding="UTF-8"?><Response><Say>Calling is not configured.</Say><Hangup/></Response>', 503);
  }

  const verified = await verifyTwilioRequest(request, authToken);
  if (!verified.valid || !verified.callerId) {
    return xml('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>', 403, verified.diagnostic || 'VOICE-03');
  }
  const to = verified.to;

  if (!/^\+?[1-9]\d{7,14}$/.test(to)) {
    return xml('<?xml version="1.0" encoding="UTF-8"?><Response><Say>Enter a valid destination phone number in international format.</Say><Hangup/></Response>', 400);
  }

  const baseUrl = publicBaseUrl(request);
  if (!baseUrl) {
    return xml('<?xml version="1.0" encoding="UTF-8"?><Response><Say>Call status updates require a public application URL. Please use the deployed JAAD application.</Say><Hangup/></Response>', 503);
  }

  const response = new twilio.twiml.VoiceResponse();
  const dial = response.dial({
    callerId: verified.callerId,
    ...(verified.customer ? { timeLimit: 300 } : {}),
    answerOnBridge: true,
    timeout: 30,
    action: `${baseUrl}/api/twilio/status`,
    method: 'POST',
  });

  // Twilio sends DialCallStatus (completed, busy, no-answer, failed, etc.)
  // to the action URL after the destination leg ends.
  dial.number(to);

  return xml(response.toString());
}
