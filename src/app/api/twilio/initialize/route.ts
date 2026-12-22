import { mayIssueCallingToken } from '@/lib/security/calling-access';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { resolveEmailTenant } from '@/lib/security/email-tenant';
import { buildCallIdentity, createCallIntent } from '@/lib/security/call-identity';

export async function POST(request: Request) {
  try {
    const db = await createClient();
    const { data: { user }, error } = await db.auth.getUser();

    if (error || !user || user.is_anonymous) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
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
      return NextResponse.json(
        { error: 'Verified session required' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const context = body.context;

    if (context !== 'internal' && context !== 'customer') {
      return NextResponse.json(
        { error: 'Invalid workspace context' },
        { status: 400 }
      );
    }

    if (
      context === 'customer' &&
      process.env.CUSTOMER_ERP_TENANT_MODE !== 'enabled'
    ) {
      return NextResponse.json(
        { error: 'Customer workspace temporarily locked' },
        { status: 403 }
      );
    }

    const allowed = await mayIssueCallingToken(
      context === 'customer' ? 'customer' : 'admin'
    );

    if (!allowed) {
      return NextResponse.json(
        { error: 'Calling permission denied' },
        { status: 403 }
      );
    }

    const access = await resolveEmailTenant(context, 'calling');

    if (!access || access.userId !== user.id) {
      return NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      );
    }

    const number = String(body.number ?? '').trim();

    if (!/^\+[1-9]\d{7,14}$/.test(number)) {
      return NextResponse.json(
        { error: 'Invalid international phone number' },
        { status: 400 }
      );
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      return NextResponse.json(
        { error: 'Calling service unavailable' },
        { status: 503 }
      );
    }

    const service = createServiceClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    });

    const { data: sessionAllowed, error: sessionError } =
      await service.rpc('jaad_call_session_authorized', {
        p_user_id: user.id,
        p_session_id: sessionId,
        p_company_id: access.companyId,
        p_portal: context
      });

    if (sessionError || sessionAllowed !== true) {
      return NextResponse.json(
        { error: 'Session authorization denied' },
        { status: 403 }
      );
    }

    if (context === 'customer') {
      const callerId = process.env.TWILIO_CALLER_ID ?? '';

      if (!/^\+1\d{10}$/.test(callerId)) {
        return NextResponse.json(
          { error: 'Customer calling temporarily unavailable' },
          { status: 503 }
        );
      }

      const { data: controls, error: controlsError } =
        await service
          .from('jaad_customer_calling_controls')
          .select('suspended')
          .eq('company_id', access.companyId)
          .maybeSingle();

      if (controlsError || controls?.suspended) {
        return NextResponse.json(
          { error: 'Customer calling unavailable or suspended' },
          { status: 403 }
        );
      }
    }

    const intent = createCallIntent();
    const identity = buildCallIdentity(
      access.companyId,
      user.id
    );

    const { data, error: insertError } = await service
      .from('support_calls')
      .insert({
        company_id: access.companyId,
        initiated_by: user.id,
        initiating_session_id: sessionId,
        initiating_portal: context,
        number,
        status: 'Call attempt logged',
        call_intent_id: intent.id,
        intent_expires_at: intent.expiresAt
      })
      .select('id')
      .single();

    if (insertError || !data) {
      return NextResponse.json(
        { error: 'Unable to initialize call' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      callId: data.id,
      intentId: intent.id,
      identity,
      expiresAt: intent.expiresAt
    }, {
      headers: { 'Cache-Control': 'no-store' }
    });

  } catch {
    return NextResponse.json(
      { error: 'Call initialization failed' },
      { status: 500 }
    );
  }
}