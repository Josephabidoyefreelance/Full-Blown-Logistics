import { createHash,timingSafeEqual } from 'node:crypto';
import { createServiceRoleClient } from '@/lib/admin-security';
import { refreshResendUsage } from '@/lib/security/resend-usage-monitor';
import { securityJson } from '@/lib/security/platform-security-access';

export const runtime='nodejs';
export const dynamic='force-dynamic';

// Optional backend schedule only. This route is not public-user authentication;
// it authorizes one tightly scoped operation with a dedicated server secret.
export async function POST(request: Request) {
  const secret=process.env.JAAD_RESEND_MONITOR_CRON_SECRET;
  const supplied=request.headers.get('authorization')||'';
  if(!secret||secret.length<43||supplied.length>512)return securityJson({error:'Access denied'},403);
  const digest=(value:string)=>createHash('sha256').update(value).digest();
  if(!timingSafeEqual(digest(supplied),digest('Bearer '+secret)))return securityJson({error:'Access denied'},403);
  try {
    const state=await refreshResendUsage(createServiceRoleClient());
    return securityJson({state},state==='fresh'||state==='cached'?200:503);
  } catch{return securityJson({state:'unavailable'},503);}
}
