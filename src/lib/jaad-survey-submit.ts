'use server';
import {surveyService,surveyTokenValid} from '@/lib/jaad-survey-public';
import type {Answers} from '@/lib/jaad-survey-types';
export async function submitSurvey(token:string,submissionId:string,answers:Answers,challenge:string,revision:number){
 if(!Number.isSafeInteger(revision)||revision<1||!surveyTokenValid(token)||!surveyTokenValid(submissionId)||typeof challenge!=='string'||!challenge||challenge.length>2048||!answers||typeof answers!=='object'||Buffer.byteLength(JSON.stringify(answers),'utf8')>660000) return {error:'Check your answers and complete the security check.'};
 const secret=process.env.TURNSTILE_SECRET_KEY||process.env.TURNSTILE_SECRET;
 if(!secret) return {error:'Survey security is temporarily unavailable.'};
 try {
   const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret,response:challenge}),cache:'no-store',signal:AbortSignal.timeout(10000)});
   const result=await response.json();
   if(!response.ok||result.success!==true||result.action!=='survey_submit'||!['jaadlogistics.com','www.jaadlogistics.com'].includes(result.hostname)) return {error:'Security check expired. Please retry.'};
   const {data,error}=await surveyService().rpc('jaad_survey_submit_v2',{p_token:token,p_submission:submissionId,p_answers:answers,p_revision:revision});
   if(error||data!==true) return {error:'This form may have been updated, closed, or contain invalid answers. If it was updated, reopen the original link for the latest version.'};
   return {ok:true};
 }catch{return {error:'Submission unavailable. Please try again.'};}
}
