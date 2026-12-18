"use client";
import SecurePdfPreview from './secure-pdf-preview';


import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {useRouter} from "next/navigation";
import {updateApplicantStage} from "./actions";

const STAGES = [
  {key:"New Applications",note:"Awaiting review",color:"#FACC15",light:"#FEF9C3"},
  {key:"Screening",note:"Initial review",color:"#60A5FA",light:"#DBEAFE"},
  {key:"Interview",note:"Interview stage",color:"#C084FC",light:"#F3E8FF"},
  {key:"Offer",note:"Offer stage",color:"#FB923C",light:"#FFEDD5"},
  {key:"Hired",note:"Successfully hired",color:"#4ADE80",light:"#DCFCE7"}
];

type Applicant = {
  id:string;
  name:string;
  email?:string|null;
  phone?:string|null;
  location?:string|null;
  role_applied_for:string;
  stage:string;
  cover_note?:string|null;
  cv_url?:string|null;
  cover_letter_path?:string|null;
  photo_url?:string|null;
  created_at?:string|null;
};

export default function RecruitmentPipeline({
  applicants
}:{applicants:Applicant[]}) {
  const router=useRouter();
  const [rows,setRows]=useState(applicants);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [dragId,setDragId]=useState<string|null>(null);
  const [target,setTarget]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [preview,setPreview]=useState<{url:string;title:string}|null>(null);
  const locked=useRef(false);

  useEffect(()=>{
    if(!locked.current)setRows(applicants);
  },[applicants]);

  useEffect(()=>{
    function escape(e:KeyboardEvent){
      if(e.key==="Escape"){
        if(preview)setPreview(null);
        else setSelectedId(null);
      }
    }
    window.addEventListener("keydown",escape);
    return ()=>window.removeEventListener("keydown",escape);
  },[preview]);

  const selected=rows.find(a=>a.id===selectedId);

  async function move(id:string,stage:string){
    if(locked.current)return;
    const previous=rows.find(a=>a.id===id);
    if(!previous||previous.stage===stage)return;

    locked.current=true;
    setBusy(true);
    setError("");

    setRows(current=>current.map(a=>
      a.id===id?{...a,stage}:a
    ));

    try{
      const result=await updateApplicantStage(id,stage);
      if(result.error)throw new Error(result.error);
      locked.current=false;
      router.refresh();
    }catch{
      setRows(current=>current.map(a=>
        a.id===id?{...a,stage:previous.stage}:a
      ));
      setError("Stage update failed. The previous stage has been restored.");
    }finally{
      locked.current=false;
      setBusy(false);
    }
  }

  function openDocument(a:Applicant,kind:"cv"|"cover-letter"){
    setPreview({
      title:kind==="cv"?"View CV":"View cover letter",
      url:`/api/recruitment/cv/${a.id}?portal=internal&document=${kind}&view=inline`
    });
  }

  return (
    <div className="space-y-4 min-h-0">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl bg-red-600 p-4 text-white">
          <div className="text-xs font-bold uppercase">Total applicants</div>
          <div className="mt-2 text-2xl font-bold">{rows.length}</div>
        </div>
        {STAGES.map(s=>(
          <div key={s.key} className="rounded-xl p-4 text-neutral-950"
            style={{backgroundColor:s.color}}>
            <div className="text-xs font-bold uppercase">{s.key}</div>
            <div className="mt-2 text-2xl font-bold">
              {rows.filter(a=>a.stage===s.key).length}
            </div>
          </div>
        ))}
      </div>

      <div className="relative rounded-xl border border-neutral-200 bg-white p-4 text-neutral-900 shadow-sm">
        <h2 className="font-bold">Recruitment pipeline</h2>
        <p className="mb-4 mt-1 text-xs text-neutral-600">
          Drag applicants between stages or open their application.
        </p>

        {error&&<div role="alert" className="mb-3 rounded-lg bg-red-100 p-3 text-red-800">{error}</div>}


        <div className="overflow-x-auto">
          <div className="grid min-w-[950px] grid-cols-5 gap-3">
            {STAGES.map(s=>{
              const people=rows.filter(a=>a.stage===s.key);
              return (
                <section key={s.key}
                  onDragOver={e=>{
                    e.preventDefault();
                    e.dataTransfer.dropEffect="move";
                    setTarget(s.key);
                  }}
                  onDragLeave={e=>{
                    if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))setTarget("");
                  }}
                  onDrop={e=>{
                    e.preventDefault();
                    const id=dragId;
                    setDragId(null);
                    setTarget("");
                    if(id)void move(id,s.key);
                  }}
                  className="flex h-[clamp(240px,calc(100dvh-360px),720px)] min-h-0 flex-col overflow-hidden rounded-xl border-2 p-2"
                  style={{
                    backgroundColor:s.light,
                    borderColor:target===s.key?"#DC2626":s.color
                  }}>
                  <div className="mb-3 shrink-0 rounded-lg p-3 text-neutral-950"
                    style={{backgroundColor:s.color}}>
                    <div className="flex justify-between gap-2 text-xs font-bold uppercase">
                      <span>{s.key}</span>
                      <span>{people.length}</span>
                    </div>
                    <p className="mt-1 text-[11px]">{s.note}</p>
                  </div>

                  <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
                    {people.map(a=>(
                      <button key={a.id}
                        type="button"
                        draggable={!busy}
                        onDragStart={e=>{
                          e.dataTransfer.setData("text/plain",a.id);
                          e.dataTransfer.effectAllowed="move";
                          setDragId(a.id);
                        }}
                        onDragEnd={()=>{
                          setDragId(null);
                          setTarget("");
                        }}
                        onClick={()=>setSelectedId(a.id)}
                        className="w-full cursor-grab rounded-xl border border-neutral-200 bg-white p-3 text-left text-neutral-900 shadow-sm active:cursor-grabbing">
                        <div className="font-semibold">{a.name}</div>
                        <div className="mt-1 text-xs text-neutral-700">{a.role_applied_for}</div>
                        <div className="mt-2 text-xs text-neutral-500">{a.location||"Location not supplied"}</div>
                      </button>
                    ))}
                    {!people.length&&(
                      <div className="rounded-lg border border-dashed border-neutral-400 py-10 text-center text-xs text-neutral-600">
                        Drop applicant here
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      </div>

      {selected&&typeof document!=="undefined"&&createPortal(
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4">
          <div role="dialog" aria-modal="true" aria-label="Applicant details"
            className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white text-neutral-900 shadow-2xl">
            <header className="flex items-center justify-between border-b border-neutral-200 p-5">
              <div>
                <h2 className="text-xl font-bold">{selected.name}</h2>
                <p className="text-sm text-neutral-600">{selected.role_applied_for}</p>
              </div>
              <button type="button" onClick={()=>setSelectedId(null)}
                className="rounded-lg border border-neutral-300 px-4 py-2 text-sm">
                Close
              </button>
            </header>

            <div className="overflow-y-auto p-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Info label="Email" value={selected.email}/>
                <Info label="Phone" value={selected.phone}/>
                <Info label="Location" value={selected.location}/>
                <Info label="Stage" value={selected.stage}/>
                <Info label="Application date" value={selected.created_at?new Date(selected.created_at).toLocaleDateString():null}/>
              </div>

              <div className="mt-4">
                <Info label="Additional message" value={selected.cover_note}/>
              </div>

              <div className="mt-5 flex flex-wrap gap-3">
                {selected.cv_url&&(
                  <button type="button" onClick={()=>openDocument(selected,"cv")}
                    className="rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold text-white">
                    View CV
                  </button>
                )}
                {selected.cover_letter_path&&(
                  <button type="button" onClick={()=>openDocument(selected,"cover-letter")}
                    className="rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold text-white">
                    View cover letter
                  </button>
                )}
              </div>
              {error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
            </div>

            <footer className="shrink-0 overflow-x-auto border-t border-neutral-200 p-4">
              <div className="flex min-w-max flex-nowrap gap-2">
                {STAGES.map(s=>(
                  <button key={s.key} type="button"
                    disabled={busy||selected.stage===s.key}
                    onClick={()=>void move(selected.id,s.key)}
                    className="whitespace-nowrap rounded-lg px-3 py-3 text-xs font-bold text-neutral-950 disabled:opacity-50"
                    style={{backgroundColor:s.color}}>
                    Move to {s.key}
                  </button>
                ))}
              </div>
            </footer>
          </div>
        </div>,document.body
      )}

      {preview&&typeof document!=="undefined"&&createPortal(
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/75 p-3">
          <div role="dialog" aria-modal="true" aria-label={preview.title}
            className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white text-neutral-900">
            <div className="flex items-center justify-between border-b border-neutral-200 p-4">
              <h2 className="font-bold">{preview.title}</h2>
              <div className="flex items-center gap-4">
                <a href={preview.url} target="_blank" rel="noreferrer"
                  className="text-sm font-semibold text-red-700">Open in new tab</a>
                <button type="button" onClick={()=>setPreview(null)}
                  className="rounded-lg bg-neutral-900 px-4 py-2 text-sm text-white">Close</button>
              </div>
            </div>
            <SecurePdfPreview url={preview.url} title={preview.title} />
          </div>
        </div>,document.body
      )}
    </div>
  );
}

function Info({label,value}:{label:string;value?:string|null}){
  return (
    <div className="rounded-lg bg-neutral-100 p-4">
      <div className="text-xs font-semibold uppercase text-neutral-500">{label}</div>
      <div className="mt-2 break-words whitespace-pre-wrap text-sm font-medium text-neutral-900">
        {value||"Not supplied"}
      </div>
    </div>
  );
}