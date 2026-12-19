'use server';

import { createClient } from '@/lib/supabase/server';
import { safeLetterHtml } from '@/lib/safe-letter-html';
import { revalidatePath } from 'next/cache';

const PORTAL = 'customer';

export async function savePersistentLetter(input: {
  employeeId: string;
  letterType: string;
  body: string;
  heading: string;
  signature: string;
  headerColor: string;
}) {
  if (
    !input ||
    typeof input.employeeId !== 'string' ||
    typeof input.body !== 'string' ||
    typeof input.heading !== 'string' ||
    typeof input.signature !== 'string' ||
    typeof input.headerColor !== 'string' ||
    typeof input.letterType !== 'string' ||
    input.body.length > 100000 ||
    input.heading.length > 500 ||
    input.signature.length > 524288
  ) {
    return { error: 'Invalid letter information.' };
  }

  if (
    input.signature &&
    !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(input.signature)
  ) {
    return { error: 'Invalid signature.' };
  }

  if (!/^#[0-9a-fA-F]{6}$/.test(input.headerColor)) {
    return { error: 'Invalid header colour.' };
  }

  const s = await createClient();

  const { data: { user }, error: authError } =
    await s.auth.getUser();

  if (authError || !user) {
    return { error: 'Your session has expired. Sign in again.' };
  }

  const { data: verified, error: verificationError } =
    await s.rpc('jaad_customer_session_is_verified');

  if (verificationError || verified !== true) {
    return { error: 'A verified HR session is required.' };
  }

  const { data: permitted, error: permissionError } =
    await s.rpc('jaad_can_manage_employee_letters', {
      p_employee_id: input.employeeId,
      p_portal: PORTAL
    });

  if (permissionError || permitted !== true) {
    return { error: 'You do not have permission to manage letters for this employee.' };
  }

  const { data, error } = await s.rpc(
    'jaad_save_employee_letter',
    {
      p_employee_id: input.employeeId,
      p_portal: PORTAL,
      p_letter_type: input.letterType,
      p_body: safeLetterHtml(input.body),
      p_heading: safeLetterHtml(input.heading),
      p_signature: input.signature || null,
      p_header_color: input.headerColor
    }
  );

  if (error || data !== true) {
    console.error('[JAAD HR letter save]', {
      portal: PORTAL,
      code: error?.code ?? 'UNCONFIRMED_WRITE'
    });

    if (error?.code === '42501') {
      return { error: 'HR authorization was denied.' };
    }

    if (error?.code === '23503') {
      return { error: 'The employee or signing profile is unavailable.' };
    }

    if (error?.code === '23514' || error?.code === '22023') {
      return { error: 'Letter information failed database validation.' };
    }
    return { error: 'Unable to save letter. Check your HR permissions and letter content.' };
  }

  revalidatePath('/customer/dashboard/workspace/hr');
  return { error: null };
}

export async function loadPersistentLetters(
  employeeId: string,
  page: number = 0
) {
  if (
    typeof employeeId !== 'string' ||
    !Number.isInteger(page) ||
    page < 0 ||
    page > 10000
  ) {
    return { error: 'Invalid request.', rows: [] };
  }

  const s = await createClient();

  const { data, error } = await s.rpc(
    'jaad_get_saved_employee_letters',
    {
      p_employee_id: employeeId,
      p_portal: PORTAL,
      p_page: page
    }
  );

  if (error || !Array.isArray(data)) {
    console.error('[JAAD HR letter retrieval]', {
      portal: PORTAL,
      code: error?.code ?? 'INVALID_RESPONSE'
    });
    return { error: 'Unable to retrieve saved letters.', rows: [] };
  }

  return {
    error: null,
    rows: data.map(row => ({
      id: String(row.id),
      employee_id: String(row.employee_id),
      letter_type: String(row.letter_type),
      body: safeLetterHtml(String(row.body || '')),
      letter_heading: safeLetterHtml(String(row.letter_heading || row.letter_type)),
      signature_data:
        typeof row.signature_data === 'string' &&
        row.signature_data.length <= 524288 &&
        /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(row.signature_data)
          ? row.signature_data : '',
      header_color:
        /^#[0-9a-fA-F]{6}$/.test(row.header_color || '')
          ? row.header_color : '#000000',
      created_at: String(row.created_at || '')
    }))
  };
}