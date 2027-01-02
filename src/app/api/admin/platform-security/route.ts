import { platformSecurityAccess,samePlatformOrigin,securityJson } from '@/lib/security/platform-security-access';
import { guardIdentifier,type IdentifierKind } from '@/lib/security/platform-identifiers';
import {ipAccessMode,trustedClientIp} from '@/lib/security/ip-access';
import { readBoundedJson } from '@/lib/security/bounded-json';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:Request) {
  try {
    const access=await platformSecurityAccess();
    if(!access)return securityJson({error:'Access denied'},403);
    const [snapshot,suspended,recent]=await Promise.all([
      access.admin.rpc('jaad_platform_guard_status_v1'),
      access.admin.from('profiles').select('id',{count:'exact',head:true}).ilike('status','suspended'),
      access.admin.rpc('jaad_recent_access_list_v2'),
    ]);
    if(snapshot.error||suspended.error||!snapshot.data)return securityJson({error:'Security records unavailable'},503);
    return securityJson({...snapshot.data,suspendedAccounts:suspended.count,recentAccess:recent.error?[]:recent.data??[],recentAvailable:!recent.error,ipMode:ipAccessMode(),currentIp:trustedClientIp(request.headers)});
  } catch {return securityJson({error:'Security records unavailable'},503);}
}

export async function POST(request: Request) {
  try {
    if(!samePlatformOrigin(request) || !request.headers.get('content-type')?.startsWith('application/json'))return securityJson({error:'Request denied'},403);
    const access=await platformSecurityAccess();
    if(!access)return securityJson({error:'Access denied'},403);
    const raw=await readBoundedJson<unknown>(new Response(request.body,{headers:request.headers}),4096);
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return securityJson({error:'Invalid request'},400);
    const body=raw as Record<string,unknown>;
    const reason=typeof body.reason==='string'?body.reason.trim():'';
    if(reason.length<3||reason.length>240)return securityJson({error:'Enter a reason (3–240 characters)'},400);
    const params={p_action:body.action,p_kind:null as string|null,p_digest:null as string|null,p_masked:null as string|null,
      p_reason:reason,p_actor:access.actor.id,p_duration_minutes:null as number|null,p_id:null as string|null};
    if(body.action==='block') {
      if(!['ip','email','phone'].includes(String(body.kind)))return securityJson({error:'Invalid identifier type'},400);
      const kind=body.kind as IdentifierKind;
      const duration=body.duration;
      if(duration!==null&&duration!==30&&duration!==1440&&duration!==10080)return securityJson({error:'Invalid duration'},400);
      const id=guardIdentifier(kind,body.identifier);
      if(kind==='ip'&&id.normalized===trustedClientIp(request.headers))return securityJson({error:'You cannot block your current IP address.'},409);
      Object.assign(params,{p_kind:kind,p_digest:id.digest,p_masked:id.masked,p_duration_minutes:duration});
    } else if(body.action==='unblock') {
      if(typeof body.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id))return securityJson({error:'Invalid block'},400);
      params.p_id=body.id;
    } else return securityJson({error:'Invalid action'},400);
    const result=await access.admin.rpc('jaad_platform_guard_change_block_v1',params);
    if(result.error)return securityJson({error:'Change not saved'},409);
    return securityJson({ok:true});
  } catch {return securityJson({error:'Invalid request or unavailable security service'},400);}
}
