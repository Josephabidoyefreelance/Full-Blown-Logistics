'use client';
import { useEffect, useState, type ReactNode } from 'react';
import CallPanel from '../support/call-panel';
import CrmEmailComposer from '@/components/crm-email-composer';
import { sendSupportEmail } from '../support/actions';
type Selection = { kind: 'call' | 'email'; value: string };
export function CrmContactButton({kind,value,children,...props}: Selection & {children:ReactNode; title?:string; className?:string}) {
 return <button {...props} type="button" disabled={!value} onClick={() => window.dispatchEvent(new CustomEvent('jaad-crm-contact',{detail:{kind,value}}))}>{children}</button>;
}
export function CrmCommunicationHost() {
 const [selection,setSelection]=useState<Selection|null>(null);
 const [confirmed,setConfirmed]=useState(false);
 const [minimized,setMinimized]=useState(false);
 useEffect(()=>{
  const listener=(event:Event)=>{const next=(event as CustomEvent<Selection>).detail; if(!next?.value) return; setSelection(current=>current ?? next);};
  const interceptEmail=(event:MouseEvent)=>{
   const target=event.target;
   if(!(target instanceof Element))return;
   const link=target.closest('a[href]');
   const href=link?.getAttribute('href')??'';
   const kind=href.toLowerCase().startsWith('tel:')?'call':href.toLowerCase().startsWith('mailto:')?'email':null;if(!kind)return;
   let value='';try{value=decodeURIComponent(href.slice(kind==='call'?4:7).split('?')[0]).trim();}catch{return;}
   if(!value)return;
   event.preventDefault();event.stopPropagation();
   setSelection(current=>current??{kind,value});
  };
  document.addEventListener('click',interceptEmail,true);
  window.addEventListener('jaad-crm-contact',listener);
  return ()=>{document.removeEventListener('click',interceptEmail,true);window.removeEventListener('jaad-crm-contact',listener);};
 },[]);
 function close(){setSelection(null);setConfirmed(false);setMinimized(false);}
 if(!selection)return null;
 if(selection.kind==='email')return <CrmEmailComposer recipient={selection.value} send={sendSupportEmail} close={close} customer={false}/>;
 return <aside aria-label="CRM communication" className="fixed bottom-4 right-4 z-50 w-[min(440px,calc(100vw-32px))] max-h-[calc(100vh-32px)] overflow-y-auto rounded-xl border border-neutral-300 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
 <header className="flex items-center justify-between rounded-t-xl bg-neutral-950 p-3 text-white"><strong>JAAD Business Call</strong><div className="flex gap-3"><button type="button" onClick={()=>setMinimized(v=>!v)}>{minimized?'Restore':'Minimize'}</button><button type="button" onClick={close} >Close</button></div></header>
 <div hidden={minimized}>
 {selection.kind==='call' ? confirmed ? <CallPanel history={[]} crmNumber={selection.value} onCrmClose={close}/> : <div className="space-y-3 p-4"><p>Do you want to dial {selection.value}?</p><div className="flex gap-2"><button type="button" className="rounded border px-4 py-2" onClick={close}>No</button><button type="button" className="rounded bg-red-600 px-4 py-2 text-white" onClick={()=>setConfirmed(true)}>Open dialer</button></div></div> : null}
 </div></aside>;
}