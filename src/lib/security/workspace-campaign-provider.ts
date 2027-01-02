import 'server-only';
import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import {escapeEmail,uuidPattern} from './marketing-provider';
import {readBoundedJson} from './bounded-json';
function secret(){
 const k=process.env.JAAD_SECURITY_IDENTIFIER_HMAC_KEY;
 if(!k||k.length<43)throw new Error('Campaign encryption unavailable');
 return createHmac('sha256',k).update('jaad:campaign:credential:v2').digest();
}
export function fingerprint(key:string){return createHmac('sha256',secret()).update('fingerprint:'+key).digest('hex');}
export function encryptKey(key:string,scope:string){
 const iv=randomBytes(12), c=createCipheriv('aes-256-gcm',secret(),iv);
 c.setAAD(Buffer.from(scope));const buf=Buffer.concat([c.update(key,'utf8'),c.final()]);
 return [iv,c.getAuthTag(),buf].map(v=>v.toString('base64url')).join('.');
}
export function decryptKey(value:string,scope:string){
 const [iv,tag,data]=value.split('.').map(v=>Buffer.from(v,'base64url'));
 const d=createDecipheriv('aes-256-gcm',secret(),iv);d.setAAD(Buffer.from(scope));d.setAuthTag(tag);
 return Buffer.concat([d.update(data),d.final()]).toString('utf8');
}
export async function resendApi(key:string,path:string,method='GET',payload?:object,allowMissing=false){
 if(!path.startsWith('/')||path.startsWith('//'))throw new Error('Invalid provider request');
 const r=await fetch('https://api.resend.com'+path,{method,headers:{Authorization:'Bearer '+key,Accept:'application/json',...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
 if(allowMissing&&r.status===404)return null;
 if(!r.ok)throw new Error('Email provider could not confirm this operation');
 return await readBoundedJson<Record<string,unknown>>(r,128*1024);
}
export const validEmail=(email:string)=>email.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
export function contactCandidate(email:string,name:string){
 const [first,...rest]=name.trim().split(/\s+/);
 return {email:email.toLowerCase(),first_name:(first||'').slice(0,80),last_name:rest.join(' ').slice(0,80)};
}
export function parseContactPdfText(text:string){
 const rows=new Map<string,{email:string;first_name:string;last_name:string}>();
 for(const raw of text.split(/\r?\n/)){
  const fields=raw.split('|').map(v=>v.trim());if(fields.length!==3||!validEmail(fields[0]))continue;
  const email=fields[0].toLowerCase();rows.set(email,{email,first_name:fields[1].slice(0,80),last_name:fields[2].slice(0,80)});
  if(rows.size>500)throw new Error('Split the PDF into files of 500 contacts or fewer.');
 }
 return Array.from(rows.values());
}
export async function confirmSender(key:string,sender:string){
 const res=await resendApi(key,'/domains?limit=100');
 const domain=sender.split('@')[1]?.toLowerCase();
 if(!Array.isArray(res?.data)||!res.data.some((d:Record<string,unknown>)=>d.name===domain&&d.status==='verified'))throw new Error('Verify the sender domain in your own Resend account first.');
}
export async function createCampaignSegment(key:string,campaignId:string,contacts:{email:string;first_name:string;last_name:string}[]){
 const segment=await resendApi(key,'/segments','POST',{name:'JAAD campaign '+campaignId});
 if(typeof segment?.id!=='string'||!uuidPattern.test(segment.id))throw new Error('Audience creation not confirmed');
 const id=segment.id;
 // Intentionally bounded dispatch. Each broadcast has a fresh audience; never send to an account-wide list.
 for(const c of contacts){
  await new Promise(r=>setTimeout(r,550));
  const path='/contacts/'+encodeURIComponent(c.email);
  const existing=await resendApi(key,path,'GET',undefined,true);
  if(existing?.unsubscribed===true)continue;
  await new Promise(r=>setTimeout(r,550));
  if(existing){
   if(existing.unsubscribed!==false)throw new Error('Subscription status unavailable');
   await resendApi(key,path+'/segments/'+id,'POST');
  }else{
   await resendApi(key,'/contacts','POST',{email:c.email,first_name:c.first_name,last_name:c.last_name,segments:[{id}]});
  }
 }
 await new Promise(r=>setTimeout(r,550));
 const audience=await resendApi(key,'/segments/'+id+'/contacts?limit=100');
 if(!Array.isArray(audience?.data)||audience.has_more!==false||!audience.data.length)throw new Error('No confirmed subscribed recipients');
 const expected=new Set(contacts.map(c=>c.email));
 if(audience.data.some((c:Record<string,unknown>)=>!expected.has(String(c.email).toLowerCase())))throw new Error('Unexpected recipient in audience');
 return {id,count:audience.data.length};
}
export function workspaceCampaignHtml(body:string,company:string,internal:boolean){
 const plain=escapeEmail(body).replace(/\{/g,'&#123;').replace(/\}/g,'&#125;').replace(/\n/g,'<br>');
 const safeCompany=escapeEmail(company).replace(/\{/g,'&#123;').replace(/\}/g,'&#125;');
 return '<!doctype html><html><body style="margin:0;background:#f4f4f4;font-family:Arial;color:#171717"><div style="max-width:640px;margin:auto;background:white"><header style="background:black;border-bottom:3px solid #e30613;color:white;text-align:center;padding:20px">'+(internal?'<img width="100" alt="JAAD Logistics" src="https://www.jaadlogistics.com/logo.png">':safeCompany)+'</header><main style="padding:28px;line-height:1.65">Hello {{{contact.first_name|there}}},<br><br>'+plain+'</main><footer style="background:#111;color:white;padding:20px;text-align:center">'+safeCompany+'<br><a style="color:white" href="{{{RESEND_UNSUBSCRIBE_URL}}}">Unsubscribe</a></footer></div></body></html>';
}
