import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
};

const CURRENCIES = new Set([
  'NGN','USD','GBP','EUR','CAD','AUD','NZD',
  'GHS','KES','ZAR','INR','AED','XOF','XAF',
  'JPY','CNY','CHF','SGD','BRL','MXN','SAR',
]);

function fail(error: string, status: number) {
  return NextResponse.json({ error }, {
    status, headers: HEADERS,
  });
}

async function authorizedWorkspace() {
  const supabase = await createClient();

  const { data: { user }, error: authError } =
    await supabase.auth.getUser();

  if (authError || !user) return null;

  const { data: verified, error: verificationError } =
    await supabase.rpc('jaad_admin_session_is_verified');

  if (verificationError || verified !== true) return null;

  const { data, error } = await supabase.rpc(
    'jaad_internal_read_workspace_preferences'
  );

  if (error || !Array.isArray(data) || data.length !== 1) {
    return null;
  }

  const settings = data[0];

  if (typeof settings.company_id !== 'string') {
    return null;
  }

  return { supabase, settings };
}

export async function GET() {
  const current = await authorizedWorkspace();

  if (!current) {
    return fail('Verified internal workspace required', 403);
  }

  return NextResponse.json(current.settings, {
    headers: HEADERS,
  });
}

export async function PATCH(request: Request) {
  const current = await authorizedWorkspace();

  if (!current) {
    return fail('Verified internal workspace required', 403);
  }

  if (current.settings.is_owner !== true) {
    return fail('Workspace edit permission required', 403);
  }

  let input: Record<string, unknown>;

  try {
    const parsed = await request.json();

    if (!parsed || typeof parsed !== 'object' ||
        Array.isArray(parsed)) {
      return fail('Invalid request body', 400);
    }

    input = parsed;
  } catch {
    return fail('Invalid JSON', 400);
  }

  const { supabase, settings } = current;

  if ('logo_url' in input) {
    return fail('Direct logo URL changes are prohibited', 400);
  }

  if (input.company_id !== settings.company_id) {
    return fail('Workspace context changed. Reload settings.', 409);
  }

  if ('logo_path' in input) {
    const path = input.logo_path;

    if (typeof path !== 'string') {
      return fail('Invalid logo path', 400);
    }

    const prefix = `${settings.company_id}/`;

    if (!path.startsWith(prefix) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/i.test(path.slice(prefix.length))) {
      return fail('Invalid workspace logo path', 400);
    }

    const { data: logoUrl, error: logoError } =
      await supabase.rpc(
        'jaad_internal_save_workspace_logo',
        {
          p_company_id: settings.company_id,
          p_logo_path: path,
        }
      );

    if (logoError || typeof logoUrl !== 'string') {
      return fail('Workspace logo could not be saved', 403);
    }

    const { data: checked, error: checkError } =
      await supabase.rpc(
        'jaad_internal_read_workspace_preferences'
      );

    if (checkError ||
        !Array.isArray(checked) ||
        checked.length !== 1 ||
        checked[0].company_id !== settings.company_id ||
        checked[0].logo_url !== logoUrl) {
      return fail('Logo persistence could not be verified', 500);
    }

    return NextResponse.json({
      ...checked[0],
      ok: true,
    }, { headers: HEADERS });
  }

  const currency = String(
    input.currency ?? settings.currency
  ).trim().toUpperCase();

  const taxRate = Number(
    input.tax_rate ?? settings.tax_rate
  );

  const address = String(
    input.business_address ?? settings.business_address ?? ''
  ).trim();

  if (!CURRENCIES.has(currency) ||
      !Number.isFinite(taxRate) ||
      taxRate < 0 || taxRate > 100 ||
      address.length > 1000) {
    return fail('Invalid workspace preferences', 400);
  }

  const { error } = await supabase.rpc(
    'jaad_internal_save_workspace_preferences',
    {
      p_company_id: settings.company_id,
      p_currency: currency,
      p_tax_rate: taxRate,
      p_business_address: address,
    }
  );

  if (error) {
    return fail('Workspace preferences could not be saved', 403);
  }

  const { data, error: readError } = await supabase.rpc(
    'jaad_internal_read_workspace_preferences'
  );

  if (readError || !Array.isArray(data) ||
      data.length !== 1 ||
      data[0].company_id !== settings.company_id ||
      data[0].currency !== currency ||
      Math.abs(Number(data[0].tax_rate) - taxRate) > 0.0001 ||
      data[0].business_address !== address) {
    return fail('Workspace save could not be verified', 500);
  }

  return NextResponse.json({
    ...data[0],
    ok: true,
  }, { headers: HEADERS });
}