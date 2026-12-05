import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
};

export async function GET() {
  const supabase = await createClient();

  const { data: { user }, error: authError } =
    await supabase.auth.getUser();

  const { data: verified, error: verificationError } =
    await supabase.rpc('jaad_admin_session_is_verified');

  if (authError || !user ||
      verificationError || verified !== true) {
    return NextResponse.json(
      { error: 'Verified session required' },
      { status: 403, headers: HEADERS }
    );
  }

  const { data, error } = await supabase.rpc(
    'jaad_internal_read_workspace_preferences'
  );

  if (error || !Array.isArray(data) || data.length !== 1) {
    return NextResponse.json(
      { error: 'Workspace unavailable' },
      { status: 403, headers: HEADERS }
    );
  }

  const settings = data[0];

  const origin = (
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  ).replace(/\/$/, '');

  const prefix =
    `${origin}/storage/v1/object/public/logos/${settings.company_id}/`;

  const logo = settings.logo_url;

  if (!origin.startsWith('https://') ||
      typeof logo !== 'string' ||
      !logo.startsWith(prefix)) {
    return NextResponse.json(
      { url: null }, { headers: HEADERS }
    );
  }

  const filename = logo.slice(prefix.length);

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/i.test(filename)) {
    return NextResponse.json(
      { url: null }, { headers: HEADERS }
    );
  }

  const { data: signed, error: storageError } =
    await supabase.storage.from('logos').createSignedUrl(
      `${settings.company_id}/${filename}`,
      900
    );

  if (storageError || !signed?.signedUrl) {
    return NextResponse.json(
      { error: 'Workspace logo unavailable' },
      { status: 503, headers: HEADERS }
    );
  }

  return NextResponse.json(
    { url: signed.signedUrl },
    { headers: HEADERS }
  );
}