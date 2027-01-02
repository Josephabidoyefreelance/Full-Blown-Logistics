import 'server-only';
import { createServiceRoleClient } from '@/lib/admin-security';
import { guardIdentifier } from './platform-identifiers';
import { readBoundedJson } from './bounded-json';

// Call only from a verified server registration route, AFTER server-side Turnstile
// and trusted edge IP extraction. Never accept the IP from a JSON request body.
// Do not expose this as a standalone public endpoint or enable until legacy
// identity reconciliation and Supabase Auth hook review are complete.
export async function registrationPrecheck(input: { trustedIp: string; email: string; phone: string }) {
  const ip=guardIdentifier('ip',input.trustedIp);
  const email=guardIdentifier('email',input.email);
  const phone=guardIdentifier('phone',input.phone);
  const db=createServiceRoleClient();
  const check=await db.rpc('jaad_platform_guard_registration_check_v1',{
    p_ip:ip.digest,p_email:email.digest,p_phone:phone.digest,p_ip_masked:ip.masked,
  });
  if(check.error||check.data!=='ALLOW')return { allowed:false as const };
  const sid=process.env.TWILIO_ACCOUNT_SID, token=process.env.TWILIO_AUTH_TOKEN;
  if(!sid||!token)return { allowed:false as const };
  try {
    const url=new URL('https://lookups.twilio.com/v2/PhoneNumbers/'+encodeURIComponent(phone.normalized));
    url.searchParams.set('Fields','line_type_intelligence');
    const response=await fetch(url,{
      headers:{Authorization:'Basic '+Buffer.from(sid+':'+token).toString('base64')},
      cache:'no-store',signal:AbortSignal.timeout(8000),redirect:'error',
    });
    if(!response.ok)return { allowed:false as const };
    const result=await readBoundedJson<{valid?:boolean;line_type_intelligence?:{type?:string;error_code?:number|null}}>(response,32*1024);
    // Mobile-only; unknown, landline and both VoIP classifications require manual review.
    if(result.valid!==true || result.line_type_intelligence?.type!=='mobile'||result.line_type_intelligence.error_code!==null) return { allowed:false as const };
    return {allowed:true as const,emailDigest:email.digest,phoneDigest:phone.digest};
  } catch {return {allowed:false as const};}
}
