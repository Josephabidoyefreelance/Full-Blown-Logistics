import { resolveEmailTenant } from '@/lib/security/email-tenant';
import { buildCallIdentity } from '@/lib/security/call-identity';

import { NextResponse } from 'next/server';
import twilio from 'twilio';
import { createClient } from '@/lib/supabase/server';
import { mayIssueCallingToken } from '@/lib/security/calling-access';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user || user.is_anonymous) {
      return NextResponse.json({ error: 'Sign in before placing calls.' }, { status: 401 });
    }

    if (!(await mayIssueCallingToken('customer'))) {
      return NextResponse.json({ error: 'Calling requires an authorized support workspace.' }, { status: 403 });
    }

    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const apiKeySid = process.env.TWILIO_API_KEY_SID;
    const apiKeySecret = process.env.TWILIO_API_KEY_SECRET;
    const twimlAppSid = process.env.TWILIO_TWIML_APP_SID;

    if (!accountSid || !apiKeySid || !apiKeySecret || !twimlAppSid || [accountSid, apiKeySid, apiKeySecret, twimlAppSid].includes("STAGING_DISABLED")) {
      return NextResponse.json({ error: 'Twilio is not fully configured on the server.' }, { status: 503 });
    }

    const access = await resolveEmailTenant('customer');

    if (!access || access.userId !== user.id) {
      return NextResponse.json(
        { error: 'Calling workspace access denied' },
        { status: 403 }
      );
    }

    const identity = buildCallIdentity(access.companyId, user.id);
    const AccessToken = twilio.jwt.AccessToken;
    const VoiceGrant = AccessToken.VoiceGrant;
    const token = new AccessToken(accountSid, apiKeySid, apiKeySecret, {
      identity,
      ttl: 600,
    });

    token.addGrant(new VoiceGrant({
      outgoingApplicationSid: twimlAppSid,
      incomingAllow: false,
    }));

    return NextResponse.json({ token: token.toJwt(), identity }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Twilio token issuance failed.');
    return NextResponse.json({ error: 'Could not create a calling session.' }, { status: 500 });
  }
}
