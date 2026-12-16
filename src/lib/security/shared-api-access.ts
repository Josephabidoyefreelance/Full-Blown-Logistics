import 'server-only';
import { createClient } from '@/lib/supabase/server';
import type { CustomerModule } from '@/lib/billing/plans';

/** STAGE2_INTERIM_ADMIN_ONLY
 * Interim security guard while Customer ERP is locked.
 * This shared endpoint family is Admin-only until separate, tenant-scoped
 * Customer API routes are implemented and verified. Do not use this helper
 * to authorize Customer workspace actions or infer portal from referrer.
 */
export async function mayUseSharedApiModule(module: CustomerModule): Promise<boolean> {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user || user.is_anonymous) return false;
  const verified = await db.rpc('jaad_admin_session_is_verified');
  if (verified.error || verified.data !== true) return false;

  const { data: adminCompanyId, error: companyError } = await db.rpc('jaad_current_company_id');
  const { data: superAdmin, error: superAdminError } = await db.rpc('jaad_current_user_is_super_admin');
  const hasCompany = !companyError && Boolean(adminCompanyId);
  const isSuperAdmin = !superAdminError && superAdmin === true;
  if (!hasCompany && !isSuperAdmin) return false;

  const { data: allowed, error: permissionError } = await db.rpc('auth_has_module', {
    module_key: module,
  });
  return !permissionError && allowed === true;
}