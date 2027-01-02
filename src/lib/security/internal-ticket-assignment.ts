import 'server-only';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
import {createServiceRoleClient} from '@/lib/admin-security';
import {after} from 'next/server';
import {readBoundedJson} from './bounded-json';

type Scope = NonNullable<Awaited<ReturnType<typeof workspaceScope>>>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function internalTicketDirectory(){
 const scope=await workspaceScope('internal','support');
 if(!scope)return {error:'Unauthorized.',members:[]};
 const result=await scope.db.rpc('jaad_team_chat_directory',{p_company_id:scope.companyId,p_search:'',p_offset:0});
 if(result.error||!Array.isArray(result.data))return {error:'Staff list unavailable.',members:[]};
 return {error:null,members:result.data.filter(m=>uuid.test(m.user_id)).map(m=>({id:String(m.user_id),name:String(m.display_name||'Staff member')}))};
}

export async function prepareTicketAssignment(scope:Scope,id:string){
 if(!id)return {id:null,thread:null,error:null};
 if(!uuid.test(id))return {id:null,thread:null,error:'Invalid staff member.'};
 const thread=await scope.db.rpc('jaad_team_chat_get_or_create_direct',{p_company_id:scope.companyId,p_other_user_id:id});
 if(thread.error||typeof thread.data!=='string')return {id:null,thread:null,error:'Choose an active staff member from your company.'};
 return {id,thread:thread.data,error:null};
}

export async function notifyTicketAssignment(scope:Scope,assignee:string,thread:string,id:string,ticketNo:string){
 // The original actor's verified, company-scoped session posts the direct notice.
 const link='https://www.jaadlogistics.com/support?view=tickets&ticket='+id;
 const body='You have been assigned ticket '+ticketNo+'.\n'+link;
 const posted=await scope.db.rpc('jaad_team_chat_send',{p_company_id:scope.companyId,p_conversation_id:thread,p_message_id:id,p_body:body});
 // Send email after the request, never delay the ticket-creation response.
 // No customer content, credentials, or raw provider diagnostics in email or logs.
 if(process.env.RESEND_API_KEY&&process.env.EMAIL_FROM){
  after(async()=>{
   try{
    const db=createServiceRoleClient();
    const [target,identity]=await Promise.all([
     db.from('profiles').select('id,email,status').eq('id',assignee).eq('company_id',scope.companyId).maybeSingle(),
     db.auth.admin.getUserById(assignee),
    ]);
    const email=identity.data.user?.email;
    if(!target.data||target.error||identity.error||target.data.status!=='Active'||!email||!identity.data.user?.email_confirmed_at||email.toLowerCase()!==String(target.data.email).toLowerCase())return;
    const res=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'jaad-ticket-assignment/'+id},body:JSON.stringify({from:process.env.EMAIL_FROM,to:[email],subject:'Ticket assigned: '+ticketNo,text:body+'\nSign in to JAAD CRM to view the ticket.'}),signal:AbortSignal.timeout(8000),redirect:'error'});
    if(!res.ok){console.warn('Ticket email not accepted',res.status);return;}
    await readBoundedJson(res,16384);
   }catch{console.warn('Ticket email acceptance not confirmed');}
  });
 }
 return posted.error?'Ticket saved and assigned, but the Teams notice could not be confirmed.':null;
}
