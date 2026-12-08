'use server';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { loadWorkspaceMoney } from '@/lib/customer-workspace-money';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

export async function updateCustomerStatus(id: string, status: string) {
  const supabase = await createClient();
  const { error } = await supabase.from('customers').update({ status }).eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function updateCustomerAssignedTo(id: string, assignedTo: string | null) {
  const supabase = await createClient();
  const { error } = await supabase.from('customers').update({ assigned_to: assignedTo }).eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function createCustomer(formData: FormData) {
  const supabase = await createClient();
  const access = await requireCustomerModule('customers');
  if (!access.ok) return { error: 'Customer Management access denied.' };
  const companyId = access.context.companyId;
  const { currency, taxRate } = await loadWorkspaceMoney(supabase, companyId);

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
  const access = await requireCustomerModule('customers');
  if (!access.ok) return { error: 'Customer Management access denied.' };
  const companyId = access.context.companyId;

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

export async function deactivateCustomer(id: string, reason: string, deactivatedBy: string) {
  const supabase = await createClient();

  if (!reason.trim()) return { error: 'A reason is required before deactivating an account.' };

  // Never deletes the row. Sets status to Inactive and records who/why/when,
  // so the full record (KYC data included) stays retrievable for
  // regulatory retention (min. 5 years under Nigerian AML/CBN rules).
  const { error } = await supabase
    .from('customers')
    .update({
      status: 'Inactive',
      deactivation_reason: reason.trim(),
      deactivated_at: new Date().toISOString(),
      deactivated_by: deactivatedBy,
    })
    .eq('id', id);

  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function reactivateCustomer(id: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from('customers')
    .update({
      status: 'Active',
      deactivation_reason: null,
      deactivated_at: null,
      deactivated_by: null,
    })
    .eq('id', id);
  if (error) return { error: error.message };
  revalidatePath('/customers');
  return { error: null };
}

export async function importCustomersFromLeads() {
  const supabase = await createClient();
  const access = await requireCustomerModule('customers');
  if (!access.ok) return { error: 'Customer Management access denied.', imported: 0, skipped: 0 };
  const companyId = access.context.companyId;
  const { currency, taxRate } = await loadWorkspaceMoney(supabase, companyId);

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
