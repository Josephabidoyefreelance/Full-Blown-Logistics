'use server';
import { loadInternalMoney } from '@/lib/internal-workspace-money';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';



async function readFinanceCurrency(
  supabase: Awaited<ReturnType<typeof createClient>>
) {
  const { data: verified, error: verificationError } =
    await supabase.rpc('jaad_admin_session_is_verified');

  if (verificationError || verified !== true) return null;

  const { data, error } =
    await supabase.rpc('jaad_internal_read_workspace_preferences');

  if (error || !Array.isArray(data) || data.length !== 1) {
    return null;
  }

  const settings = data[0];
  const currency = String(settings.currency).toUpperCase();

  if (!/^[A-Z]{3}$/.test(currency) ||
      typeof settings.company_id !== 'string') {
    return null;
  }

  return {
    currency,
    company_id: settings.company_id
  };
}

function revalidateFinance() {
  revalidatePath('/finance');
  revalidatePath('/dashboard');
}

function validInvoiceStatus(status: string) {
  return ['Paid', 'Pending', 'Overdue'].includes(status);
}

function validExpenseStatus(status: string) {
  return ['Paid', 'Unpaid'].includes(status);
}

function validPOStatus(status: string) {
  return ['Ordered', 'Pending', 'Received'].includes(status);
}

function validQuoteStatus(status: string) {
  return ['Pending', 'Approved', 'Rejected'].includes(status);
}

export async function updateInvoiceStatus(id: string, status: string) {
  if (!id || !validInvoiceStatus(status)) return { error: 'Invalid invoice status.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('invoices').update({ status }).eq('id', id).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Invoice was not updated. Check the record and database permissions.' };
  revalidateFinance();
  return { error: null };
}

export async function updateExpenseStatus(id: string, status: string) {
  if (!id || !validExpenseStatus(status)) return { error: 'Invalid expense status.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('expenses').update({ status }).eq('id', id).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Expense was not updated. Check the record and database permissions.' };
  revalidateFinance();
  return { error: null };
}

export async function updatePurchaseOrderStatus(id: string, status: string) {
  if (!id || !validPOStatus(status)) return { error: 'Invalid purchase order status.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('purchase_orders').update({ status }).eq('id', id).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Purchase order was not updated. Check the record and database permissions.' };
  revalidateFinance();
  return { error: null };
}

export async function updateQuotationStatus(id: string, status: string) {
  if (!id || !validQuoteStatus(status)) return { error: 'Invalid quotation status.' };
  const supabase = await createClient();
  const { data, error } = await supabase.from('quotations').update({ status }).eq('id', id).select('id').maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Quotation was not updated. Check the record and database permissions.' };
  revalidateFinance();
  return { error: null };
}

async function nextInvoiceNo(supabase: Awaited<ReturnType<typeof createClient>>, companyId: string) {
  const { data } = await supabase.from('invoices').select('invoice_no').eq('company_id', companyId);
  let maxNum = 400;
  for (const row of data ?? []) {
    const match = String(row.invoice_no ?? '').match(/(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  return `INV-${String(maxNum + 1).padStart(5, '0')}`;
}

export async function createInvoice(formData: FormData) {
  const supabase = await createClient();
  const customer_name = String(formData.get('customer_name') ?? '').trim();
  const amountRaw = String(formData.get('amount') ?? '').trim();
  const amount = amountRaw ? Number(amountRaw) : 0;
  const invoice_date = String(formData.get('invoice_date') ?? '').trim();
  const status = String(formData.get('status') ?? 'Pending');

  if (!customer_name || !invoice_date) return { error: 'Customer and date are required.' };
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Invoice subtotal must be greater than zero.' };
  if (!validInvoiceStatus(status)) return { error: 'Invalid invoice status.' };

  // Tax is calculated using authorized workspace preferences.
  const { data: verified, error: verificationError } =
    await supabase.rpc('jaad_admin_session_is_verified');

  if (verificationError || verified !== true) {
    return { error: 'Verified workspace session required.' };
  }

  const { data: preferences, error: preferencesError } =
    await supabase.rpc('jaad_internal_read_workspace_preferences');

  if (preferencesError ||
      !Array.isArray(preferences) ||
      preferences.length !== 1) {
    return { error: 'Unable to load workspace financial settings.' };
  }

  const settings = preferences[0];
  const taxRate = settings.tax_rate == null ? NaN : Number(settings.tax_rate);
  const defaultCurrency = String(settings.currency).toUpperCase();
  const currency = String(defaultCurrency).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { error: "Invalid invoice currency." };

  if (!Number.isFinite(taxRate) ||
      taxRate < 0 ||
      taxRate > 100 ||
      !/^[A-Z]{3}$/.test(currency) ||
      typeof settings.company_id !== 'string') {
    return { error: 'Invalid workspace financial settings.' };
  }

  const tax_amount =
    Math.round(amount * taxRate) / 100;
  const total_amount = Math.round((amount + tax_amount) * 100) / 100;
  const invoice_no = await nextInvoiceNo(supabase, settings.company_id);

  const { error } = await supabase.from('invoices').insert({
    invoice_no,
    customer_name,
    amount,
    invoice_date,
    status,
    tax_rate: taxRate,
    company_id: settings.company_id,
    currency: currency,
    tax_amount,
    total_amount,
  });

  if (error) return { error: error.message };
  revalidateFinance();
  return { error: null };
}

export async function createExpense(formData: FormData) {
  const supabase = await createClient();
  const category = String(formData.get('category') ?? '').trim();
  const vendor = String(formData.get('vendor') ?? '').trim();
  const amountRaw = String(formData.get('amount') ?? '').trim();
  const amount = amountRaw ? Number(amountRaw) : 0;
  const expense_date = String(formData.get('expense_date') ?? '').trim();
  const status = String(formData.get('status') ?? 'Unpaid');

  if (!category || !vendor || !expense_date) return { error: 'Category, vendor, and date are required.' };
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Expense amount must be greater than zero.' };
  if (!validExpenseStatus(status)) return { error: 'Invalid expense status.' };

  const money = await readFinanceCurrency(supabase);
  if (!money) {
    return { error: 'Unable to load authorized workspace currency.' };
  }

  const { error } = await supabase.from('expenses').insert({ category, vendor, amount, expense_date, status, ...money });
  if (error) return { error: error.message };
  revalidateFinance();
  return { error: null };
}

export async function createPayrollEntry(formData: FormData) {
  const supabase = await createClient();
  const name = String(formData.get('name') ?? '').trim();
  const role_title = String(formData.get('role_title') ?? '').trim();
  const grossRaw = String(formData.get('gross_pay') ?? '').trim();
  const gross_pay = grossRaw ? Number(grossRaw) : 0;
  const deductionsRaw = String(formData.get('deductions') ?? '').trim();
  const deductions = deductionsRaw ? Number(deductionsRaw) : 0;

  if (!name || !role_title) return { error: 'Name and role are required.' };
  if (!Number.isFinite(gross_pay) || gross_pay < 0) return { error: 'Gross pay is invalid.' };
  if (!Number.isFinite(deductions) || deductions < 0 || deductions > gross_pay) return { error: 'Deductions are invalid.' };

  const money = await readFinanceCurrency(supabase);

  if (!money) {
    return { error: 'Unable to load authorized workspace currency.' };
  }

  const { error } = await supabase.from('employees').insert({ name, role_title, gross_pay, deductions, ...money });
  if (error) return { error: error.message };
  revalidateFinance();
  return { error: null };
}

async function nextPurchaseOrderNo(supabase: Awaited<ReturnType<typeof createClient>>) {
  // Do not depend on created_at: older JAAD purchase-order tables may not have it.
  const { data, error } = await supabase.from('purchase_orders').select('po_no');
  if (error) throw new Error(`Could not read purchase-order history: ${error.message}`);

  let maxNum = 100;
  for (const row of data ?? []) {
    const match = String(row.po_no ?? '').match(/(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  return `PO-${String(maxNum + 1).padStart(4, '0')}`;
}

export async function createPurchaseOrder(formData: FormData) {
  const supabase = await createClient();
  const supplier = String(formData.get('supplier') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim() || null;
  const totalRaw = String(formData.get('total') ?? '').trim();
  const total = totalRaw ? Number(totalRaw) : 0;
  const order_date = String(formData.get('order_date') ?? '').trim();
  const status = String(formData.get('status') ?? 'Pending');

  if (!supplier || !order_date) return { error: 'Supplier and date are required.' };
  if (!Number.isFinite(total) || total < 0) return { error: 'Purchase order total is invalid.' };
  if (!validPOStatus(status)) return { error: 'Invalid purchase order status.' };

  let po_no: string;
  try {
    po_no = await nextPurchaseOrderNo(supabase);
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not generate purchase-order number.' };
  }

  // Write the current Finance fields and the original JAAD field aliases together.
  // This keeps new records visible to both the current history table and older data.
  const settings = await loadInternalMoney(supabase);
  const money = {currency: settings.currency, company_id: settings.companyId};
  const taxRate = settings.taxRate;
  if (!money) {
    return { error: 'Unable to load authorized workspace currency.' };
  }

  const payload = {
    tax_rate: taxRate, tax_amount: Math.round(total * taxRate) / 100, total_amount: Math.round((total + Math.round(total * taxRate) / 100) * 100) / 100,
    ...money,
    po_no,
    supplier,
    description,
    items_description: description,
    total,
    order_date,
    po_date: order_date,
    status,
  };

  const { data, error } = await supabase
    .from('purchase_orders')
    .insert(payload)
    .select('id, po_no, supplier, total, order_date, status')
    .single();

  if (error) {
    return { error: `Purchase order was not saved: ${error.message}` };
  }

  if (!data?.id) {
    return { error: 'Purchase order was not saved: no record was returned by the database.' };
  }

  revalidateFinance();
  return { error: null, purchaseOrder: data };
}

async function nextQuotationRef(supabase: Awaited<ReturnType<typeof createClient>>) {
  const { data } = await supabase.from('quotations').select('ref');
  let maxNum = 1000;
  for (const row of data ?? []) {
    const match = String(row.ref ?? '').match(/(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  return `QUO-${maxNum + 1}`;
}

export async function createQuotation(formData: FormData) {
  const supabase = await createClient();
  const customer_name = String(formData.get('customer_name') ?? '').trim();
  const route = String(formData.get('route') ?? '').trim() || null;
  const amountRaw = String(formData.get('amount') ?? '').trim();
  const amount = amountRaw ? Number(amountRaw) : 0;
  const quote_date = String(formData.get('quote_date') ?? '').trim();
  const status = String(formData.get('status') ?? 'Pending');

  if (!customer_name || !quote_date) return { error: 'Customer and date are required.' };
  if (!Number.isFinite(amount) || amount < 0) return { error: 'Quotation amount is invalid.' };
  if (!validQuoteStatus(status)) return { error: 'Invalid quotation status.' };

  const ref = await nextQuotationRef(supabase);
  const settings = await loadInternalMoney(supabase);
  const money = {currency: settings.currency, company_id: settings.companyId};
  const taxRate = settings.taxRate;
  if (!money) {
    return { error: 'Unable to load authorized workspace currency.' };
  }

  const { error } = await supabase.from('quotations').insert({ tax_rate: taxRate, tax_amount: Math.round(amount * taxRate) / 100, total_amount: Math.round((amount + Math.round(amount * taxRate) / 100) * 100) / 100, ref, customer_name, route, amount, quote_date, status, ...money });
  if (error) return { error: error.message };
  revalidateFinance();
  return { error: null };
}

export async function loadEditableInvoice(invoiceNo: string) {
  try {
      const supabase = await createClient();
  const money = await loadInternalMoney(supabase);
  const companyId = money.companyId;
  if (!companyId) throw new Error('Active company membership required.');

    const { data: invoice, error } = await supabase
      .from('invoices')
      .select('id, invoice_no, company_id, status, posted, currency, tax_rate, amount, tax_amount, total_amount')
      .eq('company_id', companyId)
      .eq('invoice_no', invoiceNo)
      .single();

    if (error || !invoice) {
      return { error: 'Invoice unavailable.', invoice: null, items: [], version: null };
    }

    if (invoice.posted || String(invoice.status).toLowerCase() === 'paid') {
      return { error: 'Paid or posted invoices cannot be edited.', invoice: null, items: [], version: null };
    }

    const versionArgs = {
      p_invoice_id: invoice.id,
      p_company_id: companyId
    };

    const { data: before, error: beforeError } =
      await supabase.rpc('jaad_invoice_edit_version', versionArgs);

    if (beforeError || !before) {
      return { error: 'Unable to verify invoice version.', invoice: null, items: [], version: null };
    }

    const { data: freshInvoice, error: freshError } = await supabase
      .from('invoices')
      .select('id, invoice_no, company_id, status, posted, currency, tax_rate, amount, tax_amount, total_amount')
      .eq('id', invoice.id)
      .eq('company_id', companyId)
      .single();

    if (freshError || !freshInvoice || freshInvoice.posted ||
        String(freshInvoice.status).toLowerCase() === 'paid') {
      return { error: 'Invoice is no longer editable.', invoice: null, items: [], version: null };
    }

    const { data: items, error: itemError } = await supabase
      .from('invoice_items')
      .select('id, description, quantity, unit_price, amount, line_position')
      .eq('invoice_id', invoice.id)
      .eq('company_id', companyId)
      .order('line_position', { ascending: true })
      .order('id', { ascending: true });

    const { data: after, error: afterError } =
      await supabase.rpc('jaad_invoice_edit_version', versionArgs);

    if (itemError || afterError || before !== after) {
      return { error: 'Invoice changed. Please reopen it.', invoice: null, items: [], version: null };
    }

    if (!items?.length) {
      return { error: 'Invoice items require reconciliation before editing.', invoice: null, items: [], version: null };
    }

    return {
      error: null,
      invoice: freshInvoice,
      items,
      version: String(after)
    };

  } catch {
    return { error: 'Unable to access invoice.', invoice: null, items: [], version: null };
  }
}

export async function saveEditableInvoice(
  invoiceId: string,
  expectedVersion: string,
  items: Array<{
    description: string;
    quantity: number;
    unit_price: number;
  }>
) {
  try {
      const supabase = await createClient();
  const money = await loadInternalMoney(supabase);
  const companyId = money.companyId;
  if (!companyId) throw new Error('Active company membership required.');

    if (
      !invoiceId ||
      !expectedVersion ||
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > 1000
    ) {
      return { error: 'Invalid invoice details.', result: null };
    }

    const { data, error } = await supabase.rpc(
      'jaad_edit_invoice',
      {
        p_invoice_id: invoiceId,
        p_company_id: companyId,
        p_items: items,
        p_expected_version: expectedVersion
      }
    );

    if (error || !data) {
      return {
        error: error?.message ?? 'Unable to save invoice.',
        result: null
      };
    }

    revalidateFinance();

    return { error: null, result: data };

  } catch {
    return { error: 'Unable to update invoice.', result: null };
  }
}


export async function loadInvoiceDocumentLines(invoiceNo: string) {
  try {
    const supabase = await createClient();
    const money = await loadInternalMoney(supabase);
    const companyId = money.companyId;

    if (!companyId || !invoiceNo) {
      return { error: 'Invoice access unavailable.', items: [] };
    }

    const { data: invoice, error: invoiceError } = await supabase
      .from('invoices')
      .select('id,currency')
      .eq('invoice_no', invoiceNo)
      .eq('company_id', companyId)
      .maybeSingle();

    if (invoiceError || !invoice) {
      return { error: 'Invoice unavailable.', items: [] };
    }

    const { data: items, error } = await supabase
      .from('invoice_items')
      .select('description,quantity,unit_price,amount')
      .eq('invoice_id', invoice.id)
      .eq('company_id', companyId)
      .order('line_position', { ascending: true, nullsFirst: false })
      .order('id');

    if (error) {
      return { error: 'Invoice items unavailable.', items: [] };
    }

    return { error: null, items: items ?? [], currency: invoice.currency };
  } catch {
    return { error: 'Invoice document unavailable.', items: [] };
  }
}