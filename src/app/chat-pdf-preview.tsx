'use client';
import { useEffect, useRef, useState } from 'react';
export default function ChatPdfPreview({url, preview}: {url:string; preview:string}) {
 const [open,setOpen]=useState(false);
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(open && ref.current && !ref.current.open) ref.current.showModal();},[open]);
 return <div className="max-w-full space-y-1">
 <button type="button" onClick={()=>setOpen(true)} className="relative block w-48 max-w-full overflow-hidden rounded-lg border bg-white text-neutral-900" aria-label="Open PDF document">
 <iframe title="PDF first page" src={preview+'#page=1&toolbar=0&navpanes=0'} tabIndex={-1} className="pointer-events-none h-40 w-full border-0" />
 <span className="block border-t p-2 text-xs font-semibold">PDF document · Open preview</span>
 </button>
 <a href={url} download className="text-xs underline">Download PDF</a>
 {open && <dialog ref={ref} aria-label="PDF reader" onCancel={()=>setOpen(false)} onClose={()=>setOpen(false)} onClick={e=>{if(e.target===e.currentTarget)setOpen(false);}} className="fixed inset-0 m-auto h-[90dvh] w-[min(900px,92vw)] max-w-none max-h-none rounded-xl bg-white p-0 text-neutral-900 backdrop:bg-black/85">
 <div className="flex h-full flex-col"><div className="flex items-center justify-between gap-3 border-b p-3"><strong>PDF document</strong><a href={url} download className="ml-auto text-sm underline">Download</a><button type="button" onClick={()=>setOpen(false)} className="rounded bg-neutral-900 px-3 py-2 text-white">Close</button></div><iframe title="PDF document reader" src={preview} className="min-h-0 w-full flex-1 border-0"/><a href={preview} target="_blank" rel="noopener noreferrer" className="p-2 text-center text-xs underline">Open in browser if preview is unavailable</a></div>
 </dialog>}
 </div>;
}
