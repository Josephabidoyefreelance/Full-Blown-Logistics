import 'server-only';

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/admin-security';
import {
  getCustomerTenantContext,
  requireCustomerModule,
} from '@/lib/customer-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function deny(status = 403) {
  return NextResponse.json(
    { error: 'Image unavailable.' },
    { status, headers }
  );
}

export async function GET(request: Request) {
  try {
    const tenant = await getCustomerTenantContext();

    if (!tenant) return deny(401);

    const db = await createClient();
    const { data: { user }, error: authError } =
      await db.auth.getUser();

    if (
      authError ||
      !user ||
      user.is_anonymous ||
      user.id !== tenant.userId
    ) {
      return deny(401);
    }

    const verified = await db.rpc(
      'jaad_customer_session_is_verified'
    );

    if (verified.error || verified.data !== true) {
      return deny();
    }

    const url = new URL(request.url);
    const bucket = url.searchParams.get('bucket');
    const path = url.searchParams.get('path') ?? '';

    if (
      !bucket ||
      !['logos', 'avatars', 'jaad-invoice-logos'].includes(bucket) ||
      path.length > 240
    ) {
      return deny(400);
    }

    const parts = path.split('/');

    if (
      parts.length !== 2 ||
      !uuid.test(parts[0]) ||
      !/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/i.test(parts[1])
    ) {
      return deny(400);
    }

    if (bucket === 'logos') {
      if (
        parts[0] !== tenant.customerId &&
        parts[0] !== tenant.companyId
      ) {
        return deny();
      }

      const permission = await db.rpc(
        'jaad_customer_may_read_workspace_logo',
        { p_path: path }
      );

      if (permission.error || permission.data !== true) {
        return deny();
      }

      const signed = await db.storage
        .from('logos')
        .createSignedUrl(path, 300);

      if (signed.error || !signed.data?.signedUrl) {
        return deny(404);
      }

      return NextResponse.json(
        { ok: true, url: signed.data.signedUrl },
        { headers }
      );
    }

    if (bucket === 'avatars') {
      const customer = await db
        .from('customers')
        .select('id,user_id,avatar_url')
        .eq('id', tenant.customerId)
        .maybeSingle();

      if (
        customer.error ||
        !customer.data ||
        customer.data.user_id !== parts[0]
      ) {
        return deny();
      }

      const origin = (
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
      ).replace(/\/$/, '');

      const locator =
        `${origin}/storage/v1/object/public/avatars/${path}`;

      if (customer.data.avatar_url !== locator) {
        return deny();
      }
    }

    if (bucket === 'jaad-invoice-logos') {
      const finance = await requireCustomerModule('finance');

      if (
        !finance.ok ||
        finance.context.userId !== tenant.userId ||
        finance.context.customerId !== tenant.customerId ||
        finance.context.companyId !== tenant.companyId ||
        parts[0] !== tenant.companyId
      ) {
        return deny();
      }

      const branding = await db
        .from('invoice_branding')
        .select('logo_path')
        .eq('company_id', tenant.companyId)
        .maybeSingle();

      if (
        branding.error ||
        branding.data?.logo_path !== path
      ) {
        return deny();
      }
    }

    const storage = createServiceRoleClient();

    const signed = await storage.storage
      .from(bucket)
      .createSignedUrl(path, 300);

    if (signed.error || !signed.data?.signedUrl) {
      return deny(404);
    }

    return NextResponse.json(
      { ok: true, url: signed.data.signedUrl },
      { headers }
    );
  } catch {
    return deny(503);
  }
}
