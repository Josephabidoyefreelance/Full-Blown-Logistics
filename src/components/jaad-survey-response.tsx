'use client';
import {useState,useRef} from 'react';
import TurnstileBox from '@/components/turnstile-box';
import {optionsFor,surveyPageCount,surveyPageQuestions,firstMissingQuestion,SURVEY_PAGE_SIZE,type Answers,type SurveyQuestion} from '@/lib/jaad-survey-types';
import {submitSurvey} from '@/lib/jaad-survey-submit';
const field='w-full rounded-lg border border-neutral-300 bg-white p-3 text-sm dark:bg-neutral-900 dark:border-neutral-700';
export default function SurveyResponse({token,revision,title,description,questions,companyName,logo}:{token:string;revision:number;title:string;description:string;questions:SurveyQuestion[];companyName:string;logo:string|null}){
 const [answers,setAnswers]=useState<Answers>({}),[challenge,setChallenge]=useState(''),[reset,setReset]=useState(0),[busy,setBusy]=useState(false),[done,setDone]=useState(false),[error,setError]=useState('');
 const [page,setPage]=useState(0);
 const pages=surveyPageCount(questions.length),last=page===pages-1;
 const pageQuestions=surveyPageQuestions(questions,page);
 const heading=useRef<HTMLHeadingElement>(null);
 const submission=useRef('');
 function go(next:number){setError('');setChallenge('');setPage(next);requestAnimationFrame(()=>{heading.current?.scrollIntoView({block:'start'});heading.current?.focus({preventScroll:true});});}
 function next(){const missing=firstMissingQuestion(pageQuestions,answers);if(missing>=0){setError('Please answer required question '+(page*SURVEY_PAGE_SIZE+missing+1)+'.');return;}go(page+1);}
 const set=(id:string,value:string|string[])=>setAnswers(p=>({...p,[id]:value}));
 async function send(e:React.FormEvent){
  e.preventDefault();if(busy)return;
  if(!last){next();return;}
  const missing=firstMissingQuestion(questions,answers);if(missing>=0){go(Math.floor(missing/SURVEY_PAGE_SIZE));setError('Please answer required question '+(missing+1)+'.');return;}
  if(!challenge){setError('Complete the security check.');return;}
  if(!submission.current)submission.current=crypto.randomUUID();
  setBusy(true);setError('');
  try{const r=await submitSurvey(token,submission.current,answers,challenge,revision);if(r.ok)setDone(true);else setError(r.error||'Response not sent.');}catch{setError('Could not submit. Try again.');}finally{setBusy(false);setChallenge('');setReset(n=>n+1);}
 }
 return <main className="jaad-public-survey min-h-screen bg-neutral-100 px-4 py-8 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100 sm:py-12"><div className="mx-auto max-w-2xl space-y-5">
 <header className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm dark:bg-neutral-900 dark:border-neutral-800">
 <div className="flex min-h-32 items-center justify-center border-b-4 border-red-600 bg-black px-6 py-5 text-center">
 {logo?<img src={logo} alt={companyName+' logo'} className="block h-24 w-auto max-w-full object-contain"/>:<p className="break-words text-xl font-bold text-white">{companyName}</p>}
 </div>
 <div className="p-6 sm:p-7"><h1 className="break-words text-3xl font-bold">{title}</h1>{description&&<p className="mt-3 whitespace-pre-wrap text-neutral-600 dark:text-neutral-300">{description}</p>}</div></header>
 {done?<section className="rounded-2xl border bg-white p-8 dark:bg-neutral-900"><h2 className="text-xl font-bold text-green-700 dark:text-green-400">Thank you. Response received.</h2><p className="mt-2">Your response has been saved and sent to the survey organizer.</p></section>:<form className="space-y-4" onSubmit={send} noValidate>
 {pages>1&&<section className="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900"><div className="flex items-center justify-between gap-3 text-sm"><h2 ref={heading} tabIndex={-1} className="font-semibold outline-none">Page {page+1} of {pages}</h2><span className="text-neutral-500">Questions {page*SURVEY_PAGE_SIZE+1}–{Math.min((page+1)*SURVEY_PAGE_SIZE,questions.length)} of {questions.length}</span></div><progress aria-label="Survey progress" className="mt-3 h-2 w-full accent-red-600" value={page+1} max={pages}/></section>}
 {pageQuestions.map((q,j)=>{const i=page*SURVEY_PAGE_SIZE+j;return <fieldset key={q.id} className="rounded-2xl border border-neutral-200 bg-white p-6 dark:bg-neutral-900 dark:border-neutral-800"><legend className="sr-only">Question {i+1}: {q.label}</legend><div className="mb-4 break-words font-semibold">{q.type==='short'||q.type==='long'?<label htmlFor={q.id}>Question {i+1}: {q.label}</label>:<span>Question {i+1}: {q.label}</span>}{q.required&&<span className="text-red-600"> *</span>}</div>
 {q.type==='short'||q.type==='long'?q.type==='short'?<input id={q.id} className={field} value={String(answers[q.id]||'')} required={q.required} maxLength={300} onChange={e=>set(q.id,e.target.value)}/>:<textarea id={q.id} className={field} rows={5} required={q.required} maxLength={3000} value={String(answers[q.id]||'')} onChange={e=>set(q.id,e.target.value)}/>:<div className={q.type==='rating'?'flex flex-wrap gap-3':'space-y-2'}>{optionsFor(q).map(o=><label key={o} className="flex cursor-pointer items-center gap-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700"><input type={q.type==='multiple'?'checkbox':'radio'} name={q.id} checked={q.type==='multiple'?(Array.isArray(answers[q.id])&&(answers[q.id] as string[]).includes(o)):answers[q.id]===o} onChange={e=>{if(q.type==='multiple'){const current=Array.isArray(answers[q.id])?answers[q.id] as string[]:[];set(q.id,e.target.checked?[...current,o]:current.filter(x=>x!==o));}else set(q.id,o);}}/>{o}</label>)}</div>}</fieldset>;})}
 <section className="rounded-xl border bg-white p-5 dark:bg-neutral-900">{last&&<TurnstileBox action="survey_submit" onToken={setChallenge} resetKey={reset}/>}
 {error&&<p role="alert" className="my-3 text-sm text-red-600">{error}</p>}
 <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
 {page>0?<button type="button" disabled={busy} onClick={()=>go(page-1)} className="rounded-lg border border-neutral-300 px-6 py-3 font-semibold dark:border-neutral-700">Back</button>:<span/>}
 {last?<button type="submit" disabled={busy||!challenge} className="rounded-lg bg-red-600 px-6 py-3 font-semibold text-white disabled:opacity-50">{busy?'Submitting…':'Submit response'}</button>:<button type="submit" className="rounded-lg bg-red-600 px-6 py-3 font-semibold text-white">Next page</button>}
 </div></section></form>}
 <footer className="py-3 text-center text-xs text-neutral-500">Survey supplied by {companyName} · Powered by JAAD CRM</footer></div></main>;
}
