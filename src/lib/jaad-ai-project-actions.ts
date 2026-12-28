'use server';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
export async function saveAiProjects(portal:'customer'|'internal',expectedScope:string,projects:unknown){
 if(portal!=='customer'&&portal!=='internal')return false;
 if(!Array.isArray(projects)||JSON.stringify(projects).length>1000000)return false;
 const s=await workspaceScope(portal,'ai-chat');
 if(!s||expectedScope!=='jaad-ai-projects-v2:'+portal+':'+s.companyId+':'+s.userId)return false;
 const {data,error}=await s.db.rpc('jaad_stage10_ai_projects_write',{p_company:s.companyId,p_customer:s.customerId,p_projects:projects});
 return !error&&data===true;
}
