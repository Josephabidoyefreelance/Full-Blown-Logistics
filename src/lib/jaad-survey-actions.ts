'use server';
import sharp from 'sharp';
import {workspaceScope} from '@/lib/jaad-workspace-scope';
import {validateServerImage} from '@/lib/security/server-image-upload';
import {surveyValidation,type Survey,type SurveyQuestion,type SurveyResults,type SurveyActionResult} from '@/lib/jaad-survey-types';
type Portal='internal'|'customer';
async function scope(portal:Portal,expected:string) {
 if(portal!=='internal'&&portal!=='customer') return null;
 const result=await workspaceScope(portal,'support');
 if(!result||expected!==result.companyId+':'+result.userId) return null;
 return result;
}
const unavailable={ok:false as const,error:'Survey access is unavailable. Check your workspace and sign in again.'};
export async function loadSurveys(portal:Portal,expected:string):Promise<SurveyActionResult<Survey[]>> {
 try {
  const s=await scope(portal,expected);if(!s)return unavailable;
  const {data,error}=await s.db.rpc('jaad_surveys_list',{p_company:s.companyId,p_customer:s.customerId});
  if(error||!Array.isArray(data)){console.error('[JAAD survey list]',error?.code);return {ok:false,error:'Surveys could not be loaded. Please retry.'};}
  return {ok:true,data:data as Survey[]};
 }catch{return unavailable;}
}
export async function saveSurvey(portal:Portal,expected:string,id:string|null,title:string,description:string,questions:SurveyQuestion[],publish:boolean,branding:FormData,expectedRevision:number|null):Promise<SurveyActionResult<Survey>> {
 try{
  const s=await scope(portal,expected);if(!s)return unavailable;
  const validation=surveyValidation(title,description,questions);
  if(validation)return {ok:false,error:validation};
  if((id===null?expectedRevision!==null:!Number.isSafeInteger(expectedRevision)||Number(expectedRevision)<1)||typeof publish!=='boolean'||(id!==null&&!/^[0-9a-f-]{36}$/i.test(id)))return {ok:false,error:'Invalid survey request.'};
  const mode=branding.get('mode');
  if((mode!=='keep'&&mode!=='remove'&&mode!=='replace')||(portal==='internal'&&mode!=='keep'))return {ok:false,error:'Invalid branding selection.'};
  let logo:string|null=null;
  if(mode==='replace'){
   const file=branding.get('logo');
   if(!(file instanceof File))return {ok:false,error:'Choose a company logo.'};
   const verified=await validateServerImage(file);
   if(!verified.ok)return {ok:false,error:verified.error};
   const bytes=await sharp(verified.bytes,{limitInputPixels:16000000}).resize(480,480,{fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer();
   logo=bytes.toString('base64');
   if(logo.length>131072)return {ok:false,error:'Choose a simpler or smaller logo.'};
  }
  const normalized=questions.map(q=>({id:q.id,label:q.label.trim(),type:q.type,required:q.required,options:['single','multiple'].includes(q.type)?q.options.map(x=>x.trim()):[]}));
  const {data,error}=await s.db.rpc('jaad_survey_store_branded_v2',{p_company:s.companyId,p_customer:s.customerId,p_id:id,p_title:title.trim(),p_description:description,p_questions:normalized,p_publish:publish,p_logo_mode:mode,p_logo_webp:logo,p_expected_revision:expectedRevision});
  if(error||!data){console.error('[JAAD survey save]',error?.code);return {ok:false,error:'Survey could not be saved. Verify its title, questions and access, then retry.'};}
  return {ok:true,data:data as Survey};
 }catch(e){console.error('[JAAD survey save failed]',e instanceof Error?e.name:'unknown');return {ok:false,error:'Survey could not be saved. Please try again.'};}
}
export async function setSurveyStatus(portal:Portal,expected:string,id:string,status:'published'|'closed'):Promise<SurveyActionResult<boolean>> {
 try{
  const s=await scope(portal,expected);if(!s)return unavailable;
  const {data,error}=await s.db.rpc('jaad_survey_status',{p_company:s.companyId,p_customer:s.customerId,p_id:id,p_status:status});
  if(error||data!==true)return {ok:false,error:'Survey status could not be changed.'};
  return {ok:true,data:true};
 }catch{return unavailable;}
}
export async function getSurveyResults(portal:Portal,expected:string,id:string,revision:number|null=null):Promise<SurveyActionResult<SurveyResults>> {
 try{
  const s=await scope(portal,expected);if(!s)return unavailable;
  const {data,error}=await s.db.rpc('jaad_survey_results_v3',{p_company:s.companyId,p_customer:s.customerId,p_id:id,p_revision:revision});
  if(error||!data)return {ok:false,error:'Survey results unavailable.'};
  return {ok:true,data:data as SurveyResults};
 }catch{return unavailable;}
}
