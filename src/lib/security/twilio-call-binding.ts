import twilio from 'twilio';
import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { buildCallIdentity } from '@/lib/security/call-identity';

export async function bindVerifiedCall(
  params: Record<string, string>
): Promise<{ callId: string; callerId: string; customer: boolean } | null> {
  const intentId = params.CallIntent ?? '';
  const sid = params.CallSid ?? '';
  const number = params.To ?? '';
  const caller = params.From ?? '';

  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(intentId) ||
    !/^CA[a-f0-9]{32}$/i.test(sid) ||
    !/^\+[1-9]\d{7,14}$/.test(number)
  ) {
    console.warn('[JAAD_CALL_BIND] Rejected check 1'); return null;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error('Call binding unavailable.');
  }

  const db = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });

  const { data: intent, error } = await db
    .from('support_calls')
    .select('id, company_id, initiated_by, initiating_session_id, initiating_portal, number, intent_expires_at, twilio_call_sid')
    .eq('call_intent_id', intentId)
    .maybeSingle();

  if (error) {
    throw new Error('Call intent lookup failed.');
  }

  if (
    !intent ||
    !intent.company_id ||
    !intent.initiated_by ||
    !intent.initiating_session_id ||
    (
      intent.initiating_portal !== 'internal' &&
      intent.initiating_portal !== 'customer'
    ) ||
    (
      intent.initiating_portal === 'customer' &&
      process.env.CUSTOMER_ERP_TENANT_MODE !== 'enabled'
    ) ||
    intent.number !== number ||
    !intent.intent_expires_at ||
    Date.parse(intent.intent_expires_at) <= Date.now() ||
    intent.twilio_call_sid !== null
  ) {
    console.warn('[JAAD_CALL_BIND] Rejected check 2'); return null;
  }

  const { data: sessionAllowed, error: sessionError } =
    await db.rpc('jaad_call_session_authorized', {
      p_user_id: intent.initiated_by,
      p_session_id: intent.initiating_session_id,
      p_company_id: intent.company_id,
      p_portal: intent.initiating_portal
    });

  if (sessionError || sessionAllowed !== true) {
    console.warn('[JAAD_CALL_BIND] Rejected check 3'); return null;
  }

  const identity = buildCallIdentity(
    intent.company_id,
    intent.initiated_by
  );

  if (caller !== `client:${identity}`) {
    console.warn('[JAAD_CALL_BIND] Rejected check 4'); return null;
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;

  if (!accountSid || !authToken) {
    throw new Error('Provider verification unavailable.');
  }

  const provider = twilio(accountSid, authToken);
  const providerCall = await provider.calls(sid).fetch();

  if (
    providerCall.sid !== sid ||
    providerCall.accountSid !== accountSid ||
    providerCall.from !== `client:${identity}` ||
    providerCall.parentCallSid
  ) {
    console.warn('[JAAD_CALL_BIND] Rejected check 5'); return null;
  }

  let callerId: string;

  if (intent.initiating_portal === 'internal') {
    callerId = process.env.TWILIO_CALLER_ID ?? '';

    if (!/^\+[1-9]\d{7,14}$/.test(callerId)) {
      console.warn('[JAAD_CALL_BIND] Rejected check 6'); return null;
    }
  } else {
    const platformNumber = process.env.TWILIO_CALLER_ID ?? '';

    if (!/^\+1\d{10}$/.test(platformNumber)) {
      return null;
    }

    const { data: controls, error: controlsError } = await db
      .from('jaad_customer_calling_controls')
      .select('suspended')
      .eq('company_id', intent.company_id)
      .maybeSingle();

    if (controlsError || controls?.suspended) {
      return null;
    }

    const { data: company, error: companyError } = await db
      .from('companies')
      .select('owner_user_id')
      .eq('id', intent.company_id)
      .eq('company_kind', 'customer')
      .single();

    if (companyError || !company?.owner_user_id) {
      return null;
    }

    callerId = platformNumber;

    const { data: registration, error: registrationError } =
      await db.from('customers')
        .select('phone')
        .eq('company_id', intent.company_id)
        .eq('user_id', company.owner_user_id)
        .eq('status', 'Active')
        .single();

    if (registrationError) return null;

    const registeredPhone = String(registration?.phone ?? '')
      .replace(/[\s()-]/g, '');

    if (
      /^\+[1-9]\d{7,14}$/.test(registeredPhone) &&
      registeredPhone !== platformNumber
    ) {
      const { data: approved, error: approvedError } = await db
        .from('support_phone_numbers')
        .select('phone_number')
        .eq('company_id', intent.company_id)
        .eq('phone_number', registeredPhone)
        .eq('provider', 'twilio')
        .eq('is_active', true)
        .not('verified_at', 'is', null)
        .maybeSingle();

      if (approvedError) return null;

      if (approved) {
        const verified = await provider.outgoingCallerIds.list({
          phoneNumber: registeredPhone,
          limit: 2
        });

        if (verified.some(
          item => item.phoneNumber === registeredPhone
        )) {
          callerId = registeredPhone;
        }
      }
    }

    const [verifiedIds, ownedNumbers] = await Promise.all([
      provider.outgoingCallerIds.list({
        phoneNumber: callerId,
        limit: 2
      }),
      provider.incomingPhoneNumbers.list({
        phoneNumber: callerId,
        limit: 2
      })
    ]);

    if (
      !verifiedIds.some(item => item.phoneNumber === callerId) &&
      !ownedNumbers.some(item => item.phoneNumber === callerId)
    ) {
      return null;
    }
  }

  const { data: callId, error: bindError } = await db.rpc(
    'jaad_bind_verified_call_sid',
    {
      p_intent_id: intentId,
      p_company_id: intent.company_id,
      p_user_id: intent.initiated_by,
      p_number: number,
      p_sid: sid
    }
  );

  if (bindError) {
    throw new Error('Verified call binding failed.');
  }

  return typeof callId === 'string' ? { callId, callerId, customer: intent.initiating_portal === 'customer' } : null;
}