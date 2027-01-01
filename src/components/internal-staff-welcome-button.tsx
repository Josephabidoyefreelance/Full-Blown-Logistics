'use client';
import {useState,useTransition} from 'react';
export default function InternalStaffWelcomeButton({userId,send}:{userId:string;send:(id:string)=>Promise<{error:string|null;message?:string|null;warning?:string|null}>}) {
  const [pending,start]=useTransition();
  const [feedback,setFeedback]=useState('');
  return <div className="mt-1"><button type="button" disabled={pending} className="text-xs text-red-600 hover:underline disabled:opacity-50" onClick={()=>start(async()=>{try {const r=await send(userId);setFeedback(r.error||r.warning||r.message||'Email request accepted.');}catch{setFeedback('Email request could not be confirmed.');}})}>{pending?'Sending…':'Resend welcome email'}</button>{feedback&&<p role="status" className="text-xs text-neutral-500 whitespace-normal">{feedback}</p>}</div>;
}
