import 'server-only';
import { createServiceRoleClient } from '@/lib/admin-security';
import { platformSecurityAccess } from './platform-security-access';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { workspaceScope } from '@/lib/jaad-workspace-scope';
import { createClient } from '@/lib/supabase/server';
export type Portal='internal'|'customer';
export async function campaignAccess(portal:Portal) {
 if(portal==='internal'){
  const access=await platformSecurityAccess();
  const scope=await workspaceScope('internal','support');
  if(!access||!scope||scope.userId!==access.actor.id)return null;
  return {scopeKey:'internal:'+scope.companyId,companyId:scope.companyId,userId:scope.userId,companyName:scope.companyName,db:scope.db,admin:access.admin,configure:true,portal};
 }
 const a=await requireCustomerModule('support');
 if(!a.ok)return null;
 return {scopeKey:'customer:'+a.context.customerId+':'+a.context.companyId,companyId:a.context.companyId,userId:a.context.userId,companyName:a.context.companyName,db:await createClient(),admin:createServiceRoleClient(),configure:a.context.isCustomerOwner,portal};
}
export async function workflowAccess(portal:Portal){
 for(const module of ['crm','customers','finance','shipments'] as const){
  const scope=await workspaceScope(portal,module);
  if(scope)return {...scope,scopeKey:portal==='internal'?'internal:'+scope.companyId:'customer:'+scope.customerId+':'+scope.companyId,admin:createServiceRoleClient()};
 }
 return null;
}
