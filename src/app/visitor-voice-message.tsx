'use client';
import {useEffect,useState} from 'react';
export default function VisitorVoiceMessage({url}:{url:string}) {
 const [text,setText]=useState<string|null>(null);
 useEffect(()=>{const controller=new AbortController(); let timer:ReturnType<typeof setTimeout>; let attempts=0;
 async function load(){try{const r=await fetch(url+'&transcript=1',{cache:'no-store',credentials:'same-origin',signal:controller.signal}); const d=r.ok?await r.json():null; if(controller.signal.aborted)return; if(typeof d?.transcript==='string'&&d.transcript){setText(d.transcript);return;}}catch{} if(!controller.signal.aborted&&++attempts<8)timer=setTimeout(load,3000);}
 void load(); return()=>{controller.abort();clearTimeout(timer);};},[url]);
 return <div className="max-w-full space-y-2"><div className="text-xs font-medium">Voice note</div><audio controls preload="none" src={url} className="h-10 w-52 max-w-full"/>{text&&<div className="border-t border-current/10 pt-2"><div className="text-[11px] opacity-70">Automatic transcription</div><p className="whitespace-pre-wrap break-words text-xs">{text}</p></div>}</div>;
}
