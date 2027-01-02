import {campaignAccess,type Portal} from '@/lib/security/workspace-campaign-access';
import {samePlatformOrigin,securityJson} from '@/lib/security/platform-security-access';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
import {readBoundedJson} from '@/lib/security/bounded-json';
import {readFaqPdf} from '@/lib/security/kb-pdf-text';
import {uuidPattern} from '@/lib/security/marketing-provider';
import {confirmSender,contactCandidate,createCampaignSegment,decryptKey,encryptKey,fingerprint,parseContactPdfText,resendApi,validEmail,workspaceCampaignHtml} from '@/lib/security/workspace-campaign-provider';
import {refreshResendUsage,usageFresh} from '@/lib/security/resend-usage-monitor';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const campaigns='jaad_workspace_campaigns_v2', contacts='jaad_workspace_marketing_contacts_v2', settings='jaad_workspace_marketing_settings_v2';
type Context={params:Promise<{portal:string}>};
async function access(ctx:Context){const {portal}=await ctx.params;return portal==='customer'||portal==='internal'?campaignAccess(portal as Portal):null;}
function fail(error:string,status=400){return securityJson({error},status);}
export async function GET(request:Request,ctx:Context){
 try{
  const a=await access(ctx);if(!a)return fail('Access denied',403);
  const params=new URL(request.url).searchParams, view=params.get('view')||'campaigns',offset=Number(params.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return fail('Invalid page');
  if(view==='settings'){
   const r=await a.admin.from(settings).select('sender').eq('scope_key',a.scopeKey).maybeSingle();
   if(r.error)return fail('Settings unavailable',503);
   return securityJson({sender:r.data?.sender||'',configured:!!r.data,canConfigure:a.configure,companyName:a.companyName});
  }
  if(view==='crm'||view==='customers'){
   const scope=await workspaceScope(a.portal,view==='crm'?'crm':'customers');
   if(!scope||scope.companyId!==a.companyId||scope.userId!==a.userId)return fail('Module access required',403);
   const r=view==='crm'?await scope.db.from('leads').select('id,contact_name,email').eq('company_id',scope.companyId).order('id').range(offset,offset+99):
      await scope.db.from('customers').select('id,name,contact').eq('company_id',scope.companyId).order('id').range(offset,offset+99);
   if(r.error)return fail('Unable to read source contacts',503);
   const rows=(r.data||[]).flatMap(item=>{
    const row=item as unknown as Record<string,string|null>;
    const found=view==='crm'?String(row.email||'').trim():String(row.contact||'').match(/[^\s,;<>@]+@[^\s,;<>@]+\.[a-zA-Z]{2,}/)?.[0]||'';
    if(!validEmail(found))return [];
    // Account register stores a contact field, not guaranteed first/last names; let the user review the name.
    return [contactCandidate(found,view==='crm'?row.contact_name||'':'')];
   });
   return securityJson({rows,hasMore:(r.data||[]).length===100});
  }
  if(view==='contacts'){
   const r=await a.admin.from(contacts).select('email,first_name,last_name,source,suppressed').eq('scope_key',a.scopeKey).order('email').range(offset,offset+29);
   if(r.error)return fail('Contacts unavailable',503);return securityJson({rows:r.data||[],hasMore:r.data?.length===30});
  }
  if(view!=='campaigns')return fail('Invalid view');
  const r=await a.admin.from(campaigns).select('id,name,subject,body,status,scheduled_at,created_at,provider_id,recipient_count').eq('scope_key',a.scopeKey).order('created_at',{ascending:false}).range(offset,offset+29);
  if(r.error)return fail('Campaigns unavailable',503);
  return securityJson({rows:r.data||[],hasMore:r.data?.length===30});
 }catch{return fail('Workspace service unavailable',503);}
}
export async function POST(request:Request,ctx:Context){
 if(!samePlatformOrigin(request))return fail('Request denied',403);
 try{
  const a=await access(ctx);if(!a)return fail('Access denied',403);
  const contentType=request.headers.get('content-type')||'';
  if(contentType.startsWith('multipart/form-data')){
   const length=Number(request.headers.get('content-length')||0);
   if(!length||length>3300000)return fail('PDF must be no larger than 3 MB',413);
   const form=await request.formData(), file=form.get('file');
   if(!(file instanceof File)||file.size>3000000)return fail('Select a PDF (maximum 3 MB)');
   const rows=parseContactPdfText(await readFaqPdf(new Uint8Array(await file.arrayBuffer())));
   return rows.length?securityJson({rows}):fail('No valid rows. Use the downloadable PDF table format.');
  }
  if(!contentType.startsWith('application/json'))return fail('Invalid request');
  const b=await readBoundedJson<Record<string,unknown>>(new Response(request.body,{headers:request.headers}),180000);
  if(!b||typeof b!=='object'||Array.isArray(b))return fail('Invalid request');
  const str=(k:string)=>typeof b[k]==='string'?String(b[k]).trim():'';
  const action=str('action'), id=str('id');
  if(action==='configure'){
   if(!a.configure)return fail('Only the workspace owner can configure sending',403);
   const key=str('apiKey'),sender=str('sender').toLowerCase();
   if(!/^re_[A-Za-z0-9_-]{12,180}$/.test(key)||!validEmail(sender))return fail('Enter a valid Resend key and sender email');
   // Never permit customer workspaces to attach JAAD operational credentials.
   if([process.env.RESEND_API_KEY,process.env.JAAD_RESEND_USAGE_API_KEY].includes(key)||a.portal==='customer'&&process.env.JAAD_RESEND_MARKETING_API_KEY===key)return fail('Use your own separate marketing account',403);
   await confirmSender(key,sender);
   const digest=fingerprint(key);
   const r=await a.admin.rpc('jaad_workspace_campaign_config_v2',{p_scope:a.scopeKey,p_encrypted:encryptKey(key,a.scopeKey),p_fingerprint:digest,p_sender:sender,p_actor:a.userId});
   if(r.error||r.data!==true)return fail('Unable to save settings. Use a dedicated workspace key and resolve pending broadcasts.',409);
   return securityJson({ok:true});
  }
  if(action==='import'){
   const raw=b.rows,evidence=str('evidence'),source=str('source');
   if(b.consent!==true||evidence.length<5||evidence.length>240||!['manual','crm','customers','pdf'].includes(source)||!Array.isArray(raw)||!raw.length||raw.length>500)return fail('Select contacts and confirm documented marketing consent');
   const clean=new Map<string,Record<string,unknown>>();
   for(const item of raw){
    if(!item||typeof item!=='object'||Array.isArray(item))return fail('Invalid contact');
    const email=String(item.email||'').trim().toLowerCase();
    if(!validEmail(email))return fail('One or more email addresses are invalid');
    clean.set(email,{scope_key:a.scopeKey,email,first_name:String(item.first_name||'').trim().slice(0,80),last_name:String(item.last_name||'').trim().slice(0,80),source,evidence,consent_by:a.userId});
   }
   // Ignore duplicates: never overwrite prior opt-out or consent records.
   const r=await a.admin.from(contacts).upsert(Array.from(clean.values()),{onConflict:'scope_key,email',ignoreDuplicates:true});
   return r.error?fail('Contacts could not be saved',503):securityJson({ok:true});
  }
  if(action==='suppress'){
   const email=str('email').toLowerCase();if(!validEmail(email))return fail('Invalid email');
   const r=await a.admin.rpc('jaad_workspace_campaign_suppress_v2',{p_scope:a.scopeKey,p_email:email});
   return r.error||r.data!==true?fail('Contact not found or outstanding broadcast must be resolved first',409):securityJson({ok:true});
  }
  if(action==='create'||action==='update'){
   const name=str('name'),subject=str('subject'),body=str('body');
   if(!name||name.length>120||!subject||subject.length>180||/[\r\n]/.test(subject)||!body||body.length>12000)return fail('Enter valid campaign details');
   const values={name,subject,body,updated_at:new Date().toISOString()};
   const r=action==='create'?await a.admin.from(campaigns).insert({...values,scope_key:a.scopeKey,created_by:a.userId}).select('id').single():
    uuidPattern.test(id)?await a.admin.from(campaigns).update(values).eq('scope_key',a.scopeKey).eq('id',id).eq('status','draft').select('id').maybeSingle():null;
   return !r||r.error||!r.data?fail('Draft not saved',409):securityJson({ok:true});
  }
  if(!uuidPattern.test(id))return fail('Invalid campaign');
  if(!a.configure)return fail('Only the workspace owner can send or manage broadcasts',403);
  const [config,row]=await Promise.all([a.admin.from(settings).select('encrypted_key,fingerprint,sender').eq('scope_key',a.scopeKey).maybeSingle(),a.admin.from(campaigns).select('*').eq('scope_key',a.scopeKey).eq('id',id).maybeSingle()]);
  if(row.error||!row.data)return fail('Campaign not found',404);
  if(config.error||!config.data)return fail('Connect your sender in Campaign Settings',409);
  const key=decryptKey(config.data.encrypted_key,a.scopeKey);
  if(action==='publish'){
   if(b.confirm!==true||!Array.isArray(b.emails)||!b.emails.length||b.emails.length>20)return fail('Select 1–20 consenting recipients for this send');
   const selected=[...new Set(b.emails.map(e=>String(e).trim().toLowerCase()))];
   if(selected.some(e=>!validEmail(e)))return fail('Invalid recipients');
   if(a.portal==='internal'){
     const usageState=await refreshResendUsage(a.admin);
     const usage=await a.admin.rpc('jaad_platform_guard_status_v1');
     if(!['fresh','cached'].includes(usageState)||usage.error||!usageFresh(usage.data?.usage))return fail('Email usage verification unavailable',503);
     for(const q of usage.data.usage){
       const reserve=q.period==='daily'?10:100;
       if(typeof q.allowance==='number'&&(q.used+selected.length>q.allowance-reserve||(q.used+selected.length)/q.allowance>0.9))return fail('Email allowance must reserve capacity for authentication',409);
     }
   }
   const raw=str('scheduledAt'),when=raw?Date.parse(raw):null;
   if(when!==null&&(!Number.isFinite(when)||when<Date.now()+60000||when>Date.now()+90*86400000))return fail('Choose a future time within 90 days');
   const scheduled=when===null?null:new Date(when).toISOString();
   const claim=await a.admin.rpc('jaad_workspace_campaign_claim_v2',{p_scope:a.scopeKey,p_id:id,p_fingerprint:config.data.fingerprint,p_emails:selected,p_scheduled:scheduled});
   if(claim.error||!claim.data||!Array.isArray(claim.data.contacts))return fail('Campaign already submitted, settings changed, or selected contacts are not active in this workspace',409);
   try{
    const audience=await createCampaignSegment(key,id,claim.data.contacts);
    await new Promise(r=>setTimeout(r,550));
    const sent=await resendApi(key,'/broadcasts','POST',{name:claim.data.name,from:config.data.sender,segment_id:audience.id,subject:claim.data.subject,html:workspaceCampaignHtml(claim.data.body,a.companyName,a.portal==='internal'),send:true,...(scheduled?{scheduled_at:scheduled}:{})});
    if(typeof sent?.id!=='string'||!uuidPattern.test(sent.id))throw new Error('No provider ID');
    const saved=await a.admin.from(campaigns).update({provider_id:sent.id,recipient_count:audience.count,status:scheduled?'scheduled':'accepted'}).eq('scope_key',a.scopeKey).eq('id',id).eq('status','submitting').select('id').maybeSingle();
    if(saved.error||!saved.data)throw new Error('Provider status not saved');
    return securityJson({ok:true});
   }catch{
    await a.admin.from(campaigns).update({status:'uncertain'}).eq('scope_key',a.scopeKey).eq('id',id).eq('status','submitting');
    return fail('Submission not confirmed. Check your Resend account before retrying; duplicate sends are blocked.',503);
   }
  }
  if(action==='sync'||action==='cancel'){
   if(!row.data.provider_id||!uuidPattern.test(row.data.provider_id)||row.data.config_fingerprint!==config.data.fingerprint)return fail('No matching confirmed broadcast',409);
   const path='/broadcasts/'+row.data.provider_id;
   if(action==='cancel'){
    if(!['accepted','scheduled'].includes(row.data.status))return fail('Only pending campaigns can be cancelled',409);
    await resendApi(key,path+'/cancel','POST');
   }
   const provider=await resendApi(key,path),raw=String(provider?.status||'');
   const status=raw==='canceled'?'cancelled':raw==='queued'?'accepted':raw;
   if(!['accepted','scheduled','sent','cancelled'].includes(status))return fail('Provider status not confirmed',409);
   const r=await a.admin.from(campaigns).update({status}).eq('scope_key',a.scopeKey).eq('id',id).eq('provider_id',row.data.provider_id);
   return r.error?fail('Status not saved',503):securityJson({ok:true});
  }
  return fail('Invalid action');
 }catch{return fail('Unable to complete the request. Check settings and retry only if no send was submitted.',503);}
}
