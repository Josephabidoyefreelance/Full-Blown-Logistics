import 'server-only';
import type { createClient } from '@/lib/supabase/server';

type Db = Awaited<ReturnType<typeof createClient>>;
const FIELD_LIST = 'id, plate, type, status, next_service_date, insurer';
const PAGE_SIZE = 100;
const BATCH = 500;
export type FleetVehicle = { id: string; plate: string; type: string; status: string; next_service_date: string | null; insurer: string | null };

export async function loadFleetRegister(db: Db, companyId: string, query: string, rawPage: unknown) {
  const requested = typeof rawPage === 'string' && /^\d{1,8}$/.test(rawPage) ? Math.max(1, Number(rawPage)) : 1;
  const allVehicles: FleetVehicle[] = [];
  let vehiclesError: { message: string } | null = null;
  // Do not silently drop the 1001st vehicle. Scope every batch before fetching.
  for (let offset = 0; ; offset += BATCH) {
    const { data, error } = await db.from('fleet_vehicles').select(FIELD_LIST)
      .eq('company_id', companyId).order('plate').order('id').range(offset, offset + BATCH - 1);
    if (error) { vehiclesError = error; break; }
    allVehicles.push(...(data ?? []) as FleetVehicle[]);
    if (!data || data.length < BATCH) break;
  }
  const filtered = allVehicles.filter(v => !query ||
    `${v.plate} ${v.type} ${v.status} ${v.insurer ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  const totalMatching = filtered.length;
  const pages = Math.max(1, Math.ceil(totalMatching / PAGE_SIZE));
  const page = Math.min(requested, pages);
  const vehicleList = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return { allVehicles, vehiclesError, vehicleList, totalMatching, page, pages, pageSize: PAGE_SIZE };
}
