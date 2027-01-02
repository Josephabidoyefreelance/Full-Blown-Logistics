'use client';
import { requestConfirmation } from '@/lib/jaad-dialog';

import {useCallback,useEffect,useRef,useState} from 'react';

type Campaign={id:string;name:string;subject:string;body:string;status:string;scheduled_at:string|null;created_at:string;provider_id:string|null};
type Contact={id:string;email:string;first_name:string|null;last_name:string|null;unsubscribed:boolean};
const input='w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900';
const button='rounded-lg border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50 dark:border-neutral-700';
const primary='rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const card='rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900';
export default function JaadMarketingPanel(){
 const [view,setView]=useState<'campaigns'|'contacts'>('campaigns');
 const [rows,setRows]=useState<Campaign[]>([]),[contacts,setContacts]=useState<Contact[]>([]);
 const [configured,setConfigured]=useState(false),[more,setMore]=useState(false),[offset,setOffset]=useState(0),[cursor,setCursor]=useState<string|null>(null);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[show,setShow]=useState(false);
 const [id,setId]=useState(''),[name,setName]=useState(''),[subject,setSubject]=useState(''),[body,setBody]=useState('');
 const [scheduled,setScheduled]=useState(''),[publishing,setPublishing]=useState<Campaign|null>(null);
 const [email,setEmail]=useState(''),[first,setFirst]=useState(''),[last,setLast]=useState(''),[evidence,setEvidence]=useState(''),[consent,setConsent]=useState(false);
 const seq=useRef(0);
 const load=useCallback(async()=>{
  const request=++seq.current;setLoading(true);setError('');
  try{
   const url=view==='campaigns'?'/api/admin/marketing?offset='+offset:'/api/admin/marketing?view=contacts'+(cursor?'&after='+encodeURIComponent(cursor):'');
   const r=await fetch(url,{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(15000)});
   const result=await r.json();
   if(!r.ok)throw new Error(result.error||'Unable to load records');
   if(request!==seq.current)return;
   if(view==='campaigns'){setRows(result.rows);setConfigured(result.configured===true);}else setContacts(result.contacts);
   setMore(result.hasMore===true);
  }catch(e){if(request===seq.current){setError(e instanceof Error?e.message:'Unable to load records');}}
  finally{if(request===seq.current)setLoading(false);}
 },[view,offset,cursor]);
 useEffect(()=>{void load();return()=>{seq.current++;};},[load]);
 async function post(payload:Record<string,unknown>,message:string){
  if(busy)return false;
  setBusy(true);setError('');setNotice('');
  try{
   const r=await fetch('/api/admin/marketing',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});
   const result=await r.json();
   if(!r.ok)throw new Error(result.error||'Action not confirmed');
   setNotice(message);await load();return true;
  }catch(e){setError(e instanceof Error?e.message:'Action not confirmed. Check the current status before retrying.');return false;}
  finally{setBusy(false);}
 }
 function draft(row?:Campaign,duplicate=false){setId(row&&!duplicate?row.id:'');setName(row?row.name+(duplicate?' (copy)':''):'');setSubject(row?.subject||'');setBody(row?.body||'');setShow(true);}
 return <div className="space-y-4">
  <header className="flex flex-wrap justify-between gap-2"><div><h1 className="text-xl font-semibold">Email Campaigns</h1><p className="text-sm text-neutral-500">JAAD internal marketing only · separate from login and operational email.</p></div><button className={button} disabled={loading} onClick={()=>void load()}>Refresh</button></header>
  <nav className="flex gap-4 border-b border-neutral-200 dark:border-neutral-800">
   <button className={'pb-2 text-sm '+(view==='campaigns'?'border-b-2 border-red-600 font-semibold':'text-neutral-500')} onClick={()=>{setView('campaigns');setOffset(0);setShow(false);setNotice('');}}>Campaigns</button>
   <button className={'pb-2 text-sm '+(view==='contacts'?'border-b-2 border-red-600 font-semibold':'text-neutral-500')} onClick={()=>{setView('contacts');setCursor(null);setNotice('');}}>Marketing contacts</button>
  </nav>
  {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
  {notice&&<p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-200">{notice}</p>}
  {loading&&<p role="status" className="text-sm text-neutral-500">Loading…</p>}
  {view==='campaigns'&&<>
    {!configured&&!loading&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">Marketing sender and dedicated Resend segment must be configured before sending. Drafts can still be saved.</p>}
    <div className="flex justify-end"><button className={primary} onClick={()=>draft()}>+ New campaign</button></div>
    {show&&<form className={card+' space-y-3'} onSubmit={async e=>{e.preventDefault();if(await post({action:id?'update':'create',id,name,subject,body},'Draft saved.'))setShow(false);}}>
     <h2 className="font-semibold">{id?'Edit campaign':'New campaign'}</h2>
     <label className="block text-sm">Campaign name<input className={input+' mt-1'} required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
     <label className="block text-sm">Subject<input className={input+' mt-1'} required maxLength={180} value={subject} onChange={e=>setSubject(e.target.value)}/></label>
     <label className="block text-sm">Message<textarea className={input+' mt-1'} required maxLength={12000} rows={8} value={body} onChange={e=>setBody(e.target.value)}/></label>
     <div className="rounded-lg border border-neutral-200 overflow-hidden dark:border-neutral-700"><div className="bg-black p-2 text-center border-b-2 border-red-600"><img alt="JAAD Logistics" width={90} height={90} className="mx-auto" src="https://nflbwmmlzzznieovqkha.supabase.co/storage/v1/object/public/Image/icon.png"/></div><div className="bg-white p-4 text-sm text-neutral-900"><p>Hello [first name],</p><p className="mt-3 whitespace-pre-wrap break-words">{body}</p></div><div className="bg-black p-3 text-xs text-white">Moving Business Without Borders · support@jaadlogistics.com<br/>Unsubscribe link added by Resend.</div></div>
     <div className="flex gap-2"><button className={primary} type="submit" disabled={busy}>Save draft</button><button className={button} type="button" onClick={()=>setShow(false)}>Close</button></div>
    </form>}
    <section className={card+' overflow-x-auto'}><table className="w-full min-w-[740px] text-sm"><thead className="text-left text-neutral-500"><tr><th className="pb-3">Name / subject</th><th>Status</th><th>Schedule</th><th>Actions</th></tr></thead><tbody>
     {rows.map(c=><tr key={c.id} className="border-t border-neutral-100 dark:border-neutral-800"><td className="py-3"><p className="font-medium">{c.name}</p><p className="text-xs text-neutral-500">{c.subject}</p></td><td className="capitalize">{c.status}</td><td>{c.scheduled_at?new Date(c.scheduled_at).toLocaleString('en-GB',{timeZone:'Africa/Lagos'}):'—'}</td><td><div className="flex gap-1 flex-wrap">{c.status==='draft'&&<><button className={button} onClick={()=>draft(c)}>Edit</button><button className={primary} disabled={!configured||busy} onClick={()=>{setPublishing(c);setScheduled('');}}>Send / schedule</button></>}<button className={button} onClick={()=>draft(c,true)}>Duplicate</button>{c.provider_id&&<button className={button} disabled={busy} onClick={()=>void post({action:'sync',id:c.id},'Provider status updated.')}>Sync status</button>}{c.provider_id&&['accepted','queued','scheduled'].includes(c.status)&&<button className={button} disabled={busy} onClick={async ()=>{if(await requestConfirmation('Cancel this campaign? Emails already sent cannot be recalled.'))void post({action:'cancel',id:c.id},'Provider status updated.');}}>Cancel</button>}</div></td></tr>)}
    </tbody></table>{!rows.length&&!loading&&<p className="py-3 text-sm text-neutral-500">No campaigns yet.</p>}<div className="mt-3 flex gap-2"><button className={button} disabled={offset===0||loading} onClick={()=>setOffset(v=>Math.max(0,v-30))}>Previous</button><button className={button} disabled={!more||loading} onClick={()=>setOffset(v=>v+30)}>Next</button></div></section>
    {publishing&&<form className={card+' space-y-3 border-red-300'} onSubmit={async e=>{e.preventDefault();if(!await requestConfirmation('Send or schedule this campaign to the dedicated JAAD opt-in marketing segment?'))return;await post({action:'publish',id:publishing.id,confirm:true,scheduledAt:scheduled?new Date(scheduled+'+01:00').toISOString():''},'Campaign accepted by Resend. Sync to view delivery status.');setPublishing(null);}}>
     <h2 className="font-semibold">Confirm campaign: {publishing.name}</h2><p className="text-sm text-neutral-500">Only the configured JAAD marketing segment receives this message. An empty schedule sends immediately.</p><label className="block text-sm">Schedule (Nigeria / WAT)<input type="datetime-local" className={input+' mt-1'} value={scheduled} onChange={e=>setScheduled(e.target.value)}/></label><div className="flex gap-2"><button className={primary} type="submit" disabled={busy}>{scheduled?'Confirm schedule':'Confirm send now'}</button><button className={button} type="button" onClick={()=>setPublishing(null)}>Back</button></div>
    </form>}
   </>}
   {view==='contacts'&&<>
    <form className={card+' space-y-3'} onSubmit={async e=>{e.preventDefault();if(await post({action:'contact',email,firstName:first,lastName:last,evidence,consent},'Contact added to the JAAD marketing segment.')){setEmail('');setFirst('');setLast('');setEvidence('');setConsent(false);}}}>
     <h2 className="font-semibold">Add a consenting contact</h2>
     <label className="block text-sm">Email<input type="email" className={input+' mt-1'} required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/></label>
     <div className="grid gap-2 sm:grid-cols-2"><label className="text-sm">First name<input className={input+' mt-1'} maxLength={80} value={first} onChange={e=>setFirst(e.target.value)}/></label><label className="text-sm">Last name<input className={input+' mt-1'} maxLength={80} value={last} onChange={e=>setLast(e.target.value)}/></label></div>
     <label className="block text-sm">Consent source / evidence<input className={input+' mt-1'} minLength={5} maxLength={240} required value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Newsletter opt-in source and date"/></label><label className="flex gap-2 text-sm"><input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)}/>I confirm this contact has agreed to receive JAAD marketing emails.</label><button className={primary} disabled={busy||!consent}>Add contact</button>
    </form>
    <section className={card}><h2 className="font-semibold mb-3">Dedicated marketing audience</h2><div className="overflow-x-auto"><table className="w-full min-w-[400px] text-sm"><thead className="text-left text-neutral-500"><tr><th>Email</th><th>Name</th><th>Subscription</th></tr></thead><tbody>{contacts.map(c=><tr key={c.id} className="border-t border-neutral-200 dark:border-neutral-800"><td className="py-2">{c.email}</td><td>{[c.first_name,c.last_name].filter(Boolean).join(' ')}</td><td>{c.unsubscribed?'Unsubscribed':'Subscribed'}</td></tr>)}</tbody></table></div><div className="mt-3 flex gap-2"><button className={button} disabled={!cursor||loading} onClick={()=>setCursor(null)}>First page</button><button className={button} disabled={!more||!contacts.length||loading} onClick={()=>setCursor(contacts[contacts.length-1].id)}>Next</button></div><p className="mt-3 text-xs text-neutral-500">Existing contact imports, suppression management and detailed campaign analytics are reviewed in the dedicated Resend dashboard.</p></section>
   </>}
 </div>;
}
