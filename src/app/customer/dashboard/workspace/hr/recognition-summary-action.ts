'use server';

import { createClient } from '@/lib/supabase/server';

export async function getRecognitionSummary(employeeId: string) {
  if (
    typeof employeeId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employeeId)
  ) {
    return { error: 'Invalid employee.', summary: null };
  }

  const db = await createClient();

  const { data, error } = await db.rpc(
    'jaad_employee_recognition_summary',
    { p_employee_id: employeeId }
  );

  if (error || !data) {
    return { error: 'Rating summary unavailable.', summary: null };
  }

  return { error: null, summary: data };
}