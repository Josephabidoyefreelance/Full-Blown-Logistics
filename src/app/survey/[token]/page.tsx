import {surveyService,surveyTokenValid} from '@/lib/jaad-survey-public';
import SurveyResponse from '@/components/jaad-survey-response';
export const dynamic='force-dynamic';
export const metadata={title:'Survey',robots:{index:false,follow:false}};
export default async function PublicSurvey({params}:{params:Promise<{token:string}>}){
 const {token}=await params;
 if(surveyTokenValid(token)){
  try{const {data,error}=await surveyService().rpc('jaad_survey_public',{p_token:token});if(!error&&data)return <SurveyResponse token={token} title={data.title} description={data.description} questions={data.questions}/>;}catch{}
 }
 return <main className="mx-auto max-w-lg p-8"><h1 className="text-2xl font-bold">Survey unavailable</h1><p className="mt-3">This survey is not accepting responses.</p></main>;
}
