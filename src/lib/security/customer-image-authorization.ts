import 'server-only';

import { randomUUID } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import {
  getCustomerTenantContext,
  requireCustomerModule,
} from '@/lib/customer-tenant';

export type CustomerImageKind =
  | 'customer-logo'
  | 'avatar'
  | 'invoice-logo'
  | 'invoice-branding';

type Extension = 'png' | 'jpg' | 'webp';

type Result =
  | {
      ok: true;
      userId: string;
      customerId: string;
      companyId: string;
      bucket: 'logos' | 'avatars' | 'invoice-logos' | 'jaad-invoice-logos';
      path: string;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      error: string;
    };

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function authorizeCustomerImage(
  kind: CustomerImageKind,
  extension: Extension
): Promise<Result> {
  const denied = {
    ok: false,
    status: 403,
    error: 'Image upload is not authorized.',
  } as const;

  try {
    if (!['png', 'jpg', 'webp'].includes(extension)) {
      return denied;
    }

    if (![
      'customer-logo',
      'avatar',
      'invoice-logo',
      'invoice-branding',
    ].includes(kind)) {
      return denied;
    }

    const tenant = await getCustomerTenantContext();

    if (!tenant) return denied;

    if (
      !UUID.test(tenant.userId) ||
      !UUID.test(tenant.customerId) ||
      !UUID.test(tenant.companyId)
    ) {
      return denied;
    }

    const supabase = await createClient();

    const { data: { user }, error } =
      await supabase.auth.getUser();

    if (
      error ||
      !user ||
      user.is_anonymous ||
      user.id !== tenant.userId
    ) {
      return {
        ok: false,
        status: 401,
        error: 'Authentication required.',
      };
    }

    const identity = {
      userId: tenant.userId,
      customerId: tenant.customerId,
      companyId: tenant.companyId,
    };

    const filename = `${randomUUID()}.${extension}`;

    switch (kind) {
      case 'customer-logo': {
        if (!tenant.isCustomerOwner || !tenant.isBillingOwner) {
          return denied;
        }

        const path = `${tenant.customerId}/${filename}`;

        const { data: allowed, error: permissionError } =
          await supabase.rpc(
            'jaad_customer_can_upload_workspace_logo',
            { p_path: path }
          );

        if (permissionError || allowed !== true) {
          return denied;
        }

        return {
          ok: true,
          ...identity,
          bucket: 'logos',
          path,
        };
      }

      case 'avatar': {
        if (!tenant.isCustomerOwner) return denied;

        return {
          ok: true,
          ...identity,
          bucket: 'avatars',
          path: `${tenant.userId}/${filename}`,
        };
      }

      case 'invoice-logo':
      case 'invoice-branding': {
        const permission = await requireCustomerModule('finance');

        if (
          !permission.ok ||
          permission.context.userId !== tenant.userId ||
          permission.context.customerId !== tenant.customerId ||
          permission.context.companyId !== tenant.companyId
        ) {
          return denied;
        }

        if (kind === 'invoice-logo') {
          if (!tenant.isCustomerOwner) return denied;

          return {
            ok: true,
            ...identity,
            bucket: 'invoice-logos',
            path: `${tenant.userId}/${filename}`,
          };
        }

        return {
          ok: true,
          ...identity,
          bucket: 'jaad-invoice-logos',
          path: `${tenant.companyId}/${filename}`,
        };
      }

      default:
        return denied;
    }
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Image authorization unavailable.',
    };
  }
}
