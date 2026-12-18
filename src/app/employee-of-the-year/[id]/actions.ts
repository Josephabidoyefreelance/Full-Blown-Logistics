'use server';

import { createServiceRoleClient } from '@/lib/admin-security';

export async function submitRating(
  employeeId: string,
  scores: number[],
  reason: string
) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employeeId) ||
    !Array.isArray(scores) ||
    scores.length !== 6 ||
    scores.some(n => !Number.isInteger(n) || n < 1 || n > 5) ||
    typeof reason !== 'string' ||
    reason.trim().length < 10 ||
    reason.trim().length > 2000
  ) {
    return { error: 'Complete all ratings and provide your reason.' };
  }

  const db = createServiceRoleClient();

  const { data: publication, error: publicationError } = await db
    .from('employees')
    .select('id')
    .eq('id', employeeId)
    .eq('recognition_public_enabled', true)
    .ilike('status', 'active')
    .maybeSingle();

  if (publicationError || !publication) {
    return { error: 'Employee unavailable for public rating.' };
  }
  const { data: employee } = await db
    .from('employee_recognition_public')
    .select('id')
    .eq('id', employeeId)
    .maybeSingle();

  if (!employee) return { error: 'Employee unavailable.' };

  const { error } = await db.rpc('jaad_submit_employee_rating', {
    p_employee_id: employeeId,
    p_appearance: scores[0],
    p_behavior: scores[1],
    p_communication: scores[2],
    p_teamwork: scores[3],
    p_reliability: scores[4],
    p_leadership: scores[5],
    p_rating_reason: reason.trim()
  });

  return {
    error: error ? 'Unable to submit rating. Please try again.' : null
  };
}