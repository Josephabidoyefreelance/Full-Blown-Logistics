import {refreshResendUsage,usageFresh} from '@/lib/security/resend-usage-monitor';
import {platformSecurityAccess,samePlatformOrigin,securityJson} from '@/lib/security/platform-security-access';
import {marketingConfig,marketingRequest,campaignHtml,uuidPattern} from '@/lib/security/marketing-provider';
import {readBoundedJson} from '@/lib/security/bounded-json';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){
 try{
  const access=await platformSecurityAccess();
  if(!access)return securityJson({error:'Access denied'},403);
  const p=new URL(request.url).searchParams, offset=Number(p.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0||offset>10000)return securityJson({error:'Invalid page'},400);
  const config=marketingConfig();
  if(p.get('view')==='contacts'){
   if(!config)return securityJson({error:'Marketing provider not configured'},503);
   const after=p.get('after');
   if(after&&!uuidPattern.test(after))return securityJson({error:'Invalid contact cursor'},400);
   const result=await marketingRequest(config,'/segments/'+config.segment+'/contacts?limit=30'+(after?'&after='+encodeURIComponent(after):''));
   const contacts=Array.isArray(result.data)?result.data.slice(0,30).map(c=>({id:c.id,email:c.email,first_name:c.first_name,last_name:c.last_name,unsubscribed:c.unsubscribed===true})):null;
   if(!contacts)return securityJson({error:'Unexpected provider response'},503);
   return securityJson({contacts,hasMore:result.has_more===true});
  }
  const rows=await access.admin.rpc('jaad_marketing_list_v1',{p_offset:offset});
  if(rows.error||!Array.isArray(rows.data))return securityJson({error:'Campaign records unavailable'},503);
  return securityJson({rows:rows.data.slice(0,30),hasMore:rows.data.length>30,configured:!!config});
 }catch{return securityJson({error:'Marketing service unavailable'},503);}
}
export async function POST(request:Request){
 if(!samePlatformOrigin(request)||!request.headers.get('content-type')?.startsWith('application/json'))return securityJson({error:'Request denied'},403);
 try{
  const access=await platformSecurityAccess();
  if(!access)return securityJson({error:'Access denied'},403);
  const b=await readBoundedJson<Record<string,unknown>>(new Response(request.body,{headers:request.headers}),32000);
  if(!b||typeof b!=='object'||Array.isArray(b))return securityJson({error:'Invalid request'},400);
  const str=(k:string)=>typeof b[k]==='string'?String(b[k]).trim():'';
  const action=str('action'),id=str('id');
  const cmd=async(a:string,extra:Record<string,unknown>={})=>{
   const v=await access.admin.rpc('jaad_marketing_command_v1',{p_actor:access.actor.id,p_action:a,p_id:id||null,...extra});
   if(v.error||!v.data)throw new Error('Campaign operation not confirmed');
   return v.data;
  };
  if(action==='create'||action==='update'){
   if(action==='update'&&!uuidPattern.test(id))return securityJson({error:'Invalid campaign'},400);
   const name=str('name'),subject=str('subject'),body=str('body');
   if(!name||name.length>120||!subject||subject.length>180||/[\r\n]/.test(subject)||!body||body.length>12000)return securityJson({error:'Enter valid campaign details'},400);
   return securityJson({row:await cmd(action,{p_name:name,p_subject:subject,p_body:body})});
  }
  const config=marketingConfig();
  if(!config)return securityJson({error:'Marketing provider not configured'},503);
  if(action==='contact'){
   const email=str('email').toLowerCase(),evidence=str('evidence');
   if(b.consent!==true||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||evidence.length<5||evidence.length>240)return securityJson({error:'Valid email and documented opt-in required'},400);
   const args={p_actor:access.actor.id,p_email:email};
   // Never change an existing contact's global subscription or add a previously
   // unsubscribed contact. Existing contacts are reviewed in the Resend dashboard.
   const existing=await fetch('https://api.resend.com/contacts/'+encodeURIComponent(email),{headers:{Authorization:'Bearer '+config.key},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
   if(existing.ok)return securityJson({error:'Contact already exists at Resend. Review subscription and segment membership there.'},409);
   if(existing.status!==404)return securityJson({error:'Could not verify contact status'},503);
   const reserve=await access.admin.rpc('jaad_marketing_contact_v1',{...args,p_action:'reserve',p_evidence:evidence});
   if(reserve.error||reserve.data!==true)return securityJson({error:'Contact already recorded or pending review'},409);
   try{
    const result=await marketingRequest(config,'/contacts','POST',{email,first_name:str('firstName').slice(0,80),last_name:str('lastName').slice(0,80),segments:[{id:config.segment}]});
    if(typeof result.id!=='string'||!uuidPattern.test(result.id))throw new Error('Provider response unavailable');
    const done=await access.admin.rpc('jaad_marketing_contact_v1',{...args,p_action:'confirm',p_id:result.id});
    if(done.error||done.data!==true)throw new Error('Contact confirmation unavailable');
    return securityJson({ok:true});
   }catch{await access.admin.rpc('jaad_marketing_contact_v1',{...args,p_action:'uncertain'});return securityJson({error:'Contact creation not confirmed. Check Resend before retrying.'},503);}
  }
  if(!uuidPattern.test(id))return securityJson({error:'Invalid campaign'},400);
  if(action==='publish'){
   if(b.confirm!==true)return securityJson({error:'Confirm sending to the authorized JAAD marketing segment'},400);
   const when=str('scheduledAt'),date=when?Date.parse(when):null;
   if(date!==null&&(!Number.isFinite(date)||date<Date.now()+60000||date>Date.now()+90*86400000))return securityJson({error:'Select a future schedule within 90 days'},400);
   if(process.env.JAAD_RESEND_MARKETING_SEND_ENABLED!=='true')return securityJson({error:'Campaign sending is disabled until the provider and opt-in audience are approved.'},403);
   if(date!==null&&process.env.JAAD_RESEND_MARKETING_SCHEDULE_ENABLED!=='true')return securityJson({error:'Scheduling is disabled until future quota monitoring is approved.'},403);
   // Leave room for transactional authentication mail. A provider-wide quota
   // can still change before acceptance; this is a conservative preflight,
   // not a reservation or a promise of delivery.
   const usageState=await refreshResendUsage(access.admin);
   if(usageState!=='fresh'&&usageState!=='cached')return securityJson({error:'Email usage unavailable; sending is paused to protect OTP delivery.'},503);
   const usage=await access.admin.rpc('jaad_platform_guard_status_v1');
   if(usage.error||!usageFresh(usage.data?.usage))return securityJson({error:'Refresh email usage before sending.'},503);
   const audience=await marketingRequest(config,'/segments/'+config.segment+'/contacts?limit=100');
   if(!Array.isArray(audience.data)||audience.has_more!==false||audience.data.length===0||audience.data.length>100)return securityJson({error:'Campaign audience must contain 1–100 contacts for this pilot.'},409);
   const count=audience.data.length;
   for(const quota of usage.data.usage){
    const reserve=quota.period==='daily'?10:100;
    if(typeof quota.allowance==='number' && (quota.used+count>quota.allowance-reserve || (quota.used+count)/quota.allowance>0.9))return securityJson({error:'Campaign would exceed the safe email allowance. Reserve capacity for login emails.'},409);
   }
   const row=await cmd('submit',{p_schedule:date===null?null:new Date(date).toISOString()});
   try{
    const provider=await marketingRequest(config,'/broadcasts','POST',{name:row.name,from:config.from,segment_id:config.segment,subject:row.subject,html:campaignHtml(row.body),send:true,...(row.scheduled_at?{scheduled_at:row.scheduled_at}:{})});
    if(typeof provider.id!=='string'||!uuidPattern.test(provider.id))throw new Error('Provider response unavailable');
    return securityJson({row:await cmd('accept',{p_provider:provider.id})});
   }catch{
    try{await cmd('uncertain');}catch{}
    return securityJson({error:'Send or schedule not confirmed. Check Resend before taking further action. Automatic retry is disabled.'},503);
   }
  }
  if(action==='sync'||action==='cancel'){
   const row=await cmd('read');
   if(typeof row.provider_id!=='string'||!uuidPattern.test(row.provider_id))return securityJson({error:'No confirmed provider broadcast'},409);
   if(action==='cancel'){
    if(!['scheduled','queued','accepted'].includes(row.status))return securityJson({error:'Campaign cannot be cancelled'},409);
    await marketingRequest(config,'/broadcasts/'+row.provider_id+'/cancel','POST');
   }
   const result=await marketingRequest(config,'/broadcasts/'+row.provider_id);
   const status=result.status==='canceled'?'cancelled':result.status;
   if(typeof status!=='string'||!['scheduled','queued','sent','cancelled','accepted'].includes(status))return securityJson({error:'Provider status unavailable'},503);
   return securityJson({row:await cmd('provider_status',{p_provider:row.provider_id,p_status:status})});
  }
  return securityJson({error:'Unsupported command'},400);
 }catch{return securityJson({error:'Marketing action not confirmed. Review current campaign state before retrying.'},409);}
}
