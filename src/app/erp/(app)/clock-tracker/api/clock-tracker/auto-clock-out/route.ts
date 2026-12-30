import { workspaceScope } from '@/lib/jaad-workspace-scope';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){
  let entryId='';
  try { const body=await request.json(); entryId=typeof body?.entryId==='string'?body.entryId:''; } catch { return Response.json({error:'Invalid request.'},{status:400}); }
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entryId))return Response.json({error:'Invalid session ID.'},{status:400});
  const scope=await workspaceScope('internal','clock');
  if(!scope)return Response.json({error:'Clock access denied.'},{status:403});
  const result=await scope.db.rpc('jaad_stage10_clock_transition',{p_company:scope.companyId,p_customer:scope.customerId,p_entry:entryId,p_operation:'out',p_notes:'Automatically clocked out because the JAAD ERP tab was left or hidden.'});
  if(result.error)return Response.json({error:'Could not close the active session.'},{status:500});
  return Response.json({ok:true,closed:result.data===true});
}
