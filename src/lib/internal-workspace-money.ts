import 'server-only';
import type { createClient } from '@/lib/supabase/server';
export async function loadInternalMoney(db: Awaited<ReturnType<typeof createClient>>) {
  const verified = await db.rpc('jaad_admin_session_is_verified');
  if (verified.error || verified.data !== true) throw new Error('Verified internal session required');
  const {data,error} = await db.rpc('jaad_internal_read_workspace_preferences');
  if (error || !Array.isArray(data) || data.length !== 1) throw new Error('Workspace settings unavailable');
  const row = data[0];
  const currency = String(row.currency).toUpperCase();
  const taxRate = Number(row.tax_rate);
  if (!/^[A-Z]{3}$/.test(currency) || row.tax_rate == null || !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100 || typeof row.company_id !== 'string') throw new Error('Invalid workspace settings');
  return {currency, taxRate, companyId: row.company_id as string};
}
