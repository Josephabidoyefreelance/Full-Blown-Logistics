export type SurveyQuestion = { id:string; label:string; type:'short'|'long'|'single'|'multiple'|'rating'|'yesno'; required:boolean; options:string[] };
export type Survey = {id:string; title:string; description:string; questions:SurveyQuestion[]; status:'draft'|'published'|'closed'; public_token:string; responses:number; revision:number; created_at:string; has_logo?:boolean};
export type Answers = Record<string,string|string[]>;
export type SurveyTextStats = {answered:number;top:{label:string;n:number}[];other:number};
export type SurveyResults = {total:number;all_total:number;revision:number;current_revision:number;title:string;questions:SurveyQuestion[];versions:{revision:number;title:string}[];counts:Record<string,Record<string,number>>;text_counts?:Record<string,SurveyTextStats>;recent:{id:number;submitted_at:string;answers:Answers}[]};
export const SURVEY_TYPES = {'short':'Short text','long':'Long answer','single':'Single choice','multiple':'Multiple choice','rating':'Rating (1–5)','yesno':'Yes / No'} as const;
export const optionsFor = (q:SurveyQuestion) => q.type==='rating'?['1','2','3','4','5']:q.type==='yesno'?['Yes','No']:q.options;

export type SurveyActionResult<T> = {ok:true;data:T}|{ok:false;error:string};
export const SURVEY_PAGE_SIZE=10;
export const SURVEY_MAX_QUESTIONS=50;
export const surveyPageCount=(n:number)=>Math.max(1,Math.ceil(n/SURVEY_PAGE_SIZE));
export const surveyPageQuestions=(q:SurveyQuestion[],page:number)=>q.slice(page*SURVEY_PAGE_SIZE,(page+1)*SURVEY_PAGE_SIZE);
export const firstMissingQuestion=(questions:SurveyQuestion[],answers:Answers)=>questions.findIndex(q=>q.required&&(Array.isArray(answers[q.id])?(answers[q.id] as string[]).length===0:!String(answers[q.id]||'').trim()));
export const SURVEY_ORIGIN='https://www.jaadlogistics.com';
export const surveyLink=(token:string)=>SURVEY_ORIGIN+'/survey/'+token;
export function surveyValidation(title:string,description:string,questions:SurveyQuestion[]):string|null {
 if(typeof title!=='string'||!title.trim()||title.trim().length>150)return 'Enter a survey title (up to 150 characters).';
 if(typeof description!=='string'||description.length>3000)return 'Description must be 3,000 characters or fewer.';
 if(!Array.isArray(questions)||questions.length<1||questions.length>SURVEY_MAX_QUESTIONS)return 'Add between 1 and '+SURVEY_MAX_QUESTIONS+' questions.';
 const ids=new Set<string>();
 for(let i=0;i<questions.length;i++){
  const q=questions[i];
  if(!q||typeof q.id!=='string'||!/^[0-9a-f-]{36}$/i.test(q.id)||ids.has(q.id)||typeof q.label!=='string'||!q.label.trim()||q.label.trim().length>300||!Object.prototype.hasOwnProperty.call(SURVEY_TYPES,q.type)||typeof q.required!=='boolean'||!Array.isArray(q.options))return 'Complete question '+(i+1)+'.';
  ids.add(q.id);
  if(['single','multiple'].includes(q.type)){
   if(q.options.length<2||q.options.length>12||q.options.some(x=>typeof x!=='string'||!x.trim()||x.trim().length>150)||new Set(q.options.map(x=>x.trim())).size!==q.options.length)return 'Question '+(i+1)+' needs 2–12 distinct, non-empty options.';
  }
 }
 return null;
}
