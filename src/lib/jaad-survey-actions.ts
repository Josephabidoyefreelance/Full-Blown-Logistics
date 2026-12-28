'use server';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
import type {Survey,SurveyQuestion,SurveyResults} from '@/lib/jaad-survey-types';
type Portal='internal'|'customer';
async function scope(portal:Portal,expected:string) {
 if(portal!=='internal'&&portal!=='customer') throw new Error('Invalid workspace.');
 const result=await workspaceScope(portal,'support');
 if(!result||expected!==result.companyId+':'+result.userId) throw new Error('Survey access denied.');
 return result;
}
export async function loadSurveys(portal:Portal,expected:string):Promise<Survey[]> {
 const s=await scope(portal,expected);const {data,error}=await s.db.rpc('jaad_surveys_list',{p_company:s.companyId,p_customer:s.customerId});
 if(error) throw new Error('Surveys could not be loaded.');
 return data as Survey[];
}
export async function saveSurvey(portal:Portal,expected:string,id:string|null,title:string,description:string,questions:SurveyQuestion[]) {
 const s=await scope(portal,expected);const {data,error}=await s.db.rpc('jaad_survey_save',{p_company:s.companyId,p_customer:s.customerId,p_id:id,p_title:title,p_description:description,p_questions:questions});
 if(error||!data) throw new Error('Survey not saved. Check all question labels and options.');
 return String(data);
}
export async function setSurveyStatus(portal:Portal,expected:string,id:string,status:'published'|'closed') {
 const s=await scope(portal,expected);const {data,error}=await s.db.rpc('jaad_survey_status',{p_company:s.companyId,p_customer:s.customerId,p_id:id,p_status:status});
 if(error||!data) throw new Error('Survey status could not be changed.');
}
export async function getSurveyResults(portal:Portal,expected:string,id:string):Promise<SurveyResults> {
 const s=await scope(portal,expected);const {data,error}=await s.db.rpc('jaad_survey_results',{p_company:s.companyId,p_customer:s.customerId,p_id:id});
 if(error||!data) throw new Error('Survey results unavailable.');
 return data as SurveyResults;
}
