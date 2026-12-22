import 'server-only';
import { randomUUID } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { resolveEmailTenant } from '@/lib/security/email-tenant';
import { decryptGmailTokenV2 } from '@/lib/gmail-token-v2';
import { cleanEmailHtml } from '@/lib/security/email-payload';

type Context = {
  companyId: string;
  userId: string;
};

type Message = {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  files: File[];
};

const addressPattern =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/;

function base64Lines(value: Buffer) {
  return value.toString('base64')
    .match(/.{1,76}/g)?.join('\r\n') || '';
}

function encodedSubject(value: string) {
  const words: string[] = [];
  let chunk = '';

  for (const char of value) {
    if (Buffer.byteLength(chunk + char, 'utf8') > 42) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }

  if (chunk) words.push(chunk);

  return words.map(word =>
    `=?UTF-8?B?${Buffer.from(word).toString('base64')}?=`
  ).join('\r\n ');
}

export async function sendCustomerGmail(
  context: Context,
  registeredEmail: string,
  message: Message
): Promise<{ error: string | null }> {

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!url || !key || !clientId || !clientSecret) {
    return { error: 'Customer email service unavailable.' };
  }

  const db = createServiceClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  const supabase = await createClient();

  try {
    const recipients = [
      ...message.to,
      ...message.cc,
      ...message.bcc
    ];

    if (
      !message.to.length ||
      recipients.length > 50 ||
      recipients.some(a =>
        a.length > 254 || !addressPattern.test(a)
      ) ||
      !addressPattern.test(registeredEmail) ||
      /[\r\n\x00]/.test(message.subject) ||
      message.subject.length > 250 ||
      message.body.length > 100000
    ) {
      return { error: 'Invalid email content or recipients.' };
    }

    if (
      message.files.length > 10 ||
      message.files.some(file =>
        /[\x00-\x1f\x7f\/\\]/.test(file.name)
      ) ||
      message.files.reduce(
        (total, file) => total + file.size, 0
      ) > 700 * 1024
    ) {
      return { error: 'Invalid attachments or upload limit exceeded.' };
    }

    async function verifyOwner() {
      const current = await resolveEmailTenant('customer');

      if (
        !current ||
        current.companyId !== context.companyId ||
        current.userId !== context.userId
      ) return false;

      const { data: { user }, error: authError } =
        await supabase.auth.getUser();

      if (
        authError ||
        !user?.email_confirmed_at ||
        user.id !== context.userId ||
        user.email?.trim().toLowerCase() !== registeredEmail
      ) return false;

      const { data: company, error: companyError } = await db
        .from('companies')
        .select('owner_user_id')
        .eq('id', context.companyId)
        .maybeSingle();

      if (
        companyError ||
        company?.owner_user_id !== context.userId
      ) return false;

      const { data: registration, error: registrationError } =
        await db.from('customers')
          .select('email')
          .eq('company_id', context.companyId)
          .eq('user_id', context.userId)
          .maybeSingle();

      return !registrationError &&
        registration?.email?.trim().toLowerCase() ===
          registeredEmail;
    }

    if (!await verifyOwner()) {
      return {
        error: 'Verified registered company mailbox owner required.'
      };
    }

    const { data: connection, error: connectionError } = await db
      .from('gmail_connections')
      .select('gmail_address, encrypted_refresh_token')
      .eq('company_id', context.companyId)
      .eq('user_id', context.userId)
      .maybeSingle();

    if (
      connectionError ||
      !connection ||
      connection.gmail_address.trim().toLowerCase() !== registeredEmail
    ) {
      return {
        error: 'Connect your registered Gmail or Google Workspace mailbox.'
      };
    }

    const refreshToken = decryptGmailTokenV2(
      connection.encrypted_refresh_token,
      {
        companyId: context.companyId,
        userId: context.userId,
        gmailAddress: connection.gmail_address
      }
    );

    const tokenResponse = await fetch(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token'
        }),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      }
    );

    const token = await tokenResponse.json() as {
      access_token?: string;
      scope?: string;
    };

    if (!tokenResponse.ok || !token.access_token) {
      return {
        error: 'Mailbox authorization expired. Reconnect Gmail.'
      };
    }

    if (
      token.scope &&
      !token.scope.split(/\s+/).includes(
        'https://www.googleapis.com/auth/gmail.send'
      )
    ) {
      return {
        error: 'Reconnect Gmail and approve sending permission.'
      };
    }

    const identityResponse = await fetch(
      'https://www.googleapis.com/oauth2/v2/userinfo',
      {
        headers: {
          authorization: `Bearer ${token.access_token}`
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      }
    );

    const identity = await identityResponse.json() as {
      email?: string;
      verified_email?: boolean;
    };

    if (
      !identityResponse.ok ||
      identity.verified_email !== true ||
      identity.email?.trim().toLowerCase() !== registeredEmail
    ) {
      return {
        error: 'Connected mailbox does not match registered email.'
      };
    }

    const boundary = `jaad_${randomUUID()}`;
    const body = cleanEmailHtml(message.body);

    const mime = [
      `From: ${registeredEmail}`,
      `To: ${message.to.join(',\r\n ')}`,
      ...(message.cc.length
        ? [`Cc: ${message.cc.join(',\r\n ')}`] : []),
      ...(message.bcc.length
        ? [`Bcc: ${message.bcc.join(',\r\n ')}`] : []),
      `Subject: ${encodedSubject(message.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(Buffer.from(body || '<p></p>', 'utf8'))
    ];

    for (const file of message.files) {
      const filename = file.name
        .replace(/[^A-Za-z0-9._-]/g, '_')
        .slice(0, 120) || 'attachment';

      mime.push(
        `--${boundary}`,
        `Content-Type: application/octet-stream; name="${filename}"`,
        `Content-Disposition: attachment; filename="${filename}"`,
        'Content-Transfer-Encoding: base64',
        '',
        base64Lines(Buffer.from(await file.arrayBuffer()))
      );
    }

    mime.push(`--${boundary}--`, '');

    if (!await verifyOwner()) {
      return { error: 'Workspace access changed.' };
    }

    const { data: active, error: activeError } = await db
      .from('gmail_connections')
      .select('gmail_address, encrypted_refresh_token')
      .eq('company_id', context.companyId)
      .eq('user_id', context.userId)
      .maybeSingle();

    if (
      activeError ||
      !active ||
      active.gmail_address !== connection.gmail_address ||
      active.encrypted_refresh_token !== connection.encrypted_refresh_token
    ) {
      return { error: 'Mailbox connection changed.' };
    }

    const { data: record, error: insertError } = await supabase
      .from('support_emails')
      .insert({
        company_id: context.companyId,
        customer_user_id: context.userId,
        direction: 'outbound',
        from_address: registeredEmail,
        to_address: message.to.join(', '),
        subject: message.subject,
        body,
        status: 'Queued',
        gmail_account: connection.gmail_address,
        attachments: message.files.map(file => ({
          filename: file.name,
          content_type: file.type || 'application/octet-stream',
          size: file.size
        }))
      })
      .select('id')
      .single();

    if (insertError || !record) {
      return {
        error: 'Email history could not be created. Nothing sent.'
      };
    }

    let response: Response;

    try {
      response = await fetch(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token.access_token}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            raw: Buffer.from(
              mime.join('\r\n'), 'utf8'
            ).toString('base64url')
          }),
          cache: 'no-store',
          signal: AbortSignal.timeout(20000)
        }
      );
    } catch {
      return {
        error: 'Sending not confirmed. Check Gmail Sent before retrying.'
      };
    }

    if (response.status >= 500) {
      return {
        error: 'Provider confirmation unavailable. Check Gmail Sent.'
      };
    }

    const result = await response.json().catch(() => ({})) as {
      id?: string;
      threadId?: string;
    };

    if (response.ok && !result.id) {
      return {
        error: 'Provider confirmation incomplete. Check Gmail Sent.'
      };
    }

    const accepted = response.ok && Boolean(result.id);

    const { data: saved, error: saveError } = await db
      .from('support_emails')
      .update({
        status: accepted ? 'Sent' : 'Failed',
        ...(accepted ? {
          gmail_message_id: result.id,
          gmail_thread_id: result.threadId || null
        } : {})
      })
      .eq('id', record.id)
      .eq('company_id', context.companyId)
      .eq('customer_user_id', context.userId)
      .select('id')
      .maybeSingle();

    if (saveError || !saved) {
      return {
        error: 'History update failed. Check Gmail Sent before retrying.'
      };
    }

    if (!accepted) {
      return {
        error: response.status === 401 || response.status === 403
          ? 'Reconnect Gmail and authorize sending.'
          : 'Email provider rejected the message.'
      };
    }

    return { error: null };

  } catch {
    return { error: 'Customer email service unavailable.' };
  }
}