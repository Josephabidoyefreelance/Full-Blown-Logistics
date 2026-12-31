import {surveyService,surveyTokenValid} from '@/lib/jaad-survey-public';
import { PublicFooter } from '@/components/homepage/PublicSiteChrome';
import SurveyResponse from '@/components/jaad-survey-response';
export const dynamic='force-dynamic';
export const metadata={title:'Survey',robots:{index:false,follow:false}};
function SurveyShell({children}:{children:React.ReactNode}) {
 return <div className="flex min-h-screen flex-col bg-neutral-100 dark:bg-neutral-950"><div className="flex-1">{children}</div><div className="jaad-home jaad-survey-footer"><style>{`@media(max-width:900px){.jaad-survey-footer .jaad-footer-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}}@media(max-width:650px){.jaad-survey-footer .jaad-footer-grid{grid-template-columns:minmax(0,1fr)}}`}</style><PublicFooter/></div></div>;
}
export default async function PublicSurvey({params}:{params:Promise<{token:string}>}){
 const {token}=await params;
 if(surveyTokenValid(token)){
  try{const {data,error}=await surveyService().rpc('jaad_survey_public',{p_token:token});if(!error&&data){
   const brand=typeof data.company_name==='string'?data.company_name:'Company survey';
   const logo=data.internal_brand===true?'/logo.png':typeof data.logo_webp==='string'&&data.logo_webp.length<=131072&&/^[A-Za-z0-9+/]+={0,2}$/.test(data.logo_webp)?'data:image/webp;base64,'+data.logo_webp:null;
   return <SurveyShell><SurveyResponse key={token+':'+data.revision} token={token} revision={data.revision||1} title={data.title} description={data.description} questions={data.questions} companyName={brand} logo={logo}/></SurveyShell>;
  }}catch{}
 }
 return <SurveyShell><main className="mx-auto max-w-lg p-8"><h1 className="text-2xl font-bold">Survey unavailable</h1><p className="mt-3">This survey is not accepting responses.</p></main></SurveyShell>;
}
