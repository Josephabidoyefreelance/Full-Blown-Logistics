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
