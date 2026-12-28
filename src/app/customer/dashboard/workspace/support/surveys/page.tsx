import Surveys from '@/components/jaad-surveys';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
import type {Survey} from '@/lib/jaad-survey-types';
export const dynamic='force-dynamic';
export default async function SurveysPage(){
 const scope=await workspaceScope('customer','support');
 if(!scope)return <p role="alert">Survey access denied.</p>;
 const {data,error}=await scope.db.rpc('jaad_surveys_list',{p_company:scope.companyId,p_customer:scope.customerId});
 if(error)return <p role="alert">Surveys temporarily unavailable.</p>;
 return <Surveys key={scope.companyId+':'+scope.userId} scopeKey={scope.companyId+':'+scope.userId} initial={data as Survey[]} portal="customer" companyName={scope.companyName}/>;
}
