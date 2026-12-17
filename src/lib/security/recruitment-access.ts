import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { mayUseSharedApiModule } from '@/lib/security/shared-api-access';
export async function internalHrCompany(): Promise<string|null> {
  if (!(await mayUseSharedApiModule('hr'))) return null;
  const db=await createClient();
  const {data,error}=await db.rpc('jaad_current_company_id');
  return !error && typeof data==='string' ? data : null;
}
