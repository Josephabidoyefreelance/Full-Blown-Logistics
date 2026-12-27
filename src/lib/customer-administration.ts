import 'server-only';
import { getCustomerBillingWorkspace } from '@/lib/customer-billing-workspace';

// Verify the selected workspace and the authenticated account independently of
// client-supplied IDs or the internal admin profile.
export async function getCustomerAdministration() {
  const workspace = await getCustomerBillingWorkspace();
  if (!workspace || workspace.user.is_anonymous || !workspace.isBillingOwner ||
      workspace.company.owner_user_id !== workspace.user.id) return null;
  const { data, error } = await workspace.supabase.rpc('jaad_stage10_staff_owner', { p_customer_id: workspace.customerId });
  return !error && data === true ? workspace : null;
}
