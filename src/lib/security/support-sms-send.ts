import 'server-only';
import twilio from 'twilio';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { resolveEmailTenant } from '@/lib/security/email-tenant';

export async function transmitSupportSms(
  formData: FormData,
  scope: 'internal' | 'customer'
): Promise<{ error: string | null }> {
  const context = await resolveEmailTenant(scope);

  if (!context) {
    return { error: 'Verified workspace access is required.' };
  }

  const to = String(formData.get('to_number') ?? '')
    .trim().replace(/[\s()-]/g, '');

  const message = String(formData.get('message') ?? '').trim();

  if (!/^\+[1-9]\d{7,14}$/.test(to)) {
    return { error: 'Enter a valid international telephone number.' };
  }

  if (!message || message.length > 1600) {
    return { error: 'Enter a message of up to 1600 characters.' };
  }

  const account = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!account || !token || !url || !key ||
      token === 'STAGING_DISABLED') {
    return { error: 'SMS provider is not configured.' };
  }

  const db = createServiceClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });

  const provider = twilio(account, token);
  let sender = '';

  try {
    if (scope === 'internal') {
      sender = process.env.TWILIO_SMS_FROM ??
        process.env.TWILIO_CALLER_ID ?? '';
    } else {
      const { data: company, error: companyError } = await db
        .from('companies')
        .select('owner_user_id')
        .eq('id', context.companyId)
        .maybeSingle();

      if (companyError || !company?.owner_user_id) {
        return { error: 'Company ownership unavailable.' };
      }

      const { data: owners, error: ownerError } = await db
        .from('customers')
        .select('phone')
        .eq('company_id', context.companyId)
        .eq('user_id', company.owner_user_id)
        .limit(2);

      if (ownerError || owners?.length !== 1) {
        return { error: 'Registered company telephone unavailable.' };
      }

      sender = String(owners[0].phone ?? '')
        .replace(/[\s()-]/g, '');

      if (
        sender === process.env.TWILIO_CALLER_ID ||
        sender === process.env.TWILIO_SMS_FROM
      ) {
        return { error: 'Platform sender cannot be used by customers.' };
      }
    }

    if (!/^\+[1-9]\d{7,14}$/.test(sender)) {
      return { error: 'A verified SMS-capable number is required.' };
    }

    const { data: ownership, error: ownershipError } = await db
      .from('support_phone_numbers')
      .select('company_id')
      .eq('phone_number', sender)
      .eq('provider', 'twilio')
      .eq('is_active', true)
      .not('verified_at', 'is', null)
      .limit(2);

    if (
      ownershipError ||
      ownership?.length !== 1 ||
      ownership[0].company_id !== context.companyId
    ) {
      return { error: 'SMS sender ownership has not been verified.' };
    }

    const numbers = await provider.incomingPhoneNumbers.list({
      phoneNumber: sender,
      limit: 2
    });

    if (!numbers.some(n =>
      n.phoneNumber === sender && n.capabilities.sms
    )) {
      return { error: 'The registered number cannot transmit SMS.' };
    }

    const origin = new URL(
      process.env.TWILIO_WEBHOOK_PUBLIC_ORIGIN ?? ''
    );

    if (
      origin.protocol !== 'https:' ||
      origin.pathname !== '/' ||
      origin.search || origin.hash ||
      origin.username || origin.password
    ) {
      return { error: 'SMS callback configuration is invalid.' };
    }

    const supabase = await createClient();

    const { data: row, error: insertError } = await supabase
      .from('support_sms')
      .insert({
        company_id: context.companyId,
        from_number: sender,
        to_number: to,
        message,
        direction: 'outbound',
        status: 'queued'
      })
      .select('id')
      .single();

    if (insertError || !row) {
      return { error: 'SMS record could not be created.' };
    }

    let result;

    try {
      result = await provider.messages.create({
        from: sender,
        to,
        body: message,
        statusCallback: `${origin.origin}/api/twilio/sms/status`
      });
    } catch {
      await db.from('support_sms')
        .update({
          status: 'failed',
          status_message: 'Provider submission could not be confirmed.'
        })
        .eq('id', row.id)
        .eq('company_id', context.companyId);

      return {
        error: 'SMS submission could not be confirmed. Check provider history before retrying.'
      };
    }

    const { data: saved, error: saveError } = await db
      .from('support_sms')
      .update({
        provider_sid: result.sid,
        status: result.status,
        error_code: result.errorCode == null
          ? null : String(result.errorCode),
        status_message: result.errorMessage ?? null
      })
      .eq('id', row.id)
      .eq('company_id', context.companyId)
      .select('id')
      .single();

    if (saveError || !saved) {
      return {
        error: 'Provider accepted the request but history synchronization failed. Do not resend automatically.'
      };
    }

    if (['failed', 'undelivered', 'canceled'].includes(result.status)) {
      return { error: 'The SMS provider rejected the message.' };
    }

    return { error: null };
  } catch {
    return { error: 'SMS service unavailable or sender verification failed.' };
  }
}