'use server';
import { requireCustomerModule } from '@/lib/customer-tenant';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';

export async function setRecognitionPublication(
  employeeId: string,
  enabled: boolean
) {
  if (
    typeof employeeId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employeeId) ||
    typeof enabled !== 'boolean'
  ) {
    return { error: 'Invalid publication request.' };
  }

  const db = await createClient();

  const access = await requireCustomerModule('hr');
  if (!access.ok) return {error:'Customer HR access required.'};
  const company = access.context.companyId;
  const {data:employee,error:employeeError} = await db
    .from('employees')
    .select('id')
    .eq('id',employeeId)
    .eq('company_id',company)
    .maybeSingle();

  if(employeeError || !employee)
    return {error:'Employee unavailable or access denied.'};
  const { data, error } = await db.rpc(
    'jaad_set_employee_recognition_public',
    {
      p_employee_id: employeeId,
      p_enabled: enabled
    }
  );

  if (error || data !== enabled) {
    return { error: 'Publication update denied or unavailable.' };
  }

  revalidatePath('/hr');
  revalidatePath('/erp/hr');
  revalidatePath('/customer/dashboard/workspace/hr');
  revalidatePath(`/employee-of-the-year/${employeeId}`);

  return { error: null };
}

export async function getRecognitionHistory(
  employeeId: string,
  page: number = 0
) {
  if (
    typeof employeeId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employeeId) ||
    !Number.isSafeInteger(page) ||
    page < 0 || page > 10000
  ) {
    return { error: 'Invalid request.', rows: [], count: 0 };
  }

  const db = await createClient();

  const access = await requireCustomerModule('hr');
  if (!access.ok) return {error:'Customer HR access required.',rows:[],count:0};
  const company = access.context.companyId;
  const { data: { user } } = await db.auth.getUser();

  if (!user) {
    return { error: 'Authentication required.', rows: [], count: 0 };
  }

  const { data: employee, error: employeeError } = await db
    .from('employees')
    .select('id')
    .eq('id', employeeId)
    .eq('company_id',company)
    .maybeSingle();

  if (employeeError || !employee) {
    return { error: 'Employee unavailable.', rows: [], count: 0 };
  }

  const { data, error, count } = await db
    .from('employee_year_votes')
    .select(
      'id,appearance,behavior,communication,teamwork,reliability,leadership,total_score,rating_reason,created_at',
      { count: 'exact' }
    )
    .eq('employee_id', employeeId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(page * 25, page * 25 + 24);

  if (error) {
    return { error: 'Unable to retrieve ratings.', rows: [], count: 0 };
  }

  return {
    error: null,
    rows: data ?? [],
    count: count ?? 0
  };
}
