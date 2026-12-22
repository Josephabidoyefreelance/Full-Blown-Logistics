import { createClient } from '@/lib/supabase/server';
import { readBoundedJson } from '@/lib/security/bounded-json';
import { randomUUID } from 'node:crypto';
import { cleanEmailHtml } from '@/lib/security/email-payload';
import { resolveEmailTenant } from '@/lib/security/email-tenant';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import { decryptGmailTokenV2 } from '@/lib/gmail-token-v2';



export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_MESSAGE_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_SYNC_ATTACHMENT_BYTES = 50 * 1024 * 1024;

type GmailHeader = { name?: string; value?: string };
type GmailPart = { mimeType?: string; filename?: string; headers?: GmailHeader[]; body?: { data?: string; attachmentId?: string; size?: number }; parts?: GmailPart[] };
type GmailMessage = { id: string; threadId?: string; internalDate?: string; payload?: GmailPart; snippet?: string };

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase server environment is not configured.');
  return createSupabaseClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
function header(part: GmailPart | undefined, name: string) {
  return part?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
}
function decodeBase64Url(value: string) {
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}
function collectParts(part: GmailPart | undefined, output: GmailPart[] = []): GmailPart[] {
  if (!part) return output;
  output.push(part);
  for (const child of part.parts || []) collectParts(child, output);
  return output;
}
function cleanFilename(value: string) {
  return value.replace(/[\\/\0-\x1f]/g, '_').slice(0, 160) || 'attachment';
}

class GmailSyncStopped extends Error {
  constructor(readonly status: 403 | 409) { super('Gmail synchronization stopped.'); }
}

export async function POST() {
  const tenant = await resolveEmailTenant('customer');
  if (!tenant) return NextResponse.json({ error: 'Support access denied.' }, { status: 403 });
  const user = { id: tenant.userId };
  const companyId = tenant.companyId;
  try {
    const admin = adminClient();
    const { data: connection, error: connectionError } = await admin.from('gmail_connections')
      .select('gmail_address, encrypted_refresh_token').eq('company_id', companyId).eq('user_id', user.id).maybeSingle();
    if (connectionError) throw connectionError;
    if (!connection) return NextResponse.json({ error: 'Gmail is not connected.', connect: true }, { status: 409 });

    const assertActiveConnection = async () => {
      const supabase = await createClient();
      const { data: { user: authenticated }, error: authError } =
        await supabase.auth.getUser();

      if (
        authError ||
        authenticated?.id !== user.id ||
        !authenticated.email_confirmed_at ||
        authenticated.email?.trim().toLowerCase() !==
          connection.gmail_address.trim().toLowerCase()
      ) {
        throw new GmailSyncStopped(403);
      }

      const { data: company, error: companyError } = await admin
        .from('companies')
        .select('owner_user_id')
        .eq('id', companyId)
        .maybeSingle();

      if (companyError || company?.owner_user_id !== user.id) {
        throw new GmailSyncStopped(403);
      }

      const { data: registration, error: registrationError } =
        await admin.from('customers')
          .select('email')
          .eq('company_id', companyId)
          .eq('user_id', user.id)
          .maybeSingle();

      if (
        registrationError ||
        registration?.email?.trim().toLowerCase() !==
          connection.gmail_address.trim().toLowerCase()
      ) {
        throw new GmailSyncStopped(403);
      }
      const current = await resolveEmailTenant('customer');
      if (!current || current.companyId !== companyId || current.userId !== user.id) {
        throw new GmailSyncStopped(403);
      }
      const { data: active, error: activeError } = await admin.from('gmail_connections')
        .select('gmail_address, encrypted_refresh_token')
        .eq('company_id', companyId).eq('user_id', user.id).maybeSingle();
      if (activeError) throw new Error('Connection validation failed.');
      if (!active || active.gmail_address !== connection.gmail_address ||
          active.encrypted_refresh_token !== connection.encrypted_refresh_token) {
        throw new GmailSyncStopped(409);
      }
    };

    await assertActiveConnection();
    const refreshToken = decryptGmailTokenV2(
      connection.encrypted_refresh_token,
      {
        companyId: tenant.companyId,
        userId: tenant.userId,
        gmailAddress: connection.gmail_address,
      },
    );
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID || '', client_secret: process.env.GOOGLE_CLIENT_SECRET || '', refresh_token: refreshToken, grant_type: 'refresh_token' }), cache: 'no-store',
    });
    const tokenJson = await tokenResponse.json() as { access_token?: string; error?: string };
    if (!tokenResponse.ok || !tokenJson.access_token) throw new Error(`Google token refresh failed: ${tokenJson.error || tokenResponse.status}`);
    const accessToken = tokenJson.access_token;

    await assertActiveConnection();
    const listResponse = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&maxResults=50&q=newer_than:60d', {
      headers: { authorization: `Bearer ${accessToken}` }, cache: 'no-store',
    });
    const listJson = await listResponse.json() as { messages?: Array<{ id: string }>; error?: { message?: string } };
    if (!listResponse.ok) throw new Error(listJson.error?.message || 'Gmail messages could not be listed.');
    const messages = (listJson.messages || []).slice(0, 50);
    let syncAttachmentBytes = 0;
    let skippedAttachments = 0;
    let imported = 0;
    let skipped = 0;

    for (const listed of messages) {
      await assertActiveConnection();
      const detailResponse = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(listed.id)}?format=full`, {
        headers: { authorization: `Bearer ${accessToken}` }, cache: 'no-store',
      });
      const detail = await detailResponse.json() as GmailMessage & { error?: { message?: string } };
      if (!detailResponse.ok) { skipped++; continue; }

      const { data: already, error: existsError } = await admin.from('support_emails').select('id')
        .eq('company_id', companyId).eq('gmail_account', connection.gmail_address).eq('gmail_message_id', detail.id).maybeSingle();
      if (existsError) throw existsError;
      if (already) { skipped++; continue; }

      const payload = detail.payload;
      const parts = collectParts(payload);
      const htmlPart = parts.find((p) => p.mimeType === 'text/html' && p.body?.data);
      const plainPart = parts.find((p) => p.mimeType === 'text/plain' && p.body?.data);
      let body = htmlPart?.body?.data ? decodeBase64Url(htmlPart.body.data) : plainPart?.body?.data ? `<p>${decodeBase64Url(plainPart.body.data).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, '<br>')}</p>` : `<p>${(detail.snippet || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;
      // Keep the message body displayable but remove executable script blocks from imported HTML.
      body = cleanEmailHtml(body);

      const attachmentMetadata: Array<{ filename: string; content_type: string; size: number; url: string }> = [];
      let messageAttachmentBytes = 0;
      const candidates = parts.filter(
        (p) => p.filename && p.body?.attachmentId
      );

      skippedAttachments += Math.max(0, candidates.length - 10);

      for (const part of candidates.slice(0, 10)) {
        const declaredSize = part.body?.size;

        if (
          typeof declaredSize !== 'number' ||
          !Number.isSafeInteger(declaredSize) ||
          declaredSize <= 0 ||
          declaredSize > MAX_ATTACHMENT_BYTES ||
          messageAttachmentBytes + declaredSize > MAX_MESSAGE_ATTACHMENT_BYTES ||
          syncAttachmentBytes + declaredSize > MAX_SYNC_ATTACHMENT_BYTES
        ) {
          skippedAttachments++;
          continue;
        }

        messageAttachmentBytes += declaredSize;
        syncAttachmentBytes += declaredSize;
        await assertActiveConnection();
        const attachmentResponse = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(detail.id)}/attachments/${encodeURIComponent(part.body!.attachmentId!)}`, {
          headers: { authorization: `Bearer ${accessToken}` }, cache: 'no-store',
        });
        if (!attachmentResponse.ok) continue;
        let attachment: { data?: string; size?: number };

        try {
          attachment = await readBoundedJson<{
            data?: string;
            size?: number;
          }>(
            attachmentResponse,
            Math.ceil(declaredSize / 3) * 4 + 65536
          );
        } catch {
          skippedAttachments++;
          continue;
        }
        if (
          typeof attachment.data !== 'string' ||
          attachment.data.length > Math.ceil(declaredSize / 3) * 4 ||
          !/^[A-Za-z0-9_-]+={0,2}$/.test(attachment.data)
        ) {
          skippedAttachments++;
          continue;
        }
        const bytes = Buffer.from(attachment.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
        if (bytes.byteLength !== declaredSize ||
            bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          skippedAttachments++;
          continue;
        }

        const filename = cleanFilename(part.filename || 'attachment')
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .replace(/^\.+/, '')
          .slice(0, 120) || 'attachment';

        const uniqueFilename = `${randomUUID()}-${filename}`;
        const storagePath = `${companyId}/${user.id}/${connection.gmail_address}/${detail.id}/${uniqueFilename}`;
        const confirmedTenant = await resolveEmailTenant('customer');
        if (!confirmedTenant ||
            confirmedTenant.companyId !== companyId ||
            confirmedTenant.userId !== user.id) {
          return NextResponse.json(
            { error: 'Workspace access changed.' },
            { status: 403 }
          );
        }
        await assertActiveConnection();
        const { error: uploadError } = await admin.storage.from('email-attachments').upload(storagePath, bytes, {
          contentType: 'application/octet-stream', upsert: false,
        });
        if (uploadError) {
          console.error('Gmail attachment storage failed.');
          continue;
        }
        attachmentMetadata.push({
          filename,
          content_type: part.mimeType || 'application/octet-stream',
          size: bytes.byteLength,
          url: `/customer/dashboard/workspace/support/api/support/email-attachment?path=${encodeURIComponent(storagePath)}`,
        });
      }

      const toAddress = header(payload, 'To') || connection.gmail_address;
      const fromAddress = header(payload, 'From') || 'Unknown sender';
      const subject = header(payload, 'Subject') || '(no subject)';
      const dateHeader = header(payload, 'Date');
      const parsedDate = dateHeader ? new Date(dateHeader) : new Date(Number(detail.internalDate || Date.now()));
      const createdAt = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();
      const confirmedTenant = await resolveEmailTenant('customer');
        if (!confirmedTenant ||
            confirmedTenant.companyId !== companyId ||
            confirmedTenant.userId !== user.id) {
          return NextResponse.json(
            { error: 'Workspace access changed.' },
            { status: 403 }
          );
        }
      await assertActiveConnection();
      const { error: insertError } = await admin.from('support_emails').insert({
       company_id: companyId,
        direction: 'inbound', from_address: fromAddress, to_address: toAddress, subject, body,
        status: 'Received', read: false, created_at: createdAt, attachments: attachmentMetadata,
        gmail_account: connection.gmail_address, gmail_message_id: detail.id, gmail_thread_id: detail.threadId || null,
      });
      if (insertError) {
        if (insertError.code === '23505') { skipped++; continue; }
        throw insertError;
      }
      imported++;
    }

    const current = await resolveEmailTenant('customer');
    if (!current || current.companyId !== companyId || current.userId !== user.id) return NextResponse.json({error:'Workspace access changed.'},{status:403});
    await assertActiveConnection();
    const {data: unread, count, error: unreadError} = await admin.from('support_emails').select('id,subject,created_at',{count:'exact'}).eq('company_id',companyId).eq('gmail_account',connection.gmail_address).eq('direction','inbound').eq('read',false).order('created_at',{ascending:false}).limit(20);
    if (unreadError) throw unreadError;
    return NextResponse.json({ok:true, account:connection.gmail_address, imported, skipped, skippedAttachments, checked:messages.length, unread:unread || [], unreadCount:count || 0});
  } catch (error) {
    if (error instanceof GmailSyncStopped) {
      return NextResponse.json({ error: 'Gmail synchronization stopped because access or connection changed.' }, { status: error.status });
    }
    console.error('Gmail sync failed.');
    return NextResponse.json({ error: 'Gmail sync failed.' }, { status: 500 });
  }
}
