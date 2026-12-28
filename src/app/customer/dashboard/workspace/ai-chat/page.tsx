import AIAssistant from '@/components/jaad-ai-assistant';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
export default async function AIPage() {
  const scope = await workspaceScope('customer', 'ai-chat');
  if (!scope) return <p role="alert">AI Assistant is unavailable for this account. Verify access and subscription.</p>;
  const storageKey = 'jaad-ai-projects-v2:customer:'+scope.companyId+':'+scope.userId;
  const {data,error} = await scope.db.rpc("jaad_stage10_ai_projects_read",{p_company:scope.companyId,p_customer:scope.customerId});
  if(error) return <p role="alert">AI chat history is temporarily unavailable.</p>;
  return <AIAssistant initialProjects={Array.isArray(data)?data:[]} key={storageKey} storageKey={storageKey} portal="customer" />;
}
