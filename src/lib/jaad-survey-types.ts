export type SurveyQuestion = { id:string; label:string; type:'short'|'long'|'single'|'multiple'|'rating'|'yesno'; required:boolean; options:string[] };
export type Survey = {id:string; title:string; description:string; questions:SurveyQuestion[]; status:'draft'|'published'|'closed'; public_token:string; responses:number; created_at:string};
export type Answers = Record<string,string|string[]>;
export type SurveyResults = {total:number;counts:Record<string,Record<string,number>>;recent:{id:number;submitted_at:string;answers:Answers}[]};
export const SURVEY_TYPES = {'short':'Short text','long':'Long answer','single':'Single choice','multiple':'Multiple choice','rating':'Rating (1–5)','yesno':'Yes / No'} as const;
export const optionsFor = (q:SurveyQuestion) => q.type==='rating'?['1','2','3','4','5']:q.type==='yesno'?['Yes','No']:q.options;
