'use client';
import {useEffect,useRef,useState} from 'react';
import {saveSurvey,setSurveyStatus,getSurveyResults} from '@/lib/jaad-survey-actions';
import {SURVEY_TYPES,SURVEY_MAX_QUESTIONS,SURVEY_PAGE_SIZE,surveyPageCount,surveyPageQuestions,optionsFor,surveyLink,surveyValidation,type Survey,type SurveyQuestion,type SurveyResults,type SurveyTextStats} from '@/lib/jaad-survey-types';
const input='rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900';
const card='rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900';
const button='rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800 disabled:opacity-50';
const primary='rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50';
const colors=['#15803d','#2563eb','#d97706','#dc2626','#7c3aed','#0891b2','#db2777','#64748b','#65a30d','#f97316','#4f46e5','#0f766e'];
type ChartKind='donut'|'pie'|'bar';
const newQuestion=():SurveyQuestion=>({id:crypto.randomUUID(),label:'',type:'short',required:true,options:['Option 1','Option 2']});
export default function Surveys({initial,portal,companyName,scopeKey}:{initial:Survey[];portal:'customer'|'internal';companyName:string;scopeKey:string}){
 const [surveys,setSurveys]=useState(initial),[active,setActive]=useState<Survey|null>(null),[mode,setMode]=useState<'list'|'edit'|'results'>('list'),[title,setTitle]=useState(''),[description,setDescription]=useState(''),[questions,setQuestions]=useState<SurveyQuestion[]>([]),[results,setResults]=useState<SurveyResults|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[chart,setChart]=useState<ChartKind>('donut');
 const [shared,setShared]=useState<Survey|null>(null),[logoMode,setLogoMode]=useState<'keep'|'remove'|'replace'>('keep'),[logoFile,setLogoFile]=useState<File|null>(null),[logoPreview,setLogoPreview]=useState(''),[uploadError,setUploadError]=useState('');
 const [editPage,setEditPage]=useState(0),[resultRevision,setResultRevision]=useState<number|null>(null);
 const editorPages=surveyPageCount(questions.length);
 const safeEditPage=Math.min(editPage,editorPages-1);
 const editingPublished=!!active&&active.status!=='draft';
 const sending=useRef(false);
 useEffect(()=>{if(!logoFile){setLogoPreview('');return;}const url=URL.createObjectURL(logoFile);setLogoPreview(url);return()=>URL.revokeObjectURL(url);},[logoFile]);
 const activeId=active?.id;
 useEffect(()=>{
  if(mode!=='results'||!activeId)return;
  let cancelled=false,running=false;
  const timer=window.setInterval(async()=>{
   if(cancelled||running||sending.current||document.visibilityState!=='visible')return;
   running=true;
   try{const r=await getSurveyResults(portal,scopeKey,activeId,resultRevision);if(!cancelled){if(r.ok){setResults(r.data);setNotice('');setSurveys(old=>old.map(x=>x.id===activeId?{...x,responses:r.data.all_total}:x));}else{setResults(null);setNotice(r.error);}}}catch{if(!cancelled){setResults(null);setNotice('Survey results could not be refreshed.');}}finally{running=false;}
  },15000);
  return()=>{cancelled=true;window.clearInterval(timer);};
 },[mode,activeId,portal,scopeKey,resultRevision]);
 async function act(fn:()=>Promise<void>){
  if(sending.current)return;sending.current=true;setBusy(true);setNotice('');
  try{await fn();}catch{setNotice('Operation could not be completed. Please retry.');}finally{sending.current=false;setBusy(false);}
 }
 function updateSurvey(s:Survey){setSurveys(old=>[s,...old.filter(x=>x.id!==s.id)].sort((a,b)=>b.created_at.localeCompare(a.created_at)));}
 function edit(s:Survey|null){setEditPage(0);setActive(s);setShared(null);setTitle(s?.title||'');setDescription(s?.description||'');setQuestions(s?.questions||[newQuestion()]);setLogoMode('keep');setLogoFile(null);setUploadError('');setMode('edit');setNotice('');}
 function change(id:string,values:Partial<SurveyQuestion>){setQuestions(q=>q.map(x=>x.id===id?{...x,...values}:x));}
 function chooseLogo(file:File|undefined){
  if(!file)return;
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>3*1024*1024||file.size<=0){setUploadError('Choose a PNG, JPEG or WebP image up to 3 MB.');return;}
  setUploadError('');setLogoMode('replace');setLogoFile(file);
 }
 async function save(publish:boolean){
  if(sending.current)return;
  const validation=surveyValidation(title,description,questions);
  if(validation){setNotice(validation);const m=validation.match(/question (\d+)/i);if(m)setEditPage(Math.floor((Number(m[1])-1)/SURVEY_PAGE_SIZE));return;}
  if(uploadError){setNotice(uploadError);return;}
  sending.current=true;setBusy(true);setNotice('');
  const branding=new FormData();branding.set('mode',logoMode);if(logoMode==='replace'&&logoFile)branding.set('logo',logoFile);
  try{
   const job=saveSurvey(portal,scopeKey,active?.id||null,title,description,questions,publish,branding,active?.revision??null);
   // Start the clipboard request in the user gesture, not after the network round trip.
   let attempted:Promise<boolean>|null=null;
   if(publish&&!editingPublished&&navigator.clipboard?.write&&typeof ClipboardItem!=='undefined'){
    try{
     const content=job.then(r=>{if(!r.ok)throw new Error('Not published');return new Blob([surveyLink(r.data.public_token)],{type:'text/plain'});});
     void content.catch(()=>{});
     attempted=navigator.clipboard.write([new ClipboardItem({'text/plain':content})]).then(()=>true,()=>false);
    }catch{}
   }
   const result=await job;
   if(!result.ok){setNotice(result.error);return;}
   updateSurvey(result.data);setMode('list');setLogoFile(null);
   if(editingPublished){if(result.data.status==='published')setShared(result.data);setNotice('Survey updated. The original link and earlier responses have been preserved.');return;}
   if(!publish){setNotice('Draft saved.');return;}
   setShared(result.data);setNotice('Survey published. Your unique link is ready.');
   let copied=attempted?await attempted:false;
   if(!copied){try{await navigator.clipboard.writeText(surveyLink(result.data.public_token));copied=true;}catch{}}
   if(copied)setNotice('Survey published and link copied to clipboard.');
   else setNotice('Survey published. Use Copy link if your browser blocked automatic copying.');
  }catch{setNotice('Survey could not be saved or published. Please retry.');}finally{sending.current=false;setBusy(false);}
 }
 async function showResults(s:Survey,revision:number|null=null){await act(async()=>{const result=await getSurveyResults(portal,scopeKey,s.id,revision);if(!result.ok){setResults(null);setNotice(result.error);return;}setActive(s);setResultRevision(revision);setResults(result.data);setSurveys(old=>old.map(x=>x.id===s.id?{...x,responses:result.data.all_total}:x));setMode('results');});}
 async function copy(s:Survey){try{await navigator.clipboard.writeText(surveyLink(s.public_token));setNotice('Survey link copied.');}catch{setNotice('Copy was blocked by your browser. Select the link and press Ctrl+C.');}}
 async function toggleStatus(s:Survey){
  await act(async()=>{const next=s.status==='published'?'closed':'published';const result=await setSurveyStatus(portal,scopeKey,s.id,next);if(!result.ok){setNotice(result.error);return;}updateSurvey({...s,status:next});if(next==='closed'&&shared?.id===s.id)setShared(null);setNotice(next==='closed'?'Survey closed.':'Survey reopened.');});
 }
 return <main className="space-y-5">
  <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold">Surveys</h1><p className="text-sm text-neutral-500">{companyName} · Forms, feedback and response analysis</p></div>{mode==='list'?<button className={primary} disabled={busy} onClick={()=>edit(null)}>+ Create survey</button>:<button className={button} disabled={busy} onClick={()=>{setMode('list');setNotice('');}}>Back to surveys</button>}</header>
  {notice&&<p role="status" className="rounded-lg border border-neutral-300 bg-neutral-50 p-3 text-sm dark:bg-neutral-900">{notice}</p>}
  {mode==='list'&&<>
   {shared&&<section className={card+' border-green-500'}><h2 className="font-semibold text-green-700 dark:text-green-400">Published · {shared.title}</h2><p className="mt-1 text-sm text-neutral-500">Anyone with this link can fill the survey. Responses are available only in your workspace.</p><div className="mt-3 flex flex-wrap gap-2"><input aria-label="Published survey link" className={input+' min-w-0 flex-1'} readOnly value={surveyLink(shared.public_token)} onFocus={e=>e.target.select()}/><button className={primary} onClick={()=>void copy(shared)}>Copy link</button><a className={button} href={surveyLink(shared.public_token)} target="_blank" rel="noopener noreferrer">Open form ↗</a><button className={button} disabled={busy} onClick={()=>void showResults(shared)}>View responses</button></div></section>}
   <div className="grid gap-3 sm:grid-cols-3">{[['Surveys',surveys.length],['Accepting responses',surveys.filter(s=>s.status==='published').length],['Responses (listed surveys)',surveys.reduce((n,s)=>n+Number(s.responses||0),0)]].map(([l,n])=><div className={card} key={l}><p className="text-sm text-neutral-500">{l}</p><p className="mt-2 text-3xl font-bold">{n}</p></div>)}</div>
   <section className={card}>
    {surveys.length===0?<div className="py-12 text-center"><h2 className="font-semibold">Create your first survey</h2><p className="mt-2 text-sm text-neutral-500">Collect feedback with a link and see your responses here.</p></div>:surveys.map(s=><article key={s.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 py-4 last:border-0 dark:border-neutral-800"><div className="min-w-0 flex-1"><h2 className="break-words font-semibold">{s.title}</h2><p className="text-xs text-neutral-500">{s.status} · {s.responses} responses · {s.questions.length} questions</p>{s.status==='published'&&<input aria-label="Survey link" className={input+' mt-2 w-full max-w-md'} readOnly value={surveyLink(s.public_token)} onFocus={e=>e.target.select()}/>}</div><div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={()=>edit(s)}>Edit</button>{s.status!=='draft'&&<button className={button} onClick={()=>void showResults(s)} disabled={busy}>View responses</button>}{s.status==='published'&&<><button className={button} onClick={()=>void copy(s)}>Copy link</button><a className={button} href={surveyLink(s.public_token)} target="_blank" rel="noopener noreferrer">Open form ↗</a></>}{s.status!=='draft'&&<button className={button} disabled={busy} onClick={()=>void toggleStatus(s)}>{s.status==='published'?'Close':'Reopen'}</button>}</div></article>)}
   </section>
  </>}
  {mode==='edit'&&<form className="space-y-4" noValidate onSubmit={e=>{e.preventDefault();const trigger=(e.nativeEvent as SubmitEvent).submitter;void save(trigger?.getAttribute('value')==='publish');}}>
   <section className={card+' space-y-3'}><label className="block font-semibold">Survey title<input required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)} className={input+' mt-2 block w-full'} placeholder="Customer satisfaction survey"/></label><label className="block text-sm font-semibold">Description<textarea maxLength={3000} className={input+' mt-2 block w-full'} rows={3} value={description} onChange={e=>setDescription(e.target.value)}/></label></section>
   <section className={card+' space-y-3'}><h2 className="font-semibold">Public form branding</h2><div className="space-y-4"><div className="grid min-h-28 place-items-center rounded-xl border-b-4 border-red-600 bg-black px-6 py-4">{portal==='internal'?<img src="/logo.png" alt="JAAD Logistics" className="h-20 w-auto max-w-full object-contain"/>:logoPreview?<img src={logoPreview} alt="Selected logo preview" className="h-20 w-auto max-w-full object-contain"/>:<span className="px-2 text-center text-xs text-white">{active?.has_logo&&logoMode==='keep'?'Saved logo':companyName.slice(0,40)}</span>}</div><div className="min-w-0"><p className="text-sm text-neutral-500">{portal==='internal'?'Your public survey uses the official JAAD Logistics logo.':'Add your logo to the centered black survey banner. Your company name is used when no logo is selected.'}</p>{portal==='customer'&&<div className="mt-2 flex flex-wrap gap-2"><label className={button+' cursor-pointer'}>Choose logo<input className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{chooseLogo(e.target.files?.[0]);e.target.value='';}}/></label>{(logoFile||active?.has_logo)&&<button type="button" disabled={busy} className={button} onClick={()=>{setLogoMode('remove');setLogoFile(null);setUploadError('');}}>Remove logo</button>}</div>}</div></div>{portal==='customer'&&<p className="text-xs text-neutral-500">PNG, JPEG or WebP, up to 3 MB.</p>}{uploadError&&<p role="alert" className="text-sm text-red-600">{uploadError}</p>}</section>
   {editorPages>1&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700"><span className="text-sm font-semibold">Question page {safeEditPage+1} of {editorPages}</span><div className="flex gap-2"><button type="button" className={button} disabled={safeEditPage===0||busy} onClick={()=>setEditPage(safeEditPage-1)}>Back</button><button type="button" className={button} disabled={safeEditPage===editorPages-1||busy} onClick={()=>setEditPage(safeEditPage+1)}>Next page</button></div></div>}
   {surveyPageQuestions(questions,safeEditPage).map((q,j)=>{const i=safeEditPage*SURVEY_PAGE_SIZE+j;return <section className={card+' space-y-3 border-l-4 border-l-red-500'} key={q.id}><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-neutral-500">Question {i+1}</span><select className={input+' ml-auto'} value={q.type} onChange={e=>change(q.id,{type:e.target.value as SurveyQuestion['type']})}>{Object.entries(SURVEY_TYPES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><button type="button" className={button} disabled={i===0} onClick={()=>setQuestions(x=>{const y=[...x];[y[i-1],y[i]]=[y[i],y[i-1]];return y;})}>↑</button><button type="button" className={button} disabled={questions.length===1} onClick={()=>setQuestions(x=>x.filter(v=>v.id!==q.id))}>Remove</button></div><input className={input+' w-full'} aria-label={'Question '+(i+1)} required value={q.label} maxLength={300} placeholder="Enter your question" onChange={e=>change(q.id,{label:e.target.value})}/>{['single','multiple'].includes(q.type)&&<div className="space-y-2">{q.options.map((v,j)=><div className="flex gap-2" key={j}><input required className={input+' flex-1'} value={v} maxLength={150} onChange={e=>change(q.id,{options:q.options.map((x,k)=>k===j?e.target.value:x)})}/><button type="button" className={button} disabled={q.options.length<=2} onClick={()=>change(q.id,{options:q.options.filter((_,k)=>k!==j)})}>×</button></div>)}<button type="button" className={button} disabled={q.options.length>=12} onClick={()=>change(q.id,{options:[...q.options,'']})}>+ Option</button></div>}<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={q.required} onChange={e=>change(q.id,{required:e.target.checked})}/> Required</label></section>;})}
   <div className="flex flex-wrap gap-2"><button type="button" disabled={busy||questions.length>=SURVEY_MAX_QUESTIONS} className={button} onClick={()=>{setEditPage(Math.floor(questions.length/SURVEY_PAGE_SIZE));setQuestions(q=>[...q,newQuestion()]);}}>+ Add question</button>{editingPublished?<button className={primary} type="submit" value="publish" disabled={busy}>{busy?'Saving…':'Save changes'}</button>:<><button className={button} disabled={busy} type="submit" value="draft">Save draft</button><button className={primary} type="submit" value="publish" disabled={busy}>{busy?'Saving…':'Publish & get link'}</button></>}</div><p className="text-xs text-neutral-500">{editingPublished?'Saving changes keeps the original survey link and current open/closed status. Earlier responses remain available by version.':'Published forms can be edited later without changing their link.'}</p>
  </form>}
  {mode==='results'&&active&&!results&&<section className={card}><p className="text-sm">Survey results are unavailable. Refresh to verify your access.</p><button className={button+' mt-3'} onClick={()=>void showResults(active,resultRevision)} disabled={busy}>Refresh</button></section>}
  {mode==='results'&&active&&results&&<><section className={card}><div className="flex flex-wrap justify-between gap-2"><div><h2 className="text-xl font-bold">{results.title}</h2><p className="mt-1 text-sm text-neutral-500">{results.total} responses in this version · {results.all_total} overall</p></div><div className="flex items-start gap-2"><button className={button} onClick={()=>void showResults(active,resultRevision)} disabled={busy}>Refresh</button>{results.versions.length>1&&<select aria-label="Survey version" className={input} value={resultRevision??''} onChange={e=>void showResults(active,e.target.value?Number(e.target.value):null)}><option value="">Latest version ({results.current_revision})</option>{results.versions.filter(v=>v.revision!==results.current_revision||resultRevision===v.revision).map(v=><option key={v.revision} value={v.revision}>Version {v.revision}</option>)}</select>}<select aria-label="Response chart style" className={input} value={chart} onChange={e=>setChart(e.target.value as ChartKind)}><option value="donut">Donut chart</option><option value="pie">Pie chart</option><option value="bar">Bar chart</option></select></div></div></section><SurveyCharts questions={results.questions} results={results} chart={chart}/>
  <section className={card}><h2 className="font-semibold">Recent responses</h2><p className="text-xs text-neutral-500">Latest 100 responses for the selected version. Charts use all submissions for that version. Automatically checks for new responses every 15 seconds while this page is open.</p><div className="mt-4 space-y-3">{results.recent.length===0&&<p className="py-5 text-center text-sm text-neutral-500">No responses yet. Share the survey link to begin collecting feedback.</p>}{results.recent.map(r=><details key={r.id} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-700"><summary className="cursor-pointer text-sm font-semibold">{new Date(r.submitted_at).toLocaleString()}</summary><dl className="mt-3 space-y-3">{results.questions.map((q,i)=><div key={q.id}><dt className="text-xs font-semibold text-neutral-500">Question {i+1}: {q.label}</dt><dd className="break-words whitespace-pre-wrap text-sm">{Array.isArray(r.answers[q.id])?(r.answers[q.id] as string[]).join(', '):r.answers[q.id]||'—'}</dd></div>)}</dl></details>)}</div></section></>}
 </main>;
}
export function SurveyCharts({questions,results,chart}:{questions:SurveyQuestion[];results:SurveyResults;chart:ChartKind}){
 return <div className="grid gap-4 xl:grid-cols-2">{questions.map((q,i)=><QuestionChart key={q.id} q={q} index={i} counts={results.counts[q.id]||{}} textStats={results.text_counts?.[q.id]} textAvailable={results.total===0 || results.text_counts!=null} chart={chart}/>)}</div>;
}
// Pure presentation: all data comes from the authenticated, tenant-scoped results RPC.
export function QuestionChart({q,index,counts,textStats,textAvailable,chart}:{q:SurveyQuestion;index:number;counts:Record<string,number>;textStats?:SurveyTextStats;textAvailable:boolean;chart:ChartKind}){
 const isText=q.type==='short'||q.type==='long';
 const ratingColors=['#dc2626','#ea580c','#d97706','#65a30d','#15803d'];
 const values=isText
  ? [...(textStats?.top||[]).map((v,i)=>({label:v.label,n:Number(v.n),color:colors[i%colors.length]})),...(Number(textStats?.other||0)>0?[{label:'Other written answers',n:Number(textStats?.other),color:'#64748b'}]:[])]
  : optionsFor(q).map((label,i)=>({label,n:Number(Object.prototype.hasOwnProperty.call(counts,label)?counts[label]:0)||0,color:q.type==='rating'?ratingColors[i]:colors[i%colors.length]}));
 const sum=values.reduce((n,v)=>n+v.n,0);
 const positive=Number(counts['4']||0)+Number(counts['5']||0),negative=Number(counts['1']||0)+Number(counts['2']||0),neutral=Number(counts['3']||0);
 let cursor=0;
 const stops=values.filter(v=>v.n>0).map(v=>{const start=cursor;cursor+=sum?v.n/sum*100:0;return v.color+' '+start+'% '+cursor+'%';});
 const denominator=q.type==='multiple'?'selections':'answers';
 const chartBackground=sum>0?'conic-gradient('+stops.join(', ')+')':undefined;
 return <section className={card+' min-w-0'}>
  <h3 className="break-words font-semibold">Question {index+1}: {q.label}</h3>
  <p className="mt-1 text-xs text-neutral-500">{sum} {denominator}{isText?' · Most frequent exact written answers':q.type==='multiple'?' · Percentages are of all selections':''}</p>
  {isText&&!textAvailable?<p role="status" className="mt-4 text-sm text-neutral-500">Written-answer aggregation failed. Refresh the survey to retry; comments are shown below.</p>:<>
  {chart!=='bar'&&<div className="my-5 flex justify-center">
   <div role="img" aria-label={sum?values.filter(v=>v.n>0).map(v=>v.label+': '+v.n+' ('+(v.n/sum*100).toFixed(1)+'%)').join('; '):'No answers yet'} className="relative grid h-48 w-48 shrink-0 place-items-center rounded-full bg-neutral-200 dark:bg-neutral-700" style={{background:chartBackground}}>
    {chart==='donut'&&<div aria-hidden="true" className="flex h-32 w-32 flex-col items-center justify-center rounded-full bg-white text-center shadow-sm dark:bg-neutral-900"><span className="text-3xl font-bold tabular-nums">{sum}</span><span className="text-xs text-neutral-500">{denominator}</span></div>}
   </div>
  </div>}
  {sum===0&&<p className="py-2 text-center text-sm text-neutral-500">No answers yet.</p>}
  {values.length>0&&<div className="space-y-3">{values.map((v,i)=><div key={i}><div className="flex items-start justify-between gap-3 text-sm"><span className="flex min-w-0 items-start gap-2"><span className="mt-1 h-3 w-3 shrink-0 rounded-sm" style={{background:v.color}}/><span className="min-w-0 break-words whitespace-pre-wrap [overflow-wrap:anywhere]">{v.label}</span></span><span className="shrink-0 tabular-nums">{v.n} · {sum?(v.n/sum*100).toFixed(1):'0.0'}%</span></div>{chart==='bar'&&<div className="mt-1 h-2 rounded-full bg-neutral-200 dark:bg-neutral-800"><div className="h-2 rounded-full" style={{width:(sum?v.n/sum*100:0)+'%',background:v.color}}/></div>}</div>)}</div>}
  {isText&&sum>0&&<p className="mt-4 text-xs text-neutral-500">Identical answers are grouped (ignoring surrounding spaces); up to eight common answers are shown separately. Read the written comments below for context. This is not a sentiment score.</p>}
  </>}
  {q.type==='rating'&&sum>0&&<div className="mt-5 rounded-lg bg-neutral-50 p-3 text-sm dark:bg-neutral-800"><p><span className="font-semibold text-green-700 dark:text-green-400">{positive} positive (4–5)</span> · {neutral} neutral (3) · <span className="font-semibold text-red-600">{negative} low (1–2)</span></p><p className="mt-2">{negative>0?'Review low ratings alongside written feedback to identify improvement opportunities.':positive>0?'Maintain highly rated aspects and continue collecting feedback.':'Collect more feedback before drawing conclusions.'}</p></div>}
 </section>;
}
