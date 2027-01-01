'use server';
import { loadInternalMoney } from '@/lib/internal-workspace-money';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

const VALID_LEAD_STATUSES = ['New', 'Contacted', 'Qualified', 'Proposal Sent', 'Won', 'Lost'];

export async function createLead(formData: FormData) {
  const supabase = await createClient();
  const rawValue = String(formData.get('value') || '0').trim();
  const value = Number(rawValue);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(rawValue) || !Number.isFinite(value) || value < 0) return { error: 'Invalid lead value.' };

  const money = await loadInternalMoney(supabase);
  const { error } = await supabase.from('leads').insert({
    currency: money.currency,
    company_id: money.companyId,
    company: String(formData.get('company')),
    contact_name: String(formData.get('contact_name')),
    job_title: String(formData.get('job_title') || ''),
    email: String(formData.get('email') || ''),
    phone: String(formData.get('phone')),
    source: String(formData.get('source') || 'Website'),
    priority: String(formData.get('priority') || 'Warm'),
    status: 'New',
    transport_mode: String(formData.get('transport_mode') || '').trim() || null,
    origin: String(formData.get('origin') || ''),
    destination: String(formData.get('destination') || ''),
    value,
  });

  if (error) return { error: error.message };
  revalidatePath('/crm');
  return { error: null };
}

export async function updateLeadStatus(id: string, status: string) {
  if (!id || !VALID_LEAD_STATUSES.includes(status)) return { error: 'Invalid lead status.' };
  const supabase = await createClient();
  const { companyId } = await loadInternalMoney(supabase);
  const { data: updated, error } = await supabase.from('leads').update({ status }).eq('id', id).eq('company_id', companyId).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!updated) return { error: 'Lead not found in your workspace.' };
  revalidatePath('/crm');
  revalidatePath('/dashboard');
  return { error: null };
}

export async function updateLeadPriority(id: string, priority: string) {
  const supabase = await createClient();
  const { companyId } = await loadInternalMoney(supabase);
  const { data: updated, error } = await supabase.from('leads').update({ priority }).eq('id', id).eq('company_id', companyId).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!updated) return { error: 'Lead not found in your workspace.' };
  revalidatePath('/crm');
  return { error: null };
}

export async function updateLeadAssignedTo(id: string, assignedTo: string | null) {
  const supabase = await createClient();
  const { companyId } = await loadInternalMoney(supabase);
  const { data: updated, error } = await supabase.from('leads').update({ assigned_to: assignedTo }).eq('id', id).eq('company_id', companyId).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!updated) return { error: 'Lead not found in your workspace.' };
  revalidatePath('/crm');
  return { error: null };
}

export async function updateLeadDetails(id: string, formData: FormData) {
  const supabase = await createClient();
  const { companyId, currency } = await loadInternalMoney(supabase);
  const rawValue = String(formData.get('value') || '0').trim();
  const value = Number(rawValue);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(rawValue) || !Number.isFinite(value) || value < 0) return { error: 'Invalid lead value.' };


  const {data: prior, error: priorError} = await supabase.from('leads').select('value,currency').eq('id',id).eq('company_id',companyId).maybeSingle();
  if(priorError || !prior) return {error:'Lead not found in your workspace.'};
  const recordCurrency = prior.currency == null && Number(prior.value ?? 0) === 0 && value > 0;
  const query = supabase
    .from('leads')
    .update({
      company: String(formData.get('company')),
      contact_name: String(formData.get('contact_name')),
      job_title: String(formData.get('job_title') || ''),
      email: String(formData.get('email') || ''),
      phone: String(formData.get('phone') || ''),
      transport_mode: String(formData.get('transport_mode') || '').trim() || null,
      origin: String(formData.get('origin') || ''),
      destination: String(formData.get('destination') || ''),
      value,
      ...(recordCurrency ? {currency} : {}),
    })
    .eq('id', id).eq('company_id', companyId);
  if(recordCurrency) { query.is('currency',null); if(prior.value == null)query.is('value',null);else query.eq('value',prior.value); }
  const {data:updated,error} = await query.select('id').maybeSingle();

  if (error) return { error: error.message };
  if (!updated) return { error: 'Lead not found in your workspace.' };
  revalidatePath('/crm');
  return { error: null };
}

export async function addLeadNote(leadId: string, note: string, authorName: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from('lead_notes')
    .insert({ lead_id: leadId, note, author_name: authorName });
  if (error) return { error: error.message };
  revalidatePath('/crm');
  return { error: null };
}

export async function getLeadNotes(leadId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('lead_notes')
    .select('id, note, author_name, created_at')
    .eq('lead_id', leadId)
    .order('created_at', { ascending: true });

  if (error) return { error: error.message, notes: [] };
  return { error: null, notes: data ?? [] };
}

export async function updateLeadCallbackDate(id: string, callbackDate: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from('leads')
    .update({ callback_date: callbackDate || null })
    .eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/crm');
  return { error: null };
}

type ImportRow = {
  company?: string;
  contact_name?: string;
  job_title?: string;
  email?: string;
  phone?: string;
  source?: string;
  priority?: string;
  transport_mode?: string;
  origin?: string;
  destination?: string;
  value?: number | string;
};

const VALID_SOURCES = ['Website', 'Referral', 'Cold Call', 'Social Media', 'Trade Show', 'Other'];
const VALID_PRIORITIES = ['Hot', 'Warm', 'Cold'];

export async function importLeads(rows: ImportRow[]) {
  const supabase = await createClient();

  const money = await loadInternalMoney(supabase);
  const toInsert: Record<string, unknown>[] = [];
  let skipped = 0;

  for (const row of rows) {
    const company = String(row.company || '').trim();
    const contact_name = String(row.contact_name || '').trim();
    const phone = String(row.phone || '').trim();

    if (!company || !contact_name || !phone) {
      skipped++;
      continue;
    }

    toInsert.push({
      currency: money.currency,
      company_id: money.companyId,
      company,
      contact_name,
      job_title: String(row.job_title || ''),
      email: String(row.email || ''),
      phone,
      source: VALID_SOURCES.includes(String(row.source)) ? row.source : 'Other',
      priority: VALID_PRIORITIES.includes(String(row.priority)) ? row.priority : 'Warm',
      status: 'New',
      transport_mode: String(row.transport_mode || ''),
      origin: String(row.origin || ''),
      destination: String(row.destination || ''),
      value: Number(row.value) || 0,
    });
  }

  if (!toInsert.length) {
    return { error: null, imported: 0, skipped };
  }

  const { error } = await supabase.from('leads').insert(toInsert);
  if (error) return { error: error.message, imported: 0, skipped };

  revalidatePath('/crm');
  return { error: null, imported: toInsert.length, skipped };
}

export async function convertLeadToCustomer(id: string) {
  if (!id) return { error: 'Missing lead id.' };
  const supabase = await createClient();
  const {companyId, currency, taxRate} = await loadInternalMoney(supabase);

  const { data: lead, error: fetchError } = await supabase
    .from('leads')
    .select('id, company, contact_name, email, phone, assigned_to, value')
    .eq('company_id', companyId).eq('id', id)
    .single();

  if (fetchError || !lead) {
    return { error: fetchError?.message ?? 'Could not find that lead.' };
  }

  const { error: insertError } = await supabase.from('customers').insert({
    name: lead.company || lead.contact_name,
    type: 'B2B',
    contact: lead.phone || lead.email || '',
    credit_limit: 0,
    balance: 0,
    status: 'Active',
    client_since: new Date().getFullYear(),
    assigned_to: lead.assigned_to,
    company_id: companyId,
    currency,
    tax_rate: taxRate,
  });

  if (insertError) return { error: insertError.message };

  const { error: deleteError } = await supabase.from('leads').delete().eq('company_id', companyId).eq('id', id);
  if (deleteError) return { error: deleteError.message };

  revalidatePath('/crm');
  revalidatePath('/customers');
  return { error: null };
}


export async function seedDemoLeads() {
  const supabase = await createClient();

  const { count, error: countError } = await supabase
    .from('leads')
    .select('id', { count: 'exact', head: true });

  if (countError) return { error: countError.message, inserted: 0 };
  if ((count ?? 0) > 0) return { error: null, inserted: 0 };

  const demoLeads = [
    {
      company: 'Sahara Textiles Ltd',
      contact_name: 'Aisha Mohammed',
      job_title: 'Procurement Lead',
      email: 'aisha@saharatextiles.ng',
      phone: '0803 221 4471',
      source: 'Website',
      priority: 'Hot',
      status: 'New',
      transport_mode: 'Trucks / Haulage',
      origin: 'Lagos',
      destination: 'Ibadan',
      value: 980000,
    },
    {
      company: 'Nova Retail Group',
      contact_name: 'Daniel Okoro',
      job_title: 'Operations Manager',
      email: 'daniel@novaretail.ng',
      phone: '0806 442 1188',
      source: 'Referral',
      priority: 'Warm',
      status: 'Contacted',
      transport_mode: 'Road Freight',
      origin: 'Lagos',
      destination: 'Abuja',
      value: 1250000,
    },
    {
      company: 'Ubuntu Foods Ltd',
      contact_name: 'Chioma Eze',
      job_title: 'Supply Chain Manager',
      email: 'chioma@ubuntufoods.ng',
      phone: '0814 550 2290',
      source: 'Social Media',
      priority: 'Hot',
      status: 'Qualified',
      transport_mode: 'Cold Chain',
      origin: 'Lagos',
      destination: 'Port Harcourt',
      value: 1750000,
    },
    {
      company: 'Kano Agro Supplies',
      contact_name: 'Musa Abdullahi',
      job_title: 'Logistics Coordinator',
      email: 'musa@kanoagro.ng',
      phone: '0802 774 6132',
      source: 'Cold Call',
      priority: 'Warm',
      status: 'Proposal Sent',
      transport_mode: 'Trucks / Haulage',
      origin: 'Lagos',
      destination: 'Kano',
      value: 2100000,
    },
    {
      company: 'BluePeak Manufacturing',
      contact_name: 'Tunde Balogun',
      job_title: 'Purchasing Manager',
      email: 'tunde@bluepeak.ng',
      phone: '0705 338 9011',
      source: 'Trade Show',
      priority: 'Hot',
      status: 'Won',
      transport_mode: 'Road Freight',
      origin: 'Lagos',
      destination: 'Benin City',
      value: 3200000,
    },
    {
      company: 'Greenfield Stores',
      contact_name: 'Esther John',
      job_title: 'Admin Manager',
      email: 'esther@greenfield.ng',
      phone: '0810 991 4402',
      source: 'Other',
      priority: 'Cold',
      status: 'Lost',
      transport_mode: 'Road Freight',
      origin: 'Lagos',
      destination: 'Ilorin',
      value: 650000,
    },
  ];

  const { error } = await supabase.from('leads').insert(demoLeads);
  if (error) return { error: error.message, inserted: 0 };

  revalidatePath('/crm');
  revalidatePath('/dashboard');
  return { error: null, inserted: demoLeads.length };
}
