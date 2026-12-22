import 'server-only';
import { sendCustomerGmail } from '@/lib/security/customer-gmail-send';
import { Resend } from 'resend';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { resolveEmailTenant } from '@/lib/security/email-tenant';

const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function addresses(value: FormDataEntryValue | null) {
  return String(value ?? '')
    .split(/[;,]/)
    .map(item => item.trim())
    .filter(Boolean);
}

export async function transmitSupportEmail(
  formData: FormData,
  scope: 'internal' | 'customer'
): Promise<{ error: string | null }> {
  const context = await resolveEmailTenant(scope);

  if (!context) {
    return { error: 'Verified workspace access is required.' };
  }

  const to = addresses(formData.get('to_address'));
  const cc = addresses(formData.get('cc'));
  const bcc = addresses(formData.get('bcc'));
  const subject = String(formData.get('subject') ?? '').trim();
  const body = String(formData.get('body') ?? '');
  const draft = formData.get('save_as_draft') === 'true';

  const files = formData.getAll('attachments')
    .filter((file): file is File =>
      file instanceof File && file.size > 0
    );

  const recipients = [...to, ...cc, ...bcc];

  if (!draft && !to.length) {
    return { error: 'Recipient is required.' };
  }

  if (
    recipients.length > 50 ||
    recipients.some(address => !emailPattern.test(address))
  ) {
    return { error: 'Invalid email recipients.' };
  }

  if (subject.length > 998 || body.length > 500000) {
    return { error: 'Email content exceeds the permitted size.' };
  }

  if (
    files.length > 10 ||
    files.reduce((total, file) => total + file.size, 0) >
      10 * 1024 * 1024
  ) {
    return { error: 'Attachments exceed the permitted limit.' };
  }

  if (draft && files.length) {
    return {
      error: 'Draft attachment storage is not yet available. Remove attachments before saving the draft.'
    };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return { error: 'Email identity service unavailable.' };
  }

  const db = createServiceClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });

  const supabase = await createClient();

  let sender = '';
  let registeredEmail = '';

  try {
    if (scope === 'internal') {
      sender = process.env.EMAIL_FROM ?? '';
    } else {
      const { data: company, error: companyError } = await db
        .from('companies')
        .select('owner_user_id')
        .eq('id', context.companyId)
        .maybeSingle();

      if (companyError || !company?.owner_user_id) {
        return { error: 'Company ownership unavailable.' };
      }

      const { data: registrations, error: registrationError } =
        await db
          .from('customers')
          .select('email')
          .eq('company_id', context.companyId)
          .eq('user_id', company.owner_user_id)
          .limit(2);

      if (registrationError || registrations?.length !== 1) {
        return { error: 'Registered company email unavailable.' };
      }

      registeredEmail = String(registrations[0].email ?? '')
        .trim().toLowerCase();

      if (!emailPattern.test(registeredEmail)) {
        return { error: 'Invalid registered company email.' };
      }

      const platformSender = String(process.env.EMAIL_FROM ?? '')
        .match(/<([^>]+)>/)?.[1] ??
        String(process.env.EMAIL_FROM ?? '');

      if (registeredEmail === platformSender.trim().toLowerCase()) {
        return { error: 'Platform sender cannot be used by customers.' };
      }

      sender = registeredEmail;

      if (company.owner_user_id !== context.userId) {
        return { error: 'Registered company mailbox owner required.' };
      }

      if (formData.get('scheduled_at')) {
        return { error: 'Customer scheduled sending is not yet available.' };
      }

      if (!draft) {
        return sendCustomerGmail(context, registeredEmail, {
          to, cc, bcc, subject, body, files
        });
      }
    }

    if (!sender || /[\r\n]/.test(sender)) {
      return { error: 'Email sender is not configured.' };
    }

    const metadata = files.map(file => ({
      filename: file.name,
      content_type: file.type || 'application/octet-stream',
      size: file.size
    }));

    if (!draft && !process.env.RESEND_API_KEY) {
      return { error: 'Email provider is not configured.' };
    }

    const { data: record, error: insertError } = await supabase
      .from('support_emails')
      .insert({
        company_id: context.companyId,
        direction: 'outbound',
        from_address: sender,
        to_address: to.join(', '),
        subject,
        body,
        attachments: metadata,
        status: draft ? 'Draft' : 'Queued'
      })
      .select('id')
      .single();

    if (insertError || !record) {
      return { error: 'Email history could not be created.' };
    }

    if (draft) {
      return { error: null };
    }

    const resend = new Resend(process.env.RESEND_API_KEY!);

    const attachments = await Promise.all(
      files.map(async file => ({
        filename: file.name,
        content: Buffer.from(await file.arrayBuffer())
      }))
    );

    let accepted = false;

    try {
      const result = await resend.emails.send({
        from: sender,
        to,
        cc: cc.length ? cc : undefined,
        bcc: bcc.length ? bcc : undefined,
        subject,
        html: body || '<p></p>',
        attachments: attachments.length
          ? attachments : undefined
      });

      accepted = !result.error && Boolean(result.data?.id);
    } catch {
      return {
        error: 'Email submission could not be confirmed. Check provider history before retrying.'
      };
    }

    const { data: saved, error: updateError } = await db
      .from('support_emails')
      .update({
        status: accepted ? 'Sent' : 'Failed'
      })
      .eq('id', record.id)
      .eq('company_id', context.companyId)
      .select('id')
      .single();

    if (updateError || !saved) {
      return {
        error: 'Email history synchronization failed. Do not resend automatically.'
      };
    }

    return accepted
      ? { error: null }
      : { error: 'Email provider rejected the message.' };

  } catch {
    return { error: 'Email service unavailable.' };
  }
}