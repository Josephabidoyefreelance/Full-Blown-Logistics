'use server';

import {createClient} from '@/lib/supabase/server';
import {revalidatePath} from 'next/cache';
import { requireCustomerModule } from '@/lib/customer-tenant';

export async function submitEmployeeLeave(fd:FormData){
  const access = await requireCustomerModule('hr');
  if (!access.ok) return {error:'Customer HR access required.'};
  const company = access.context.companyId;

  const s = await createClient();
  const {data:{user}} = await s.auth.getUser();

  if(!user?.email)
    return {error:'Please sign in.'};

  const employee_id = String(fd.get('employee_id') || '').trim();

  const leave_type = String(fd.get('leave_type') || '')
    .trim().replace(/ Leave$/i,'');

  const from_date = String(fd.get('from_date') || '').trim();
  const to_date = String(fd.get('to_date') || '').trim();
  const reason = String(fd.get('reason') || '').trim() || null;

  const allowed = [
    'Annual','Sick','Casual',
    'Maternity','Paternity','Unpaid'
  ];

  if(!employee_id || !allowed.includes(leave_type))
    return {error:'Select a valid employee and leave type.'};

  const validDate = (value:string) => {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0,10) === value;
  };

  if(!validDate(from_date) ||
     !validDate(to_date) ||
     from_date > to_date)
    return {error:'Select a valid leave date range.'};

  const {data:employee,error:employeeError} = await s
    .from('employees')
    .select('id,name,status')
    .eq('id',employee_id)
    .eq('company_id',company)
    .eq('email',user.email)
    .maybeSingle();

  if(employeeError || !employee)
    return {error:'Employee account is not linked to this record.'};

  if(!['Active','On Leave'].includes(employee.status))
    return {error:'Employee is not eligible to request leave.'};

  const {error} = await s.from('leave_requests').insert({
    company_id:company,
    employee_id:employee.id,
    employee_name:employee.name,
    leave_type,
    from_date,
    to_date,
    status:'Awaiting Approval',
    reason
  });

  if(error) return {error:error.message};

  revalidatePath('/customer/dashboard/workspace/hr');
  revalidatePath('/customer/dashboard/workspace/hr/employee-portal');

  return {error:null};
}