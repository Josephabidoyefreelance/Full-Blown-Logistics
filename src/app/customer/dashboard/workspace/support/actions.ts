'use server';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { transmitSupportEmail } from '@/lib/security/support-email-send';
import { transmitSupportSms } from '@/lib/security/support-sms-send';
import { saveRegisteredSupportVoice } from '@/lib/security/registered-support-voice';
import { saveRegisteredSupportFile } from '@/lib/security/registered-support-file';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { Resend } from 'resend';
import { getCustomerTenantContext } from '@/lib/customer-tenant';


// Stage 20: server-side authorization, applied to every tenant.
// This does not replace table RLS or participant-level chat permissions.
async function requireWorkspacePermission(moduleKey: 'support' | 'team_chat') {
  const tenant = await getCustomerTenantContext();
  if (!tenant) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('auth_has_module', { module_key: moduleKey });
  if (error || data !== true) return null;
  return tenant;
}

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

export async function updateTicket(id: string, field: 'priority' | 'status', value: string) {
  const permission = await requireCustomerModule('support');
  const access = permission.ok ? permission.context : null;
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  if (!id) return { error: 'Ticket ID is missing.' };

  const allowedValues: Record<'priority' | 'status', readonly string[]> = {
    priority: ['Low', 'Normal', 'High', 'Urgent'],
    status: ['Open', 'Resolved'],
  };
  if (!allowedValues[field].includes(value)) {
    return { error: `Invalid ticket ${field}.` };
  }

  const supabase = await createClient();
  const patch: Record<string, string | null> = { [field]: value };
  if (field === 'status') {
    // Set the close timestamp on resolution and clear it when a ticket is reopened.
    patch.closed_at = value === 'Resolved' ? new Date().toISOString() : null;
  }

  const { data, error } = await supabase
    .from('tickets')
    .update(patch)
    .eq('id', id)
    .eq('company_id', access.companyId)
    .select('id')
    .maybeSingle();

  if (error) return { error: error.message };
  if (!data) {
    return { error: 'No ticket was updated. Check the tickets table permissions (Supabase RLS) for the signed-in user.' };
  }

  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null };
}

// ---------- Live chat ----------

export async function createLiveChat(formData: FormData) {
  return { error: 'This feature is available only to JAAD administrators.' };
}

export async function updateLiveChatStatus(id: string, status: string) {
  return { error: 'This feature is available only to JAAD administrators.' };
}

export async function markEmailRead(id: string) {
  const access = await requireWorkspacePermission('support');
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  const supabase = await createClient();
  const { error } = await supabase.from('support_emails').update({ read: true }).eq('id', id).eq('company_id', access.companyId);
  if (error) return { error: error.message };
  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null };
}

export async function sendLiveChatMessage(chatId: string, message: string) {
  return { error: 'This feature is available only to JAAD administrators.' };
}

// ---------- Email ----------

function splitAddresses(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function sendSupportEmail(formData: FormData) {
  const result = await transmitSupportEmail(formData, 'customer');

  revalidatePath('/support');
  revalidatePath('/erp/support');
  revalidatePath('/customer/dashboard/workspace/support');

  return result;
}

// ---------- SMS ----------

export async function sendSupportSms(formData: FormData) {
  const result = await transmitSupportSms(formData, 'customer');

  if (!result.error) {
    revalidatePath('/support');
    revalidatePath('/erp/support');
    revalidatePath('/customer/dashboard/workspace/support');
  }

  return result;
}

// ---------- Call ----------

export async function logSupportCall(formData: FormData, status = 'Call attempt logged') {
  const access = await requireWorkspacePermission('support');
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  const supabase = await createClient();

  const number = String(formData.get('number') ?? '').trim();
  if (!number) return { error: 'Number is required.' };

  const allowedStatuses = new Set([
    'Call attempt logged',
    'Initiated via Twilio',
    'Ringing',
    'Answered',
    'Declined / Busy',
    'Unanswered',
    'Failed',
    'Inbound Ringing',
    'Inbound Answered',
    'Inbound Missed',
    'Inbound Declined',
    'Inbound Failed',
  ]);
  const safeStatus = allowedStatuses.has(status) ? status : 'Call attempt logged';

  const { data, error } = await supabase
    .from('support_calls')
    .insert({ number, status: safeStatus })
    .select('id')
    .single();

  if (error) return { error: error.message };
  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null, id: data.id };
}

export async function updateSupportCallStatus(id: string, status: string) {
  const access = await requireWorkspacePermission('support');
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  const supabase = await createClient();
  const allowedStatuses = new Set([
    'Ringing',
    'Answered',
    'Declined / Busy',
    'Unanswered',
    'Failed',
    'Inbound Answered',
    'Inbound Missed',
    'Inbound Declined',
    'Inbound Failed',
  ]);

  if (!id || !allowedStatuses.has(status)) {
    return { error: 'Invalid call status update.' };
  }

  const { error } = await supabase
    .from('support_calls')
    .update({ status })
    .eq('id', id)
    .eq('company_id', access.companyId);

  if (error) return { error: error.message };
  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null };
}

// ---------- WhatsApp ----------

export async function sendSupportWhatsapp(formData: FormData) {
  const access = await requireWorkspacePermission('support');
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  const supabase = await createClient();

  const to_number = String(formData.get('to_number') ?? '').trim();
  const message = String(formData.get('message') ?? '').trim();

  if (!to_number || !message) return { error: 'Recipient and message are required.' };

  const { error } = await supabase.from('support_whatsapp').insert({
    to_number,
    message,
    direction: 'outbound',
  });

  if (error) return { error: error.message };
  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null };
}

// ---------- New ticket ----------

async function nextTicketNo(supabase: Awaited<ReturnType<typeof createClient>>, companyId: string) {
  const { data } = await supabase.from('tickets').select('ticket_no').eq('company_id', companyId);
  let maxNum = 2280;
  for (const row of data ?? []) {
    const match = String(row.ticket_no ?? '').match(/(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  return `TCK-${maxNum + 1}`;
}

export async function createTicket(formData: FormData) {
  const permission = await requireCustomerModule('support');
  const access = permission.ok ? permission.context : null;
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  const supabase = await createClient();

  const customer_name = String(formData.get('customer_name') ?? '').trim();
  const subject = String(formData.get('subject') ?? '').trim();
  const message = String(formData.get('message') ?? '').trim();
  const suppliedChannel = String(formData.get('channel') ?? 'Email').trim();
  const channel = suppliedChannel === 'Web chat' ? 'Live Chat' : suppliedChannel;
  if (!['Email','Call','Live Chat','SMS','WhatsApp'].includes(channel)) return { error: 'Choose a valid ticket channel.' };
  const priority = String(formData.get('priority') ?? 'Normal');
  if (!['Low','Normal','High','Urgent'].includes(priority)) return {error:'Choose a valid ticket priority.'};

  if (!customer_name || !subject || !message) return { error: 'Customer, subject and message are required.' };

  const ticket_no = 'TCK-C-' + crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase() + '-C';

  const { error } = await supabase.from('tickets').insert({
    company_id: access.companyId,
    ticket_no,
    customer_name,
    subject,
    message,
    channel,
    priority,
    status: 'Open',
    opened_at: new Date().toISOString(),
  });

  if (error) { console.error("Ticket creation failed",error.code); return {error:"Ticket could not be created. Please check the inputs and try again."}; }
  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null };
}

// ---------- Team chat ----------

export async function sendTeamChatMessage(senderName: string, message: string, recipientName: string | null = null) {
  const access = await requireWorkspacePermission('team_chat');
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  if (!message.trim()) return { error: 'Message is empty.' };
  const supabase = await createClient();
  const payload: { company_id: string; sender_name: string; message: string; recipient_name?: string | null } = {
    company_id: access.companyId,
    sender_name: senderName,
    message: message.trim(),
  };
  if (recipientName) payload.recipient_name = recipientName;
  const { error } = await supabase.from('team_chat_messages').insert(payload);
  if (error) return { error: error.message };
  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null };
}


export async function markTeamChatRead(currentUserName: string, senderName: string) {
  const access = await requireWorkspacePermission('team_chat');
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  const supabase = await createClient();
  const { error } = await supabase
    .from('team_chat_messages')
    .update({ read_at: new Date().toISOString() })
    .eq('sender_name', senderName)
    .eq('recipient_name', currentUserName)
    .eq('company_id', access.companyId)
    .is('read_at', null);
  if (error) return { error: error.message };
  revalidatePath('/customer/dashboard/workspace/support');
  return { error: null };
}

// ---------- Chat file attachments ----------

export async function uploadLiveChatFile(chatId: string, formData: FormData) {
  return { error: 'This feature is available only to JAAD administrators.' };
}

/** Returns a temporary download link only for a chat in the active company. */
export async function getLiveChatAttachmentUrl(chatId: string, path: string) {
  return { error: 'This feature is available only to JAAD administrators.', url: null as string | null };
}

export async function uploadTeamChatFile(senderName: string, formData: FormData, recipientName: string | null = null) {
  const access = await requireWorkspacePermission('team_chat');
  if (!access) return { error: 'Unauthorized or subscription inactive.' };
  return { error: 'Private attachment access is pending Stage 21 security implementation.' };
}

export async function getStaffNames() {
  const access = await requireWorkspacePermission('support');
  if (!access) return [];
  const supabase = await createClient();
  const { data } = await supabase.from('employees').select('name').eq('company_id', access.companyId).not('name', 'is', null);
  return (data ?? []).map((p) => p.name).filter(Boolean) as string[];
}

// ---------- Knowledge base ----------

export async function createKbArticle(formData: FormData) {
  return { error: 'This feature is available only to JAAD administrators.' };
}

export async function updateKbArticle(id: string, formData: FormData) {
  return { error: 'This feature is available only to JAAD administrators.' };
}

export async function deleteKbArticle(id: string) {
  return { error: 'This feature is available only to JAAD administrators.' };
}


export async function readJaadSupport() {
  const permission = await requireCustomerModule('support');
  const access = permission.ok ? permission.context : null;

  if (!access) {
    return { error: 'Support access denied.', chats: [] };
  }

  const supabase = await createClient();

  const delayed = await supabase.rpc('jaad_delayed_registered_kb_v1',{p_customer_id:access.customerId,p_company_id:access.companyId});
  if (delayed.error) console.error('[REGISTERED-KB-DEFERRED]',delayed.error.code);
  const { data, error } = await supabase.rpc(
    'jaad_registered_support_read',
    {
      p_customer_id: access.customerId,
      p_company_id: access.companyId
    }
  );

  if (error) {
    return { error: 'Support history unavailable.', chats: [] };
  }

  return {
    error: null,
    chats: Array.isArray(data) ? data : []
  };
}

export async function sendJaadSupport(message: string) {
  const permission = await requireCustomerModule('support');
  const access = permission.ok ? permission.context : null;

  if (!access) {
    return { error: 'Support access denied.' };
  }

  if (
    typeof message !== 'string' ||
    !message.trim() ||
    message.trim().length > 4000
  ) {
    return { error: 'Enter a valid message.' };
  }

  const supabase = await createClient();

  const { data, error } = await supabase.rpc(
    'jaad_registered_support_start',
    {
      p_customer_id: access.customerId,
      p_company_id: access.companyId,
      p_message: message.trim()
    }
  );

  if (error || !data) {
    return { error: 'Message delivery could not be confirmed.' };
  }

  return { error: null, chatId: String(data) };
}

export async function sendJaadSupportVoice(formData: FormData) {
  const permission = await requireCustomerModule('support');
  const access = permission.ok ? permission.context : null;
  if (!access) return { error: 'Support access denied.' };
  return saveRegisteredSupportVoice({
    kind: 'customer', customerId: access.customerId,
    companyId: access.companyId, userId: access.userId
  }, formData);
}

export async function sendJaadSupportFile(formData: FormData) {
  const permission = await requireCustomerModule('support');
  const access = permission.ok ? permission.context : null;
  if (!access) return { error: 'Support access denied.' };
  return saveRegisteredSupportFile({kind:'customer',customerId:access.customerId,companyId:access.companyId,userId:access.userId},formData);
}
