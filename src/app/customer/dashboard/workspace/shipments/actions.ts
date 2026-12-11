'use server';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { loadWorkspaceMoney } from '@/lib/customer-workspace-money';


// Explicit selected tenant plus subscription AND staff role checks.
// Never infer customer workspace access from the JAAD administrator profile.
async function shipmentCompanyId(_db: Awaited<ReturnType<typeof createClient>>): Promise<string | null> {
  const access = await requireCustomerModule('shipments');
  return access.ok ? access.context.companyId : null;
}

function revalidateShipmentViews() {
  revalidatePath('/customer/dashboard/workspace/shipments');
  revalidatePath('/customer/dashboard/workspace');
  revalidatePath('/customer/dashboard/workspace/finance');
}

export async function createBooking(formData: FormData) {
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);
  if (!companyId) return { error: "Active company membership required." };

  const customerName = String(formData.get('customer_name'));
  const origin = String(formData.get('origin'));
  const destination = String(formData.get('destination'));
  const type = String(formData.get('type'));
  const pickupDate = String(formData.get('pickup_date'));
  const weight = String(formData.get('weight') || '');
  const declaredValue = Number(formData.get('declared_value') || 0);
  const freightRaw = String(formData.get('freight_charge') ?? '').trim();
  const freightCharge = freightRaw === '' ? null : Number(freightRaw);

  if (
    freightCharge !== null &&
    (
      !/^\d{1,12}(\.\d{1,2})?$/.test(freightRaw) ||
      !Number.isFinite(freightCharge) ||
      freightCharge < 0 ||
      freightCharge > 999999999999.99
    )
  ) {
    return { error: 'Enter a valid freight charge with up to two decimal places.' };
  }


  const senderName = String(formData.get('sender_name') || '');
  const senderAddress = String(formData.get('sender_address') || '');
  const senderEmail = String(formData.get('sender_email') || '');
  const senderPhone = String(formData.get('sender_phone') || '');
  const receiverName = String(formData.get('receiver_name') || '');
  const receiverAddress = String(formData.get('receiver_address') || '');
  const receiverPhone = String(formData.get('receiver_phone') || '');
  const vehicleNumber = String(formData.get('vehicle_number') || '');
  const driverName = String(formData.get('driver_name') || '');
  const driverPhone = String(formData.get('driver_phone') || '');
  const checkedBy = String(formData.get('checked_by') || '');
  const dispatchedBy = String(formData.get('dispatched_by') || '');
  const declaredValueCustoms = String(formData.get('declared_value_customs') || '');
  const insuranceAmount = Number(formData.get('insurance_amount') || 0);
  const freightTerms = String(formData.get('freight_terms') || '');

  let cargoItems: {
    description: string;
    quantity: string;
    gross_weight: string;
    unit: string;
    rate_class: string;
    chargeable_weight: string;
  }[] = [];
  try {
    cargoItems = JSON.parse(String(formData.get('cargo_items') || '[]'));
  } catch {
    cargoItems = [];
  }

  const money = await loadWorkspaceMoney(supabase, companyId);
  // tracking_no is intentionally omitted: the bookings_set_tracking_no trigger
  // generates it server-side from pickup_date, so it can never be spoofed by the client.
  const { data: booking, error } = await supabase
    .from('bookings')
    .insert({
      company_id: companyId,
      customer_name: customerName,
      origin,
      destination,
      type,
      pickup_date: pickupDate,
      weight,
      currency: money.currency,
      declared_value: declaredValue,
      freight_charge: freightCharge,
      sender_name: senderName,
      sender_address: senderAddress,
      sender_email: senderEmail,
      sender_phone: senderPhone,
      receiver_name: receiverName,
      receiver_address: receiverAddress,
      receiver_phone: receiverPhone,
      vehicle_number: vehicleNumber,
      driver_name: driverName,
      driver_phone: driverPhone,
      checked_by: checkedBy,
      dispatched_by: dispatchedBy,
      declared_value_customs: declaredValueCustoms,
      insurance_amount: insuranceAmount,
      freight_terms: freightTerms,
    })
    .select('id')
    .single();

  if (error || !booking) {
    return { error: error?.message ?? 'Could not create booking' };
  }

  if (cargoItems.length > 0) {
    const rows = cargoItems
      .filter((it) => it.description?.trim())
      .map((it) => ({
        company_id: companyId,
        booking_id: booking.id,
        description: it.description,
        quantity: it.quantity,
        gross_weight: it.gross_weight,
        unit: it.unit,
        rate_class: it.rate_class,
        chargeable_weight: it.chargeable_weight,
      }));

    if (rows.length > 0) {
      const { error: itemsError } = await supabase.from('booking_cargo_items').insert(rows);
      if (itemsError) {
        return { error: itemsError.message };
      }
    }
  }

  revalidateShipmentViews();
  return { error: null };
}

export async function updateBookingStatus(id: string, status: string) {
  const allowed = ['Pending', 'Assigned', 'In Transit', 'Delivered', 'Exception', 'Cancelled'];
  if (!id || !allowed.includes(status)) return { error: 'Invalid shipment status.' };
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);
  if (!companyId) return { error: "Active company membership required." };
  const { data, error } = await supabase
    .from('bookings')
    .update({ status })
    .eq('company_id', companyId)
    .eq('id', id)
    .select('id, status')
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Shipment was not updated. Check the shipment and database permissions.' };
  revalidateShipmentViews();
  return { error: null };
}

export async function generateInvoiceForBooking(bookingId: string, exchangeRate?: string, targetCurrency?: string) {

  const financeAccess = await requireCustomerModule('finance');
  if (!financeAccess.ok) {
    return {
      error: 'This subscription does not include invoicing.',
      invoiceId: null
    };
  }
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);

  if (!companyId) {
    return {
      error: 'Active company membership required.',
      invoiceId: null
    };
  }


  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('currency, freight_charge')
    .eq('id', bookingId)
    .eq('company_id', companyId)
    .single();

  if (bookingError || !booking) {
    return {
      error: 'Shipment is unavailable.',
      invoiceId: null
    };
  }

  const { data: existing, error: existingError } = await supabase
    .from('invoices')
    .select('id')
    .eq('linked_booking_id', bookingId)
    .eq('company_id', companyId)
    .limit(1);

  if (existingError) {
    return {
      error: 'Unable to check existing invoices.',
      invoiceId: null
    };
  }

  const { data: settings, error: settingsError } = await supabase
    .from('company_workspace_settings')
    .select('currency')
    .eq('company_id', companyId)
    .single();

  if (settingsError || !settings) {
    return {
      error: 'Workspace currency is unavailable.',
      invoiceId: null
    };
  }

  const sourceCurrency = String(booking.currency ?? '').trim().toUpperCase();
  const workspaceCurrency = String(settings.currency ?? '').trim().toUpperCase();

  if (
    !/^[A-Z]{3}$/.test(sourceCurrency) ||
    !/^[A-Z]{3}$/.test(workspaceCurrency)
  ) {
    return {
      error: 'Invalid shipment or workspace currency.',
      invoiceId: null
    };
  }

  const alreadyInvoiced = Boolean(existing?.length);

  if (
    !alreadyInvoiced &&
    (!Number.isFinite(Number(booking.freight_charge)) ||
      Number(booking.freight_charge) <= 0)
  ) {
    return {
      error: 'Enter and save a valid freight charge first.',
      invoiceId: null
    };
  }

  if (
    !alreadyInvoiced &&
    sourceCurrency !== workspaceCurrency &&
    exchangeRate === undefined
  ) {
    return {
      error: null,
      invoiceId: null,
      fxRequired: true as const,
      sourceCurrency,
      targetCurrency: workspaceCurrency
    };
  }

  if (
    !alreadyInvoiced &&
    targetCurrency !== undefined &&
    targetCurrency !== workspaceCurrency
  ) {
    return {
      error: 'Workspace currency changed. Refresh and retry.',
      invoiceId: null
    };
  }

  const rate = sourceCurrency === workspaceCurrency || alreadyInvoiced
    ? '1'
    : String(exchangeRate ?? '').trim();

  if (
    !/^\d{1,10}(\.\d{1,12})?$/.test(rate) ||
    !Number.isFinite(Number(rate)) ||
    Number(rate) <= 0 ||
    Number(rate) > 1000000000
  ) {
    return {
      error: 'Enter a valid positive exchange rate.',
      invoiceId: null
    };
  }

  const { data, error } = await supabase.rpc(
    'jaad_generate_shipment_invoice_fx',
    {
      p_booking_id: bookingId,
      p_company_id: companyId,
      p_exchange_rate: rate,
      p_target_currency: workspaceCurrency
    }
  );

  if (error || !data) {
    return {
      error: error?.message ?? 'Unable to generate invoice.',
      invoiceId: null
    };
  }

  revalidateShipmentViews();
  revalidatePath('/customer/dashboard/workspace/finance');

  return {
    error: null,
    invoiceId: data as string
  };
}

export async function createManifest(formData: FormData) {
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);
  if (!companyId) return { error: "Active company membership required." };

  const driverName = String(formData.get('driver_name') || '');
  const vehicleNumber = String(formData.get('vehicle_number') || '');
  const route = String(formData.get('route') || '');
  const manifestDate = String(formData.get('manifest_date') || new Date().toISOString().slice(0, 10));

  let bookingIds: string[] = [];
  try {
    bookingIds = JSON.parse(String(formData.get('booking_ids') || '[]'));
  } catch {
    bookingIds = [];
  }

  if (bookingIds.length === 0) {
    return { error: 'Select at least one shipment to include on this manifest.' };
  }
  if (!Array.isArray(bookingIds) || bookingIds.length > 100 || bookingIds.some(id => typeof id !== 'string')) {
    return { error: 'Invalid shipment selection.' };
  }
  const uniqueIds = [...new Set(bookingIds)];
  const { data: tenantBookings, error: tenantBookingsError } = await supabase.from('bookings')
    .select('id').eq('company_id', companyId).in('id', uniqueIds);
  if (tenantBookingsError || tenantBookings?.length !== uniqueIds.length) {
    return { error: 'One or more shipments do not belong to this company.' };
  }
  bookingIds = uniqueIds;

  const { data: latest } = await supabase
    .from('manifests')
    .select('manifest_no')
    .eq('company_id', companyId)
    .order('manifest_no', { ascending: false })
    .limit(1);

  let nextNum = 1;
  const lastNo = latest?.[0]?.manifest_no;
  if (lastNo) {
    const match = String(lastNo).match(/(\d+)$/);
    if (match) nextNum = parseInt(match[1], 10) + 1;
  }

  const d = new Date(manifestDate);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const manifestNo = `MNF/JAAD/${dd}${mm}/${yyyy}/${String(nextNum).padStart(3, '0')}`;

  const { data: manifest, error } = await supabase
    .from('manifests')
    .insert({
      company_id: companyId,
      manifest_no: manifestNo,
      driver_name: driverName,
      vehicle_number: vehicleNumber,
      route,
      manifest_date: manifestDate,
    })
    .select('id')
    .single();

  if (error || !manifest) {
    return { error: error?.message ?? 'Could not create manifest' };
  }

  const links = bookingIds.map((id) => ({ company_id: companyId, manifest_id: manifest.id, booking_id: id }));
  const { error: linkError } = await supabase.from('manifest_bookings').insert(links);
  if (linkError) {
    return { error: linkError.message };
  }

  revalidateShipmentViews();
  return { error: null };
}

export async function recordProofOfDelivery(formData: FormData) {
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);
  if (!companyId) return { error: "Active company membership required." };

  const bookingId = String(formData.get('booking_id') || '');
  const receivedBy = String(formData.get('received_by') || '');
  const recordedBy = String(formData.get('recorded_by') || '');

  if (!bookingId) {
    return { error: 'Select a shipment.' };
  }
  if (!receivedBy.trim()) {
    return { error: 'Enter who received the shipment.' };
  }

  const { data: tenantBooking } = await supabase.from('bookings').select('id')
    .eq('company_id', companyId).eq('id', bookingId).maybeSingle();
  if (!tenantBooking) return { error: 'Shipment not found in your company.' };

  const { error } = await supabase.from('proof_of_delivery').insert({
    company_id: companyId,
    booking_id: bookingId,
    received_by: receivedBy,
    recorded_by: recordedBy || null,
    status: 'Pending',
  });

  if (error) {
    return { error: error.message };
  }

  revalidateShipmentViews();
  return { error: null };
}

export async function updatePodStatus(id: string, status: string) {
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);
  if (!companyId) return { error: "Active company membership required." };
  const { error } = await supabase.from('proof_of_delivery').update({ status }).eq('company_id', companyId).eq('id', id);
  if (error) return { error: error.message };
  revalidateShipmentViews();
  return { error: null };
}

export async function createReturn(formData: FormData) {
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);
  if (!companyId) return { error: "Active company membership required." };

  const bookingId = String(formData.get('booking_id') || '');
  const reason = String(formData.get('reason') || '');
  const recordedBy = String(formData.get('recorded_by') || '');

  if (!bookingId) {
    return { error: 'Select a shipment.' };
  }
  if (!reason.trim()) {
    return { error: 'Enter a reason for the return.' };
  }

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('tracking_no')
    .eq('company_id', companyId)
    .eq('id', bookingId)
    .single();

  if (bookingError || !booking) {
    return { error: bookingError?.message ?? 'Booking not found' };
  }

  const { error: insertError } = await supabase.from('returns').insert({
    company_id: companyId,
    booking_id: bookingId,
    tracking_no: booking.tracking_no,
    reason,
    status: 'Open',
    recorded_by: recordedBy || null,
  });

  if (insertError) {
    return { error: insertError.message };
  }

  revalidateShipmentViews();
  return { error: null };
}

export async function updateReturnStatus(id: string, status: string) {
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);
  if (!companyId) return { error: "Active company membership required." };
  const { error } = await supabase.from('returns').update({ status }).eq('company_id', companyId).eq('id', id);
  if (error) return { error: error.message };
  revalidateShipmentViews();
  return { error: null };
}

export async function updateShipmentFreight(
  bookingId: string,
  freight: string
) {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(freight)
      || Number(freight) <= 0) {
    return { error: 'Enter a valid positive freight charge.' };
  }

  const access = await requireCustomerModule('finance');
  if (!access.ok) return { error: 'Finance access required.' };
  const supabase = await createClient();
  const companyId = await shipmentCompanyId(supabase);

  if (!companyId) {
    return { error: 'Active company membership required.' };
  }

  const { error } = await supabase.rpc(
    'jaad_update_shipment_freight',
    {
      p_booking_id: bookingId,
      p_company_id: companyId,
      p_freight_charge: Number(freight)
    }
  );

  if (error) return { error: error.message };

  revalidateShipmentViews();
  return { error: null };
}
