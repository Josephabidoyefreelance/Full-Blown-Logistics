'use server';

import { internalTicketDirectory, prepareTicketAssignment, notifyTicketAssignment } from '@/lib/security/internal-ticket-assignment';
import { workspaceScope } from '@/lib/jaad-workspace-scope';
import { transmitSupportEmail } from '@/lib/security/support-email-send';
import { transmitSupportSms } from '@/lib/security/support-sms-send';
import { saveVisitorAttachment } from '@/lib/security/visitor-attachments';
import { saveRegisteredSupportVoice } from '@/lib/security/registered-support-voice';
import { saveRegisteredSupportFile } from '@/lib/security/registered-support-file';
import { visitorSupportContext } from '@/lib/security/visitor-support';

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
  if (!['Open', 'Pending', 'Resolved'].includes(status)) {
    return { error: 'Invalid chat status.' };
  }

  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return { error: 'Invalid conversation.' };
  }

  const context = await visitorSupportContext();

  if (context) {
    const { data: visitor, error: lookupError } = await context.db
      .from('live_chats')
      .select('id,status')
      .eq('id', id)
      .is('company_id', null)
      .is('user_id', null)
      .maybeSingle();

    if (lookupError) return { error: 'Conversation unavailable.' };

    if (visitor) {
      if (visitor.status === 'Resolved') {
        return { error: 'Resolved visitor conversations cannot be reopened.' };
      }



      const { data, error } = await context.db
        .from('live_chats')
        .update({ status })
        .eq('id', id)
        .eq('status', visitor.status)
        .is('company_id', null)
        .is('user_id', null)
        .select('id')
        .maybeSingle();

      if (error || !data) {
        return { error: 'Conversation status could not be updated.' };
      }

      revalidatePath('/support');
      return { error: null };
    }
  }

  const supabase = await createClient();

  if (context) {
    const check = await supabase.rpc('jaad_is_registered_support_chat', {
      p_chat_id: id
    });

    if (check.error) return { error: 'Conversation verification failed.' };

    if (check.data === true) {
      const result = await supabase.rpc('jaad_registered_support_admin_status', {
        p_chat_id: id,
        p_status: status
      });

      if (result.error || result.data !== true) {
        return { error: 'Conversation unavailable or already resolved.' };
      }

      revalidatePath('/support');
      return { error: null };
    }
  }

  const { data, error } = await supabase
    .from('live_chats')
    .update({ status })
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error || !data) {
    return { error: 'Conversation unavailable or access denied.' };
  }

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
  if (
    typeof message !== 'string' ||
    !message.trim() ||
    message.trim().length > 4000 ||
    !/^[0-9a-f-]{36}$/i.test(chatId)
  ) {
    return { error: 'Invalid conversation or message.' };
  }

  const db = await createClient();
  const registered = await db.rpc('jaad_is_registered_support_chat', { p_chat_id: chatId });
  if (registered.error) {
    console.error('[REGISTERED-SUPPORT-LOOKUP]', registered.error.code, registered.error.message);
    return { error: 'Conversation verification failed.' };
  }
  if (registered.data === true) {
    const result = await db.rpc('jaad_registered_support_admin_reply', {
      p_chat_id: chatId, p_message: message.trim()
    });
    if (result.error || !result.data) {
      console.error('[REGISTERED-SUPPORT-REPLY]', result.error?.code, result.error?.message);
      return { error: 'Registered customer reply denied or conversation closed.' };
    }
    return { error: null, messageId: String(result.data) };
  }
  const context = await visitorSupportContext();

  if (context) {
    const { data: visitor, error: lookupError } = await context.db
      .from('live_chats')
      .select('id')
      .eq('id', chatId)
      .is('company_id', null)
      .is('user_id', null)
      .maybeSingle();

    if (lookupError) return { error: 'Conversation unavailable.' };

    if (visitor) {
      const { data, error } = await context.db.rpc('jaad_reply_to_visitor', {
        p_actor_id: context.actorId,
        p_session_id: context.sessionId,
        p_chat_id: chatId,
        p_message: message.trim(),
      });

      if (error) {
        return { error: 'Visitor reply denied or conversation closed.' };
      }

      return { error: null, messageId: String(data) };
    }
  }

  const supabase = await createClient();

  const { data, error } = await supabase.from('live_chat_messages').insert({
    chat_id: chatId,
    sender: 'agent',
    message: message.trim(),
  }).select('id').single();

  if (error || !data) {
    return { error: error?.message || 'Message confirmation unavailable.' };
  }

  return { error: null, messageId: data.id };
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

export async function saveSupportCallSid(id: string, sid: string) {
  if (!id || !/^CA[a-f0-9]{32}$/i.test(sid)) return { error: 'Invalid Twilio Call SID.' };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sign in to update call history.' };
  const { data, error } = await supabase.from('support_calls')
    .update({ twilio_call_sid: sid }).eq('id', id).is('twilio_call_sid', null)
    .select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!data) {
    const { data: existing } = await supabase.from('support_calls').select('twilio_call_sid').eq('id', id).maybeSingle();
    if (existing?.twilio_call_sid === sid) return { error: null };
    return { error: 'Call SID was not saved; record may belong to another company.' };
  }
  return { error: null };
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

  const chat_id = String(formData.get('chat_id') ?? '').trim();

  if (chat_id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chat_id)) {
    return { error: 'Invalid conversation reference.' };
  }

  const assigned = await prepareTicketAssignment(scope,String(formData.get('assignee_id')??'').trim());
  if(assigned.error)return {error:assigned.error};
  const ticketId = crypto.randomUUID();
  const ticket_no = 'TCK-' + crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();

  const { error } = await supabase.from('tickets').insert({
    company_id: scope.companyId,
    id: ticketId,
    ...(assigned.id ? {jaad_assigned_staff_id:assigned.id} : {}),
    ...(chat_id ? { chat_id } : {}),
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
export async function uploadLiveChatFile(chatId: string, formData: FormData) {
  const context = await visitorSupportContext();
  const file = formData.get('file');

  if (!context || !(file instanceof File) ||
      !/^[0-9a-f-]{36}$/i.test(chatId)) {
    return { error: 'Attachment access denied.' };
  }

  const db = await createClient();
  const registered = await db.rpc('jaad_is_registered_support_chat', { p_chat_id: chatId });
  if (registered.error) return { error: 'Conversation verification failed.' };
  if (registered.data === true) return saveRegisteredSupportFile({kind:'admin', chatId}, formData);
  const result = await saveVisitorAttachment(chatId,file,async message => {
    const { error } = await context.db.rpc('jaad_reply_to_visitor',{
      p_actor_id: context.actorId,
      p_session_id: context.sessionId,
      p_chat_id: chatId,
      p_message: message,
    });

    return !error;
  });

  if (!result.error) revalidatePath('/support');

  return result;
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


export async function setKbPublication(id: string, formData: FormData) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Invalid article.');
  }

  const value = formData.get('is_public');
  if (value !== 'true' && value !== 'false') {
    throw new Error('Invalid publication status.');
  }

  const supabase = await createClient();
  const { data: allowed, error: authError } = await supabase.rpc('jaad_visitor_support_authorized');

  if (authError || allowed !== true) {
    console.error('[KB-PUBLISH-AUTH]', {
      allowed,
      code: authError?.code,
      message: authError?.message
    });
    throw new Error('Knowledge base access denied.');
  }

  const { data, error } = await supabase
    .from('kb_articles')
    .update({ is_public: value === 'true' })
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error || !data) {
    console.error('[KB-PUBLISH-UPDATE]', {
      code: error?.code,
      message: error?.message,
      rowUpdated: !!data
    });
    throw new Error('Article publication could not be updated.');
  }

  console.info('[KB-PUBLISH-SUCCESS]', value);

  revalidatePath('/support');
}

export async function uploadRegisteredSupportVoice(chatId: string, formData: FormData) {
  return saveRegisteredSupportVoice({ kind: 'admin', chatId }, formData);
}