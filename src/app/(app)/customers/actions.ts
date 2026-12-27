'use server';
import { requireInternalOperations } from '@/lib/internal-workspace-access';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

export async function updateCustomerStatus(id: string, status: string) {
  const supabase = await createClient();
  const { companyId } = await requireInternalOperations(supabase, 'customers');
  const { error } = await supabase.from('customers').update({ status }).eq('id', id).eq('company_id', companyId);
  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function updateCustomerAssignedTo(id: string, assignedTo: string | null) {
  const supabase = await createClient();
  const { companyId } = await requireInternalOperations(supabase, 'customers');
  const { error } = await supabase.from('customers').update({ assigned_to: assignedTo }).eq('id', id).eq('company_id', companyId);
  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function createCustomer(formData: FormData) {
  const supabase = await createClient();
  const { companyId, currency, taxRate } = await requireInternalOperations(supabase, 'customers');

  const assignedTo = String(formData.get('assigned_to') || '');
  if (!Number.isFinite(Number(formData.get('credit_limit') || 0)) || !Number.isFinite(Number(formData.get('balance') || 0))) return { error: 'Invalid financial amount.' };

  const { error } = await supabase.from('customers').insert({
    company_id: companyId,
    currency,
    tax_rate: taxRate,
    name: String(formData.get('name')),
    type: String(formData.get('type') || 'B2B'),
    contact: String(formData.get('contact') || ''),
    credit_limit: Number(formData.get('credit_limit') || 0),
    balance: Number(formData.get('balance') || 0),
    status: String(formData.get('status') || 'Active'),
    client_since: String(formData.get('client_since') || new Date().getFullYear()),
    assigned_to: assignedTo || null,
  });

  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function updateCustomerDetails(id: string, formData: FormData) {
  const supabase = await createClient();
  const { companyId, currency, taxRate } = await requireInternalOperations(supabase, 'customers');

  const { data: existing, error: readError } = await supabase.from('customers').select('currency, credit_limit, balance').eq('company_id', companyId).eq('id', id).single();
  if (readError || !existing) return { error: 'Account unavailable.' };
  const credit = formData.has('credit_limit') ? Number(formData.get('credit_limit')) : Number(existing.credit_limit);
  const balance = formData.has('balance') ? Number(formData.get('balance')) : Number(existing.balance);
  if (!Number.isFinite(credit) || !Number.isFinite(balance)) return { error: 'Invalid financial amount.' };
  if (!/^[A-Z]{3}$/.test(existing.currency || '') && (credit !== Number(existing.credit_limit) || balance !== Number(existing.balance))) return { error: 'Reconcile the recorded currency before changing amounts.' };
  const assignedTo = String(formData.get('assigned_to') || '');

  const { error } = await supabase
    .from('customers')
    .update({
      name: String(formData.get('name')),
      type: String(formData.get('type') || 'B2B'),
      contact: String(formData.get('contact') || ''),
      credit_limit: credit,
      balance: balance,
      client_since: String(formData.get('client_since') || ''),
      assigned_to: assignedTo || null,
    })
    .eq('company_id', companyId).eq('id', id);

  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function importCustomersFromLeads() {
  const supabase = await createClient();
  const { companyId, currency, taxRate } = await requireInternalOperations(supabase, 'customers');

  const { data: wonLeads, error: leadsError } = await supabase
    .from('leads')
    .select('company, contact_name, phone, value, assigned_to, currency')
    .eq('company_id', companyId).eq('status', 'Won');

  if (leadsError) return { error: leadsError.message, imported: 0, skipped: 0 };
  if (!wonLeads?.length) return { error: null, imported: 0, skipped: 0 };

  const { data: existing, error: existingError } = await supabase.from('customers').select('name').eq('company_id', companyId);
  if (existingError) return { error: existingError.message, imported: 0, skipped: 0 };
  const existingNames = new Set((existing ?? []).map((c) => (c.name || '').toLowerCase()));

  const toInsert = wonLeads
    .filter((l) => (/^[A-Z]{3}$/.test(l.currency || '') || Number(l.value || 0) === 0) && !existingNames.has((l.company || '').toLowerCase()))
    .map((l) => ({
      company_id: companyId,
      currency: /^[A-Z]{3}$/.test(l.currency || '') ? l.currency : currency,
      tax_rate: taxRate,
      name: l.company,
      type: 'B2B',
      contact: [l.contact_name, l.phone].filter(Boolean).join(', '),
      credit_limit: Number(l.value) || 0,
      balance: 0,
      status: 'Active',
      client_since: String(new Date().getFullYear()),
      assigned_to: l.assigned_to ?? null,
    }));

  const skipped = wonLeads.length - toInsert.length;

  if (!toInsert.length) return { error: null, imported: 0, skipped };

  const { error } = await supabase.from('customers').insert(toInsert);
  if (error) return { error: error.message, imported: 0, skipped };

  revalidatePath('/customers');
  return { error: null, imported: toInsert.length, skipped };
}
