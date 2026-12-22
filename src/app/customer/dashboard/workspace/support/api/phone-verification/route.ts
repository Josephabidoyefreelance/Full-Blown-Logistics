import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { resolveEmailTenant } from '@/lib/security/email-tenant';
import { mayIssueCallingToken } from '@/lib/security/calling-access';
import twilio from 'twilio';

export const runtime = 'nodejs';

function reply(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function context() {
  if (!(await mayIssueCallingToken('customer'))) return null;

  const access = await resolveEmailTenant('customer', 'calling');
  if (!access) return null;

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { data: company, error: companyError } = await db
    .from('companies')
    .select('owner_user_id')
    .eq('id', access.companyId)
    .eq('company_kind', 'customer')
    .single();

  if (companyError || !company) return null;

  const { data: registration, error } = await db
    .from('customers')
    .select('phone')
    .eq('company_id', access.companyId)
    .eq('user_id', company.owner_user_id)
    .eq('status', 'Active')
    .single();

  if (error || !registration) return null;

  const phone = String(registration.phone ?? '')
    .replace(/[\s()-]/g, '');

  return {
    db, access, phone,
    owner: company.owner_user_id === access.userId,
  };
}

export async function GET() {
  try {
    const ctx = await context();
    if (!ctx) return reply({ error: 'Calling access denied.' }, 403);

    const { db, access, phone, owner } = ctx;

    const { data, error } = await db
      .from('support_phone_numbers')
      .select('id')
      .eq('company_id', access.companyId)
      .eq('phone_number', phone)
      .eq('provider', 'twilio')
      .eq('is_active', true)
      .not('verified_at', 'is', null)
      .maybeSingle();

    if (error) throw error;

    return reply({
      verified: !!data,
      owner,
      maskedPhone: phone ? '******' + phone.slice(-4) : '',
    });
  } catch {
    return reply({ error: 'Phone status unavailable.' }, 500);
  }
}

export async function POST(request: Request) {
  let requestId: string | null = null;

  try {
    const origin = new URL(
      process.env.TWILIO_WEBHOOK_PUBLIC_ORIGIN ?? ''
    );

    if (origin.protocol !== 'https:' ||
        origin.pathname !== '/' ||
        origin.search || origin.hash ||
        origin.username || origin.password) {
      return reply({ error: 'Verification unavailable.' }, 503);
    }

    if (request.headers.get('origin') !==
        new URL(request.url).origin) {
      return reply({ error: 'Invalid request origin.' }, 403);
    }

    const ctx = await context();

    if (!ctx || !ctx.owner) {
      return reply({
        error: 'Only the company owner can verify the phone.'
      }, 403);
    }

    const { db, access, phone } = ctx;

    if (!/^\+[1-9]\d{7,14}$/.test(phone) ||
        phone === process.env.TWILIO_CALLER_ID) {
      return reply({
        error: 'A valid customer phone is required.'
      }, 400);
    }

    const { data: active, error: activeError } = await db
      .from('support_phone_numbers')
      .select('id')
      .eq('company_id', access.companyId)
      .eq('phone_number', phone)
      .eq('provider', 'twilio')
      .eq('is_active', true)
      .not('verified_at', 'is', null)
      .maybeSingle();

    if (activeError) throw activeError;
    if (active) return reply({ verified: true });

    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;

    if (!accountSid || !authToken) {
      return reply({ error: 'Verification unavailable.' }, 503);
    }

    const provider = twilio(accountSid, authToken);

    const owned = await provider.incomingPhoneNumbers.list({
      phoneNumber: phone, limit: 2,
    });

    if (owned.some(item => item.phoneNumber === phone)) {
      return reply({
        error: 'This number requires administrator review.'
      }, 409);
    }

    const { data: id, error: beginError } = await db.rpc(
      'jaad_begin_phone_verification', {
        p_company_id: access.companyId,
        p_user_id: access.userId,
      }
    );

    if (beginError || typeof id !== 'string') {
      return reply({
        error: 'Verification unavailable. A request may already be pending, or the request limit has been reached.'
      }, 409);
    }

    requestId = id;

    const { data: reserved, error: reservedError } =
      await db.from('jaad_phone_verifications')
        .select('phone_number')
        .eq('id', id)
        .eq('company_id', access.companyId)
        .eq('requested_by', access.userId)
        .eq('status', 'pending')
        .single();

    if (reservedError || reserved?.phone_number !== phone) {
      await db.from('jaad_phone_verifications')
        .update({
          status: 'failed',
          completed_at: new Date().toISOString()
        })
        .eq('id', id)
        .eq('company_id', access.companyId)
        .eq('status', 'pending');

      return reply({
        error: 'Registered phone changed. Refresh and retry.'
      }, 409);
    }

    try {
      console.info('[JAAD_PHONE_VERIFICATION_DIAGNOSTIC]', {
        stage: 'provider-request-started'
      });

      const result = await provider.validationRequests.create({
        phoneNumber: phone,
        friendlyName: 'JAAD-' + id,
        callDelay: 15,
        statusCallback:
          origin.origin +
          '/api/twilio/phone-verification?request=' +
          encodeURIComponent(id),
        statusCallbackMethod: 'POST',
      });

      if (result.accountSid !== accountSid ||
          result.phoneNumber !== phone ||
          !/^CA[a-f0-9]{32}$/i.test(result.callSid) ||
          !/^\d{6}$/.test(result.validationCode)) {
        console.error('[JAAD_PHONE_VERIFICATION_DIAGNOSTIC]', {
          stage: 'provider-response-validation',
          accountMatches: result.accountSid === accountSid,
          phoneMatches: result.phoneNumber === phone,
          validCallSid: /^CA[a-f0-9]{32}$/i.test(result.callSid),
          validCode: /^\d{6}$/.test(result.validationCode)
        });
        throw new Error('Invalid provider response');
      }

      const { data: bound, error: bindError } = await db
        .from('jaad_phone_verifications')
        .update({ provider_call_sid: result.callSid })
        .eq('id', id)
        .eq('company_id', access.companyId)
        .eq('phone_number', phone)
        .eq('status', 'pending')
        .is('provider_call_sid', null)
        .select('id')
        .single();

      if (bindError || !bound) {
        console.error('[JAAD_PHONE_VERIFICATION_DIAGNOSTIC]', {
          stage: 'database-binding',
          databaseCode: bindError?.code ?? null,
          rowBound: Boolean(bound)
        });
        throw new Error('Verification binding failed');
      }

      return reply({
        verified: false,
        code: result.validationCode,
        message: 'Answer the verification call and enter this code.',
      });

    } catch (failure) {
      const detail = failure as {
        code?: unknown;
        status?: unknown;
        name?: unknown;
      } | null;

      console.error('[JAAD_PHONE_VERIFICATION_DIAGNOSTIC]', {
        stage: 'verification-failed',
        providerCode: typeof detail?.code === 'number'
          ? detail.code : null,
        providerStatus: typeof detail?.status === 'number'
          ? detail.status : null,
        errorType: detail?.name === 'RestException'
          ? 'RestException' : 'OtherError'
      });

      await db.from('jaad_phone_verifications')
        .update({
          status: 'failed',
          completed_at: new Date().toISOString(),
        })
        .eq('id', requestId)
        .eq('status', 'pending');

      return reply({
        error: 'The verification call could not be started.'
      }, 502);
    }
  } catch {
    return reply({ error: 'Verification unavailable.' }, 500);
  }
}
