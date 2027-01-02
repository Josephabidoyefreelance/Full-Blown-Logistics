import 'server-only';
import {createClient} from '@supabase/supabase-js';
import {guardIdentifier,normalizeIdentifier} from './platform-identifiers';
// Trust only Vercel's overwritten header. Never use arbitrary client headers or
// Cloudflare headers at a publicly reachable origin. Verify real client IPs first.
export function ipAccessMode(){return process.env.VERCEL==='1'&&process.env.VERCEL_ENV==='production'&&['observe','enforce'].includes(process.env.JAAD_IP_ACCESS_MODE||'')?process.env.JAAD_IP_ACCESS_MODE as 'observe'|'enforce':'off';}
export function trustedClientIp(headers:Headers){
 if(ipAccessMode()==='off')return null;
 try{return normalizeIdentifier('ip',headers.get('x-vercel-forwarded-for'));}catch{return null;}
}
export async function checkProtectedIp(request:Request,userId:string):Promise<'allow'|'blocked'|'unavailable'>{
 const mode=ipAccessMode();if(mode==='off')return 'allow';
 const ip=trustedClientIp(request.headers);if(!ip)return mode==='enforce'?'unavailable':'allow';
 try{
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key)return mode==='enforce'?'unavailable':'allow';
  const a=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(3500)})}});
  const ua=request.headers.get('user-agent')||'';
  const device=/mobile|android|iphone|ipad/i.test(ua)?'Mobile':/windows|macintosh|linux|cros/i.test(ua)?'Desktop':'Unknown';
  const observe=request.method==='GET'&&(request.headers.get('accept')||'').includes('text/html');
  const r=await a.rpc('jaad_ip_access_v2',{p_digest:guardIdentifier('ip',ip).digest,p_ip:ip,p_user:observe?userId:null,p_device:device});
  if(mode==='observe')return 'allow';
  return r.error||typeof r.data!=='boolean'?'unavailable':r.data?'allow':'blocked';
 }catch{return mode==='enforce'?'unavailable':'allow';}
}
