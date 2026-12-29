import 'server-only';
import type { createClient } from '@/lib/supabase/server';
type Db = Awaited<ReturnType<typeof createClient>>;
type Insurance = { id: string; vehicle_id: string; insurer: string; policy_number: string; coverage_type: string; premium: number; currency: string; start_date: string; insured_date: string | null; expiry_date: string };

export async function loadFleetInsurance(db: Db, ownedVehicleIds: string[]) {
  const data: Insurance[] = [];
  for (let i = 0; i < ownedVehicleIds.length; i += 100) {
    for (let offset = 0; ; offset += 500) {
      const result = await db.from('fleet_insurance')
        .select('id, vehicle_id, insurer, policy_number, coverage_type, premium, currency, start_date, insured_date, expiry_date')
        .in('vehicle_id', ownedVehicleIds.slice(i, i + 100)).order('expiry_date').order('id').range(offset, offset + 499);
      if (result.error) return { data: [], error: result.error };
      data.push(...(result.data ?? []) as Insurance[]);
      if (!result.data || result.data.length < 500) break;
    }
  }
  data.sort((a,b) => (a.expiry_date ?? '').localeCompare(b.expiry_date ?? '') || a.id.localeCompare(b.id));
  return { data, error: null };
}
