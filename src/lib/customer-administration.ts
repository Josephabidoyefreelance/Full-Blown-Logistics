import 'server-only';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { getCustomerBillingWorkspace } from '@/lib/customer-billing-workspace';

// Verify the selected workspace and the authenticated account independently of
// client-supplied IDs or the internal admin profile.
export async function getCustomerAdministration() {
  const entitlement = await requireCustomerModule('dashboard');
  if (!entitlement.ok || !entitlement.context.isCustomerOwner || !entitlement.context.isBillingOwner) return null;
  const workspace = await getCustomerBillingWorkspace();
  if (!workspace || workspace.user.is_anonymous || !workspace.isBillingOwner ||
      workspace.company.owner_user_id !== workspace.user.id || workspace.customerId !== entitlement.context.customerId || workspace.company.id !== entitlement.context.companyId) return null;
  const { data, error } = await workspace.supabase.rpc('jaad_stage10_staff_owner', { p_customer_id: workspace.customerId });
  if (error) { console.error('[JAAD customer administration] verified-owner RPC failed', { code: error.code }); return null; }
  if (data !== true) { console.warn('[JAAD customer administration] database owner authorization denied'); return null; }
  return workspace;
}
