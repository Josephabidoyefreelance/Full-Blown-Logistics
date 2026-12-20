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
 function close(){setSelection(null);}
 if(!selection)return null;
 if(selection.kind==='email')return <CrmEmailComposer recipient={selection.value} send={sendSupportEmail} close={close} customer={false}/>;
 return <aside aria-label="CRM communication" className="fixed bottom-4 right-4 z-50 w-[min(370px,calc(100vw-32px))] max-h-[calc(100dvh-32px)] rounded-xl border border-neutral-300 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
 <CallPanel history={[]} crmNumber={selection.value} onCrmClose={close}/>
 </aside>;
}