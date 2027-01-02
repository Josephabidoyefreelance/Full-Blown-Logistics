import { platformSecurityAccess,samePlatformOrigin,securityJson } from '@/lib/security/platform-security-access';
import { refreshResendUsage } from '@/lib/security/resend-usage-monitor';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request: Request) {
  try {
    if(!samePlatformOrigin(request))return securityJson({error:'Request denied'},403);
    const access=await platformSecurityAccess();
    if(!access)return securityJson({error:'Access denied'},403);
    const state=await refreshResendUsage(access.admin);
    return securityJson({state},state==='unavailable'?503:200);
  } catch {return securityJson({state:'unavailable'},503);}
}
