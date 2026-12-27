import 'server-only';
import { redirect } from 'next/navigation';
import type { createClient } from '@/lib/supabase/server';
import { getActorContext } from '@/lib/admin-security';
import { loadInternalMoney } from '@/lib/internal-workspace-money';

type Db = Awaited<ReturnType<typeof createClient>>;
type OperationsModule = 'shipments' | 'fleet' | 'drivers' | 'warehouse' | 'customers';

export async function requireInternalPortal(db: Db, customerPath = '/customer/dashboard') {
  const actor = await getActorContext();
  if (actor.ok) {
    const role = actor.context.actor.roleName.toLowerCase().trim();
    if (!role.includes('customer') && !['company owner', 'company member'].includes(role)) return;
  }
  const customer = await db.rpc('jaad_customer_session_is_verified');
  if (!customer.error && customer.data === true) redirect(customerPath);
  redirect('/admin/login');
}

/** The page and its data lookup both enforce the verified portal, module and company. */
export async function requireInternalOperations(db: Db, module: OperationsModule) {
  await requireInternalPortal(db, '/customer/dashboard/workspace/' + module);
  const allowed = await db.rpc('auth_has_module', { module_key: module });
  if (allowed.error || allowed.data !== true) redirect('/dashboard?access=denied');
  return loadInternalMoney(db);
}
