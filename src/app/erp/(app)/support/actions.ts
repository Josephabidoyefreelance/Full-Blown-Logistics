'use server';

import { internalTicketDirectory, prepareTicketAssignment, notifyTicketAssignment } from '@/lib/security/internal-ticket-assignment';
import { workspaceScope } from '@/lib/jaad-workspace-scope';
import { transmitSupportEmail } from '@/lib/security/support-email-send';
import { transmitSupportSms } from '@/lib/security/support-sms-send';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { Resend } from 'resend';

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

export async function updateTicket(id: string, field: 'priority' | 'status', value: string) {
  if (!id) return { error: 'Ticket ID is missing.' };

  const allowedValues: Record<'priority' | 'status', readonly string[]> = {
    priority: ['Low', 'Normal', 'High', 'Urgent'],
    status: ['Open', 'Resolved'],
  };
  if (!allowedValues[field].includes(value)) {
    return { error: `Invalid ticket ${field}.` };
  }

  const scope = await workspaceScope('internal','support');
  if (!scope) return {error:'Unauthorized.'};
  const supabase = scope.db;
  const patch: Record<string, string | null> = { [field]: value };
  if (field === 'status') {
    // Set the close timestamp on resolution and clear it when a ticket is reopened.
    patch.closed_at = value === 'Resolved' ? new Date().toISOString() : null;
  }

  const { data, error } = await supabase
    .from('tickets')
    .update(patch)
    .eq('id', id).eq('company_id',scope.companyId)
    .select('id')
    .maybeSingle();

  if (error) return { error: error.message };
  if (!data) {
    return { error: 'No ticket was updated. Check the tickets table permissions (Supabase RLS) for the signed-in user.' };
  }

  revalidatePath('/support');
  return { error: null };
}

// ---------- Live chat ----------

export async function createLiveChat(formData: FormData) {
  const supabase = await createClient();
  const customer_name = String(formData.get('customer_name') ?? '').trim();
  if (!customer_name) return { error: 'Customer name is required.' };

  const { error } = await supabase.from('live_chats').insert({ customer_name, status: 'Open' });
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

export async function updateLiveChatStatus(id: string, status: string) {
  const supabase = await createClient();
  const { error } = await supabase.from('live_chats').update({ status }).eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

export async function markEmailRead(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from('support_emails').update({ read: true }).eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

export async function sendLiveChatMessage(chatId: string, message: string) {
  if (!message.trim()) return { error: 'Message is empty.' };
  const supabase = await createClient();
  const { error } = await supabase.from('live_chat_messages').insert({
    chat_id: chatId,
    sender: 'agent',
    message,
  });
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

// ---------- Email ----------

function splitAddresses(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function sendSupportEmail(formData: FormData) {
  const result = await transmitSupportEmail(formData, 'internal');

  revalidatePath('/support');
  revalidatePath('/erp/support');
  revalidatePath('/customer/dashboard/workspace/support');

  return result;
}

// ---------- SMS ----------

export async function sendSupportSms(formData: FormData) {
  const result = await transmitSupportSms(formData, 'internal');

  if (!result.error) {
    revalidatePath('/support');
    revalidatePath('/erp/support');
    revalidatePath('/customer/dashboard/workspace/support');
  }

  return result;
}

// ---------- Call ----------

export async function logSupportCall(formData: FormData, status = 'Call attempt logged') {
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
  revalidatePath('/support');
  return { error: null, id: data.id };
}

export async function updateSupportCallStatus(id: string, status: string) {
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
    .eq('id', id);

  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

// ---------- WhatsApp ----------

export async function sendSupportWhatsapp(formData: FormData) {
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
  revalidatePath('/support');
  return { error: null };
}

// ---------- New ticket ----------

async function nextTicketNo(supabase: Awaited<ReturnType<typeof createClient>>) {
  const { data } = await supabase.from('tickets').select('ticket_no');
  let maxNum = 2280;
  for (const row of data ?? []) {
    const match = String(row.ticket_no ?? '').match(/(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  return `TCK-${maxNum + 1}`;
}

export async function listTicketAssignees(){ return internalTicketDirectory(); }

export async function createTicket(formData: FormData) {
  const scope = await workspaceScope('internal', 'support');
  if (!scope) return { error: 'Unauthorized.' };
  const supabase = scope.db;

  const customer_name = String(formData.get('customer_name') ?? '').trim();
  const subject = String(formData.get('subject') ?? '').trim();
  const message = String(formData.get('message') ?? '').trim();
  const suppliedChannel = String(formData.get('channel') ?? 'Email').trim();
  const channel = suppliedChannel === 'Web chat' ? 'Live Chat' : suppliedChannel;
  if (!['Email','Call','Live Chat','SMS','WhatsApp'].includes(channel)) return { error: 'Choose a valid ticket channel.' };
  const priority = String(formData.get('priority') ?? 'Normal');
  if (!['Low','Normal','High','Urgent'].includes(priority)) return {error:'Choose a valid ticket priority.'};

  if (!customer_name || !subject || !message) return { error: 'Customer, subject and message are required.' };

  const assigned = await prepareTicketAssignment(scope,String(formData.get('assignee_id')??'').trim());
  if(assigned.error)return {error:assigned.error};
  const ticketId = crypto.randomUUID();
  const ticket_no = 'TCK-' + crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();

  const { error } = await supabase.from('tickets').insert({
    company_id: scope.companyId,
    id: ticketId,
    ...(assigned.id ? {jaad_assigned_staff_id:assigned.id} : {}),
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
  revalidatePath('/support');
  const warning = assigned.id && assigned.thread ? await notifyTicketAssignment(scope,assigned.id,assigned.thread,ticketId,ticket_no).catch(()=> 'Ticket saved and assigned, but notification was not confirmed.') : null;
  return { error: null, warning };
}

// ---------- Team chat ----------

export async function sendTeamChatMessage(senderName: string, message: string, recipientName: string | null = null) {
  if (!message.trim()) return { error: 'Message is empty.' };
  const supabase = await createClient();
  const payload: { sender_name: string; message: string; recipient_name?: string | null } = {
    sender_name: senderName,
    message: message.trim(),
  };
  if (recipientName) payload.recipient_name = recipientName;
  const { error } = await supabase.from('team_chat_messages').insert(payload);
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}


export async function markTeamChatRead(currentUserName: string, senderName: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from('team_chat_messages')
    .update({ read_at: new Date().toISOString() })
    .eq('sender_name', senderName)
    .eq('recipient_name', currentUserName)
    .is('read_at', null);
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

// ---------- Chat file attachments ----------

// Stage 21 containment: no public URL generation for private attachments.
// Re-enable only with conversation membership checks, tenant-scoped storage paths,
// and authorized short-lived download URLs.
export async function uploadLiveChatFile(_chatId: string, _formData: FormData) {
  return { error: 'Private chat attachments are temporarily unavailable pending secure access controls.' };
}

export async function uploadTeamChatFile(_senderName: string, _formData: FormData, _recipientName: string | null = null) {
  return { error: 'Private chat attachments are temporarily unavailable pending secure access controls.' };
}

export async function getStaffNames() {
  const supabase = await createClient();
  const { data } = await supabase.from('employees').select('name').not('name', 'is', null);
  return (data ?? []).map((p) => p.name).filter(Boolean) as string[];
}

// ---------- Knowledge base ----------

export async function createKbArticle(formData: FormData) {
  const supabase = await createClient();

  const question = String(formData.get('question') ?? '').trim();
  const answer = String(formData.get('answer') ?? '').trim();

  if (!question || !answer) return { error: 'Question and answer are required.' };

  const { error } = await supabase.from('kb_articles').insert({ question, answer });
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

export async function updateKbArticle(id: string, formData: FormData) {
  const supabase = await createClient();

  const question = String(formData.get('question') ?? '').trim();
  const answer = String(formData.get('answer') ?? '').trim();

  if (!question || !answer) return { error: 'Question and answer are required.' };

  const { error } = await supabase.from('kb_articles').update({ question, answer }).eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}

export async function deleteKbArticle(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from('kb_articles').delete().eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/support');
  return { error: null };
}
