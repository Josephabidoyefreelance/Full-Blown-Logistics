'use server';

import { createClient } from '@/lib/supabase/server';

export async function loadLeaveEmployees() {
  const s = await createClient();
  const {data:{user}} = await s.auth.getUser();

  if (!user) {
    return {employees:[],error:'Authentication required.'};
  }

  const {data,error} = await s
    .from('employees')
    .select('id,name,employee_id,company_id')
    .ilike('status','active')
    .order('name')
    .limit(1000);

  if (error) {
    return {employees:[],error:'Unable to load employees.'};
  }

  const employees = [];
  const companies = new Map<string,boolean>();

  for (const employee of data ?? []) {
    if (!employee.company_id) continue;

    if (!companies.has(employee.company_id)) {
      const {data:allowed,error:denied} = await s.rpc(
        'jaad_can_manage_employee_letters',
        {
          p_employee_id:employee.id,
          p_portal:'internal'
        }
      );

      companies.set(
        employee.company_id,
        !denied && allowed === true
      );
    }

    if (companies.get(employee.company_id)) {
      employees.push({
        id:employee.id,
        name:employee.name,
        employee_id:employee.employee_id
      });
    }
  }

  return {employees,error:null};
}