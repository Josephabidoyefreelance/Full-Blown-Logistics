import {workflowAccess,type Portal} from '@/lib/security/workspace-campaign-access';
import {samePlatformOrigin,securityJson} from '@/lib/security/platform-security-access';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
import {readBoundedJson} from '@/lib/security/bounded-json';
import {uuidPattern} from '@/lib/security/marketing-provider';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const table='jaad_workspace_workflows_v2';
const modules={lead_created:'crm',customer_created:'customers',invoice_overdue:'finance',pickup_upcoming:'shipments'} as const;
type Event=keyof typeof modules;
type Context={params:Promise<{portal:string}>};
async function access(ctx:Context){const {portal}=await ctx.params;return portal==='internal'||portal==='customer'?workflowAccess(portal as Portal):null;}
const fail=(error:string,status=400)=>securityJson({error},status);
export async function GET(_request:Request,ctx:Context){
 try{const a=await access(ctx);if(!a)return fail('Access denied',403);
 const {data,error}=await a.admin.from(table).select('id,name,event,action,created_at').eq('scope_key',a.scopeKey).order('created_at',{ascending:false}).limit(100);
 return error?fail('Workflows unavailable',503):securityJson({rows:data||[]});}catch{return fail('Workflows unavailable',503);}
}
export async function POST(request:Request,ctx:Context){
 if(!samePlatformOrigin(request))return fail('Request denied',403);
 try{
 const a=await access(ctx);if(!a)return fail('Access denied',403);
 const b=await readBoundedJson<Record<string,unknown>>(new Response(request.body,{headers:request.headers}),4096);
 if(!b||typeof b!=='object')return fail('Invalid request');
 if(b.action==='create'){
  const name=typeof b.name==='string'?b.name.trim():'',event=String(b.event) as Event,step=String(b.step);
  if(!name||name.length>120||!Object.hasOwn(modules,event)||!['review','email_draft'].includes(step))return fail('Enter workflow details');
  const portal=(await ctx.params).portal as Portal;
  const scope=await workspaceScope(portal,modules[event]);if(!scope||scope.companyId!==a.companyId||scope.userId!==a.userId)return fail('Module access required',403);
  const r=await a.admin.from(table).insert({scope_key:a.scopeKey,name,event,action:step,created_by:a.userId});
  return r.error?fail('Workflow not saved',503):securityJson({ok:true});
 }
 if(typeof b.id!=='string'||!uuidPattern.test(b.id))return fail('Invalid workflow');
 const r=await a.admin.from(table).select('id,event').eq('scope_key',a.scopeKey).eq('id',b.id).maybeSingle();
 if(r.error||!r.data)return fail('Workflow not found',404);
 const portal=(await ctx.params).portal as Portal,event=r.data.event as Event;
 if(!Object.hasOwn(modules,event))return fail('Invalid workflow');
 const s=await workspaceScope(portal,modules[event]);if(!s||s.companyId!==a.companyId||s.userId!==a.userId)return fail('Module access required',403);
 if(b.action==='delete'){
  const d=await a.admin.from(table).delete().eq('scope_key',a.scopeKey).eq('id',b.id);
  return d.error?fail('Workflow not deleted',503):securityJson({ok:true});
 }
 if(b.action!=='test')return fail('Invalid action');
 const since=new Date(Date.now()-86400000).toISOString(),today=new Date().toISOString().slice(0,10),end=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
 const result=event==='lead_created'?await s.db.from('leads').select('id',{head:true,count:'exact'}).eq('company_id',s.companyId).gte('created_at',since):
 event==='customer_created'?await s.db.from('customers').select('id',{head:true,count:'exact'}).eq('company_id',s.companyId).gte('created_at',since):
 event==='invoice_overdue'?await s.db.from('invoices').select('id',{head:true,count:'exact'}).eq('company_id',s.companyId).eq('status','Overdue'):
 await s.db.from('bookings').select('id',{head:true,count:'exact'}).eq('company_id',s.companyId).in('status',['Pending','Assigned']).gte('pickup_date',today).lte('pickup_date',end);
 if(result.error||result.count===null)return fail('Test unavailable',503);
 return securityJson({count:result.count,window:event==='lead_created'||event==='customer_created'?'Last 24 hours':event==='pickup_upcoming'?'Next 7 calendar days':'Current records'});
 }catch{return fail('Unable to complete workflow action',503);}
}
