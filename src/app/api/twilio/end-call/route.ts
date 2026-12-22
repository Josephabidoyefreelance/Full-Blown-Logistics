import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { mayIssueCallingToken } from '@/lib/security/calling-access';
import { resolveEmailTenant } from '@/lib/security/email-tenant';
import twilio from 'twilio';

export async function POST(request: Request) {
  const reply = (error: string, status: number) =>
    NextResponse.json({ error }, {
      status,
      headers: { 'Cache-Control': 'no-store' }
    });

  try {
    const db = await createClient();
    const { data: { user }, error } = await db.auth.getUser();

    if (error || !user || user.is_anonymous) {
      return reply('Unauthorized', 401);
    }

    const { data: claimsData, error: claimsError } =
      await db.auth.getClaims();

    const claims = claimsData?.claims;
    const sessionId = claims?.session_id;

    if (
      claimsError ||
      claims?.sub !== user.id ||
      claims?.is_anonymous === true ||
      typeof sessionId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(sessionId)
    ) {
      return reply('Verified session required', 403);
    }

    const body = await request.json();
    const context = body.context;
    const callId = body.callId;

    if (context !== 'internal' && context !== 'customer') {
      return reply('Invalid workspace context', 400);
    }

    if (
      typeof callId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(callId)
    ) {
      return reply('Invalid call identifier', 400);
    }

    if (
      context === 'customer' &&
      process.env.CUSTOMER_ERP_TENANT_MODE !== 'enabled'
    ) {
      return reply('Workspace locked', 403);
    }

    const allowed = await mayIssueCallingToken(
      context === 'customer' ? 'customer' : 'admin'
    );

    if (!allowed) return reply('Permission denied', 403);

    const access = await resolveEmailTenant(context, 'calling');

    if (!access || access.userId !== user.id) {
      return reply('Workspace access denied', 403);
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;

    if (!url || !key || !accountSid || !authToken) {
      return reply('Calling service unavailable', 503);
    }

    const service = createServiceClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    });

    const { data: verified, error: verificationError } =
      await service.rpc('jaad_call_session_authorized', {
        p_user_id: user.id,
        p_session_id: sessionId,
        p_company_id: access.companyId,
        p_portal: context
      });

    if (verificationError || verified !== true) {
      return reply('Session authorization denied', 403);
    }

    const { data: ownedCall, error: ownershipError } =
      await service
        .from('support_calls')
        .select('id, twilio_call_sid')
        .eq('id', callId)
        .eq('company_id', access.companyId)
        .eq('initiated_by', user.id)
        .eq('initiating_session_id', sessionId)
        .eq('initiating_portal', context)
        .maybeSingle();

    if (ownershipError || !ownedCall) {
      return reply('Call access denied', 403);
    }

    let callSid = ownedCall.twilio_call_sid;

    // Cancel an unused intent before it can authorize another call.
    if (!callSid) {
      const { data: canceled, error: cancelError } =
        await service.from('support_calls')
          .update({
            intent_expires_at: new Date().toISOString(),
            status: 'Canceled'
          })
          .eq('id', callId)
          .eq('company_id', access.companyId)
          .eq('initiated_by', user.id)
          .eq('initiating_session_id', sessionId)
          .eq('initiating_portal', context)
          .is('twilio_call_sid', null)
          .select('id')
          .maybeSingle();

      if (cancelError) {
        console.warn('[JAAD_END_CALL] Intent cancellation failed');
        return reply('Unable to cancel call intent', 500);
      }

      if (canceled) {
        return NextResponse.json({ success: true }, {
          headers: { 'Cache-Control': 'no-store' }
        });
      }

      // Binding may have completed concurrently.
      const { data: latest, error: latestError } =
        await service.from('support_calls')
          .select('twilio_call_sid')
          .eq('id', callId)
          .eq('company_id', access.companyId)
          .eq('initiated_by', user.id)
          .eq('initiating_session_id', sessionId)
          .eq('initiating_portal', context)
          .maybeSingle();

      if (latestError || !latest) {
        return reply('Call lookup failed', 500);
      }

      callSid = latest.twilio_call_sid;
    }

    if (typeof callSid !== 'string' ||
        !/^CA[a-f0-9]{32}$/i.test(callSid)) {
      return reply('Call termination pending', 409);
    }

    const client = twilio(accountSid, authToken);
    const call = await client.calls(callSid).fetch();

    if (call.accountSid !== accountSid) {
      return reply('Call access denied', 403);
    }

    if (['completed', 'canceled', 'failed', 'busy', 'no-answer'].includes(call.status)) {
      return NextResponse.json({ success: true });
    }

    try {
      if (call.status === 'queued' || call.status === 'ringing') {
        await client.calls(callSid).update({ status: 'canceled' });
      } else {
        await client.calls(callSid).update({ status: 'completed' });
      }
    } catch (terminationError) {
      // The SDK may already have disconnected the same call.
      const latest = await client.calls(callSid).fetch();

      if (
        latest.accountSid !== accountSid ||
        !['completed', 'canceled', 'failed', 'busy', 'no-answer']
          .includes(latest.status)
      ) {
        throw terminationError;
      }
    }

    console.info('[JAAD_END_CALL] Provider termination accepted');

    return NextResponse.json({ success: true }, {
      headers: { 'Cache-Control': 'no-store' }
    });

  } catch (error) {
    const failure = error as { code?: number; status?: number };
    console.warn('[JAAD_END_CALL] Termination failed', {
      code: failure?.code ?? null,
      status: failure?.status ?? null
    });
    return reply('Unable to terminate call', 500);
  }
}