import 'server-only';

import { randomUUID } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import {
  getCustomerWorkspaceSelection,
} from '@/lib/customer-active-tenant';

export type ImagePortal = 'customer' | 'internal';

export type ImageExtension = 'png' | 'jpg' | 'webp';

type AuthorizationResult =
  | {
      ok: true;
      userId: string;
      companyId: string;
      bucket: 'logos';
      path: string;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      error: string;
    };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function authorizeWorkspaceLogo(
  portal: ImagePortal,
  extension: ImageExtension,
): Promise<AuthorizationResult> {
  try {
    if (
      !['customer', 'internal'].includes(portal) ||
      !['png', 'jpg', 'webp'].includes(extension)
    ) {
      return {
        ok: false,
        status: 403,
        error: 'Unsupported upload request.',
      };
    }

    if (portal === 'customer') {
      const selection =
        await getCustomerWorkspaceSelection();

      if (!selection?.user || selection.user.is_anonymous) {
        return {
          ok: false,
          status: 401,
          error: 'Authentication required.',
        };
      }

      const { supabase, user, customerId } = selection;

      if (!customerId || !UUID_RE.test(customerId)) {
        return {
          ok: false,
          status: 403,
          error: 'Authorized workspace required.',
        };
      }

      const verified = await supabase.rpc(
        'jaad_customer_session_is_verified'
      );

      if (verified.error || verified.data !== true) {
        return {
          ok: false,
          status: 403,
          error: 'Verified customer session required.',
        };
      }

      const workspace = await supabase.rpc(
        'jaad_customer_read_workspace_preferences',
        { p_customer_id: customerId }
      );

      if (
        workspace.error ||
        !Array.isArray(workspace.data) ||
        workspace.data.length !== 1
      ) {
        return {
          ok: false,
          status: 403,
          error: 'Workspace access denied.',
        };
      }

      const row = workspace.data[0];
      const companyId = row.company_id;

      if (
        row.is_owner !== true ||
        typeof companyId !== 'string' ||
        !UUID_RE.test(companyId)
      ) {
        return {
          ok: false,
          status: 403,
          error: 'Workspace owner permission required.',
        };
      }

      const path =
        `${companyId}/${randomUUID()}.${extension}`;

      const permission = await supabase.rpc(
        'jaad_customer_can_upload_workspace_logo',
        { p_path: path }
      );

      if (permission.error || permission.data !== true) {
        return {
          ok: false,
          status: 403,
          error: 'Logo upload permission denied.',
        };
      }

      return {
        ok: true,
        userId: user.id,
        companyId,
        bucket: 'logos',
        path,
      };
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user || user.is_anonymous) {
      return {
        ok: false,
        status: 401,
        error: 'Authentication required.',
      };
    }

    const verified = await supabase.rpc(
      'jaad_admin_session_is_verified'
    );

    if (verified.error || verified.data !== true) {
      return {
        ok: false,
        status: 403,
        error: 'Verified internal session required.',
      };
    }

    const workspace = await supabase.rpc(
      'jaad_internal_workspace_company'
    );

    const companyId = workspace.data;

    if (
      workspace.error ||
      typeof companyId !== 'string' ||
      !UUID_RE.test(companyId)
    ) {
      return {
        ok: false,
        status: 403,
        error: 'Internal workspace access denied.',
      };
    }

    const path =
      `${companyId}/${randomUUID()}.${extension}`;

    const permission = await supabase.rpc(
      'jaad_internal_can_upload_workspace_logo',
      { p_path: path }
    );

    if (permission.error || permission.data !== true) {
      return {
        ok: false,
        status: 403,
        error: 'Logo upload permission denied.',
      };
    }

    return {
      ok: true,
      userId: user.id,
      companyId,
      bucket: 'logos',
      path,
    };
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Upload authorization unavailable.',
    };
  }
}