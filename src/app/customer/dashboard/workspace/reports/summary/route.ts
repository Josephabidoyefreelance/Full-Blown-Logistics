import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { REPORTS } from '../report-config';
export const dynamic = 'force-dynamic';
export async function GET() {
  const access = await requireCustomerModule('reports');
  if (!access.ok) return NextResponse.json({ error: 'Report access denied.' }, { status: 403 });
  const supabase = await createClient();
  const counts: Record<string, number> = {};
  const errors: string[] = [];
  await Promise.all(Object.entries(REPORTS).map(async ([key, config]) => {
    const allowed = await requireCustomerModule(config.module);
    if (!allowed.ok || allowed.context.companyId !== access.context.companyId || allowed.context.customerId !== access.context.customerId) return;
    if(key==='packages' && (!access.context.isCustomerOwner || !access.context.isBillingOwner))return;
    let q=supabase.from(config.table).select(key==='packages'?'company_id':'id',{count:'exact',head:true}).eq('company_id',access.context.companyId);
    if(key==='clock' && !access.context.isCustomerOwner)q=q.eq('user_id',access.context.userId);
    if(key==='payroll')q=q.not('gross_pay','is',null);
    const {count,error}=await q;
    if (error || count === null) errors.push(key);
    else counts[key] = count;
  }));
  return NextResponse.json({ counts, errors }, { headers: { 'Cache-Control': 'private, no-store' } });
}
