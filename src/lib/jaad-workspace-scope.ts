import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { requireCustomerModule } from '@/lib/customer-tenant';
import type { CustomerModule } from '@/lib/billing/plans';
export async function workspaceScope(portal: 'customer' | 'internal', module: CustomerModule | 'clock') {
  const db = await createClient();
  if (portal === 'customer') {
    const access = await requireCustomerModule(module === 'clock' ? 'clock-tracker' : module);
    if (!access.ok) return null;
    return { db, userId: access.context.userId, companyId: access.context.companyId, customerId: access.context.customerId, companyName: access.context.companyName };
  }
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user || user.is_anonymous) return null;
  const [verified, allowed, company] = await Promise.all([
    db.rpc('jaad_admin_session_is_verified'),
    db.rpc('auth_has_module', { module_key: module === 'clock-tracker' ? 'clock' : module === 'ai-chat' ? 'ai' : module }),
    db.rpc('jaad_current_company_id'),
  ]);
  if (verified.error || verified.data !== true || company.error || typeof company.data !== 'string' || !company.data) return null;
  if (module==='clock'||module==='clock-tracker') {
    const clock=await db.rpc('jaad_stage10_clock_access',{p_company:company.data,p_customer:null});
    if(clock.error||clock.data!==true)return null;
  } else if (allowed.error || allowed.data!==true) {
    if(module!=='ai-chat')return null;
    const alternate=await db.rpc('auth_has_module',{module_key:'ai-chat'});
    if(alternate.error||alternate.data!==true)return null;
  }
  const scope = await db.rpc('jaad_stage10_internal_scope', { p_company: company.data });
  if (scope.error || scope.data !== true) return null;
  return { db, userId: user.id, companyId: company.data as string, customerId: null, companyName: 'JAAD Logistics' };
}
