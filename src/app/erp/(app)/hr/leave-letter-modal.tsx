'use client';
import { useState } from 'react';
import { InternalLetterhead, InternalDocumentFooter } from '@/components/jaad-internal-document-brand';
export default function LeaveLetterModal({employeeName,leaveType,fromDate,toDate,leaveHeading}:{id:string;employeeName:string;leaveType:string;fromDate:string;toDate:string;leaveHeading?:string|null}) {
  const [open,setOpen]=useState(false);
  return <><button type="button" onClick={()=>setOpen(true)} className="text-xs font-semibold text-red-600 hover:underline">Leave letter</button>
    {open&&<div className="fixed inset-0 z-50 flex items-center justify-center overflow-auto bg-black/60 p-4">
      <style>{`@media print{body *{visibility:hidden!important}.jaad-leave-letter,.jaad-leave-letter *{visibility:visible!important}.jaad-leave-letter{position:absolute;top:0;left:0;width:100%;padding:0;background:white;color:black}@page{size:A4;margin:15mm}}`}</style>
      <div className="w-full max-w-2xl rounded-xl bg-white p-6 text-neutral-900">
        <article className="jaad-leave-letter"><InternalLetterhead/>
          <div className="p-6 text-justify text-sm leading-relaxed">
            <h2 className="mb-5 text-center text-lg font-bold">{leaveHeading||'Approved leave'}</h2>
            <p>Employee: {employeeName}</p><p>Leave type: {leaveType}</p><p>From: {fromDate}</p><p>To: {toDate}</p>
          </div><InternalDocumentFooter/>
        </article>
        <div className="mt-6 flex justify-end gap-3 print:hidden"><button type="button" onClick={()=>window.print()} className="rounded bg-red-600 px-4 py-2 text-white">Print / Save PDF</button><button type="button" onClick={()=>setOpen(false)} className="rounded border px-4 py-2">Close</button></div>
      </div>
    </div>}
  </>;
}
