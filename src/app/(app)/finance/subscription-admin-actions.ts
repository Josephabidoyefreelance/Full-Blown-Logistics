'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminContext } from '@/lib/admin-security';
import { createClient } from '@/lib/supabase/server';

export async function activateSubscription(input: {
  companyId: string;
  plan: string;
  duration: number;
  unit: string;
  reason: string;
}) {
  const authorization = await requireAdminContext(['Super Admin']);

  if (!authorization.ok) {
    return { ok: false, message: 'Verified Super Admin access required.' };
  }

  const limits: Record<string, number> = {
    hours: 87600,
    days: 3650,
    weeks: 520,
    months: 120,
    years: 10,
  };

  if (
    !input ||
    typeof input.companyId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.companyId) ||
    !['basic', 'standard', 'premium'].includes(input.plan) ||
    !Object.prototype.hasOwnProperty.call(limits, input.unit) ||
    !Number.isSafeInteger(input.duration) ||
    input.duration < 1 ||
    input.duration > limits[input.unit] ||
    typeof input.reason !== 'string' ||
    input.reason.trim().length < 3 ||
    input.reason.trim().length > 1000
  ) {
    return { ok: false, message: 'Invalid activation details.' };
  }

  const db = await createClient();

  const { data, error } = await db.rpc(
    'jaad_admin_manual_subscription',
    {
      p_company_id: input.companyId,
      p_plan: input.plan,
      p_duration: input.duration,
      p_unit: input.unit,
      p_reason: input.reason.trim(),
    }
  );

  if (error || !data || data.success !== true) {
    console.error('[JAAD_MANUAL_ACTIVATION]', error?.code);
    return {
      ok: false,
      message: 'Activation failed. No successful grant was confirmed.',
    };
  }

  revalidatePath('/finance');

  return {
    ok: true,
    message: 'Complimentary subscription activated successfully.',
  };
}


export async function deactivateSubscription(input: {
  companyId: string;
  reason: string;
}) {
  const authorization = await requireAdminContext(['Super Admin']);

  if (!authorization.ok) {
    return {
      ok: false,
      message: 'Verified Super Admin access required.',
    };
  }

  if (
    !input ||
    typeof input.companyId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.companyId) ||
    typeof input.reason !== 'string' ||
    input.reason.trim().length < 3 ||
    input.reason.trim().length > 1000
  ) {
    return { ok: false, message: 'Invalid deactivation details.' };
  }

  const db = await createClient();

  const { data, error } = await db.rpc(
    'jaad_admin_deactivate_subscription',
    {
      p_company_id: input.companyId,
      p_reason: input.reason.trim(),
    }
  );

  if (error || !data || data.success !== true) {
    console.error('[JAAD_MANUAL_DEACTIVATION]', error?.code);
    return {
      ok: false,
      message: 'Deactivation could not be confirmed.',
    };
  }

  revalidatePath('/finance');

  return {
    ok: true,
    message: 'Subscription deactivated successfully.',
  };
}

export async function setCustomerAccountBan(input: { userId: string; banned: boolean; reason: string }) {
  const authorization = await requireAdminContext(['Super Admin']);
  if (!authorization.ok) return { ok: false, message: 'Verified Super Admin required.' };
  if (!input || typeof input.userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.userId) || typeof input.banned !== 'boolean' || typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.trim().length > 1000) return { ok: false, message: 'Invalid account or reason.' };
  const db = await createClient();
  const { data, error } = await db.rpc('jaad_admin_set_customer_ban', { p_user_id: input.userId, p_banned: input.banned, p_reason: input.reason.trim() });
  if (error || data?.success !== true || data?.user_id !== input.userId.toLowerCase() || data?.banned !== input.banned) {
    console.error('[JAAD_CUSTOMER_BAN]', error?.code);
    return { ok: false, message: 'Account change could not be confirmed.' };
  }
  revalidatePath('/finance');
  return { ok: true, message: input.banned ? 'Customer account banned.' : 'Customer account unbanned. Fresh verification required.' };
}

export async function resumeSubscription(input: {
  companyId: string;
  reason: string;
}) {
  const authorization = await requireAdminContext(['Super Admin']);

  if (!authorization.ok) {
    return { ok: false, message: 'Verified Super Admin access required.' };
  }

  if (
    !input ||
    typeof input.companyId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.companyId) ||
    typeof input.reason !== 'string' ||
    input.reason.trim().length < 3 ||
    input.reason.trim().length > 1000
  ) {
    return { ok: false, message: 'Invalid resumption details.' };
  }

  const db = await createClient();

  const { data, error } = await db.rpc(
    'jaad_admin_resume_subscription',
    {
      p_company_id: input.companyId,
      p_reason: input.reason.trim(),
    }
  );

  if (
    error ||
    data?.success !== true ||
    data?.company_id !== input.companyId.toLowerCase() ||
    data?.admin_suspended !== false
  ) {
    console.error('[JAAD_SUBSCRIPTION_RESUMPTION]', error?.code);
    return { ok: false, message: 'Subscription resumption could not be confirmed.' };
  }

  revalidatePath('/finance');
  revalidatePath('/erp/finance');

  return {
    ok: true,
    message: 'Administrative suspension removed. Existing package and expiry date are unchanged. Expired subscriptions still require renewal.',
  };
}
