import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readBoundedJson } from '@/lib/security/bounded-json';

type Window = { period: 'daily'|'monthly'; used: number; allowance: number|null; resets_at: string };
type RecordValue = Record<string,unknown>;
function object(value: unknown): RecordValue|null {
  return value !== null && typeof value==='object' && !Array.isArray(value) ? value as RecordValue : null;
}

export function parseResendUsage(data: unknown): Window[] {
  const root=object(data), emails=object(root?.emails);
  if (root?.object!=='usage'||!emails) throw new Error('Unexpected usage response');
  return (['daily','monthly'] as const).map(period=>{
    const row=object(emails[period]);
    if(!row||typeof row.used!=='number'||!Number.isSafeInteger(row.used)||row.used<0 ||
       !(row.limit===null||typeof row.limit==='number'&&Number.isSafeInteger(row.limit)&&row.limit>0) ||
       typeof row.resets_at!=='string'||!Number.isFinite(Date.parse(row.resets_at))) throw new Error('Invalid usage window');
    return {period,used:row.used,allowance:row.limit as number|null,resets_at:row.resets_at};
  });
}

export function usageFresh(windows: unknown): boolean {
  if(!Array.isArray(windows)||windows.length!==2) return false;
  const periods=new Set(windows.map(w=>w?.period));
  if(!periods.has('daily')||!periods.has('monthly')) return false;
  return windows.every(w=>{
    const checked=Date.parse(w?.checked_at), reset=Date.parse(w?.resets_at);
    return Number.isFinite(checked)&&checked<=Date.now()&&Date.now()-checked<120_000&&reset>Date.now();
  });
}

export async function refreshResendUsage(db: SupabaseClient): Promise<'fresh'|'cached'|'unconfigured'|'unavailable'> {
  const key=process.env.JAAD_RESEND_USAGE_API_KEY;
  if(!key) return 'unconfigured';
  try {
    const status=await db.rpc('jaad_platform_guard_status_v1');
    if(status.error) return 'unavailable';
    if(usageFresh(status.data?.usage)) return 'cached';
    const lease=await db.rpc('jaad_platform_guard_usage_lease_v1');
    if(lease.error)return 'unavailable';
    if(lease.data!==true)return status.data?.usage?.length===2?'cached':'unavailable';
    const response=await fetch('https://api.resend.com/usage',{
      headers:{Authorization:'Bearer '+key,Accept:'application/json'},
      cache:'no-store',signal:AbortSignal.timeout(8000),redirect:'error',
    });
    if(!response.ok) return 'unavailable';
    const windows=parseResendUsage(await readBoundedJson<unknown>(response,64*1024));
    for(const row of windows) {
      const result=await db.rpc('jaad_platform_guard_record_usage_v1',{
        p_period:row.period,p_used:row.used,p_allowance:row.allowance,p_resets_at:row.resets_at,
      });
      if(result.error) return 'unavailable';
    }
    return 'fresh';
  } catch { return 'unavailable'; }
}
