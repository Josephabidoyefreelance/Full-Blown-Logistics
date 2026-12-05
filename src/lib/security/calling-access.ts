import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { requireCustomerModule } from '@/lib/customer-tenant';

/**
 * Calling authorization is scoped to the endpoint's security context.
 * Never accept JAAD admin permission as a substitute for customer tenant permission.
 */
export async function mayIssueCallingToken(
  context: 'admin' | 'customer'
): Promise<boolean> {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user || user.is_anonymous) return false;

  const verificationRpc = context === 'customer'
    ? 'jaad_customer_session_is_verified'
    : 'jaad_admin_session_is_verified';

  const { data: verified, error: verificationError } =
    await db.rpc(verificationRpc);

  if (verificationError || verified !== true) return false;

  if (context === 'customer') {
    // Enforces the workspace lock, selected tenant, valid subscription,
    // entitled plan, and the active customer's staff permissions.
    const customer = await requireCustomerModule('support');
    return customer.ok && customer.context.userId === user.id;
  }

  const { data: active, error: activeError } =
    await db.rpc('jaad_current_user_is_active');

  if (activeError || active !== true) return false;

  const { data: companyId, error: companyError } =
    await db.rpc('jaad_current_company_id');

  if (companyError || typeof companyId !== 'string' || !companyId) {
    return false;
  }

  // JAAD staff authorization is independently evaluated by RLS-backed RPC.
  const { data: adminAllowed, error: adminError } = await db.rpc('auth_has_module', {
    module_key: 'support',
  });
  return !adminError && adminAllowed === true;
}
