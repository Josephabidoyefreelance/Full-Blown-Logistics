'use client';

import { useCallback,useEffect,useRef,useState } from 'react';

type Kind='ip'|'email'|'phone';
type Block={id:string;kind:Kind;masked:string;reason:string;created_at:string;expires_at:string|null;revoked_at:string|null};
type Event={id:string;action:string;kind:string;masked:string;detail:string;actor_id:string|null;created_at:string};
type Usage={period:'daily'|'monthly';used:number;allowance:number|null;checked_at:string;resets_at:string};
type Alert={period:string;resets_at:string;threshold:number;used:number;allowance:number;created_at:string};
type RecentAccess={ip:string;user_id:string;device:string;last_seen:string;blocked:boolean};
type Snapshot={recentAccess:RecentAccess[];recentAvailable:boolean;ipMode:'off'|'observe'|'enforce';currentIp:string|null;blockedIps:number;blockedIdentityKeys:number;suspendedAccounts:number|null;rejectedRegistrations24h:number;blocks:Block[];events:Event[];usage:Usage[];alerts:Alert[]};
const field='w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100';
const secondary='rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium disabled:opacity-50 dark:border-neutral-700';
const primary='rounded-md bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50';
const surface='rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900';
function time(value:string|null) {return value?new Date(value).toLocaleString('en-GB',{timeZone:'Africa/Lagos',dateStyle:'medium',timeStyle:'short'}):'—';}
function active(b:Block){return !b.revoked_at&&(!b.expires_at||Date.parse(b.expires_at)>Date.now());}

export default function JaadPlatformSecurityPanel() {
  const [data,setData]=useState<Snapshot|null>(null);
  const [refreshState,setRefreshState]=useState('Checking usage…');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [tab,setTab]=useState<Kind|'logs'|'recent'>('recent');
  const [kind,setKind]=useState<Kind>('ip');
  const [identifier,setIdentifier]=useState('');
  const [reason,setReason]=useState('');
  const [duration,setDuration]=useState('30');
  const [unblock,setUnblock]=useState<Block|null>(null);
  const [unblockReason,setUnblockReason]=useState('');
  const lock=useRef(false);
  const alive=useRef(true);

  const refresh=useCallback(async()=>{
    if(lock.current||document.hidden) return;
    lock.current=true;
    try {
      const res=await fetch('/api/admin/platform-security',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000)});
      if(!res.ok)throw new Error('Security records unavailable.');
      const next=await res.json();
      if(alive.current){setData(next as Snapshot);setError('');}
      const usage=await fetch('/api/admin/resend-usage',{method:'POST',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(15000)});
      if(usage.status===403){if(alive.current){setData(null);setError('Access denied. Sign in again.');}return;}
      const payload=await usage.json().catch(()=>({state:'unavailable'}));
      if(alive.current) setRefreshState(payload.state==='unconfigured'?'Usage key not configured':payload.state==='unavailable'||!usage.ok?'Usage refresh unavailable; showing last retrieved values':'Usage checked');
      const refreshed=await fetch('/api/admin/platform-security',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(10000)});
      if(refreshed.ok&&alive.current){setData(await refreshed.json() as Snapshot);}
    } catch {if(alive.current){setError('Some security records could not be refreshed. Check access and database setup.');}}
    finally{lock.current=false;}
  },[]);

  useEffect(()=>{
    alive.current=true;
    void refresh();
    const timer=window.setInterval(refresh,120000);
    const visible=()=>{if(!document.hidden)void refresh();};
    document.addEventListener('visibilitychange',visible);
    return()=>{alive.current=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
  },[refresh]);

  async function submit(body:Record<string,unknown>){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const res=await fetch('/api/admin/platform-security',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});
      if(!res.ok){const result=await res.json().catch(()=>null);throw new Error(result?.error||'Change not saved');}
      setIdentifier('');setReason('');setUnblock(null);setUnblockReason('');
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:'Change failed');}
    finally{setBusy(false);}
  }
  return <main className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold">Security Management</h1><p className="mt-1 text-sm text-neutral-500">Platform administrator access only.</p></div>
      <button className={secondary} onClick={()=>void refresh()}>Refresh</button>
    </header>
    {error&&<p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
    <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">IP access mode: {data?.ipMode??'off'}. Observe mode records authenticated page visits; enforce mode denies the next protected app request from a blocked IP. It does not revoke existing Supabase sessions or stop public traffic. Shared IPs may affect legitimate users.</p>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[
        ['Blocked IPs',data?.blockedIps],
        ['Suspended accounts',data?.suspendedAccounts],
        ['Blocked email/phone keys',data?.blockedIdentityKeys],
        ['Recorded registration rejects (24h)',data?.rejectedRegistrations24h],
      ].map(([label,value])=><section className={surface} key={String(label)}><p className="text-sm text-neutral-500">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value??'—'}</p></section>)}
    </div>
    <section className={surface}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Resend email usage</h2><span className="text-xs text-neutral-500">{refreshState}</span></div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {(['daily','monthly'] as const).map(period=>{
          const row=data?.usage.find(u=>u.period===period);
          const percent=row?.allowance?row.used*100/row.allowance:null;
          const level=percent===null?'neutral':percent>=90?'red':percent>=70?'amber':'green';
          return <div key={period} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
            <p className="text-sm font-medium capitalize">{period} email allowance</p>
            <p className="mt-2 text-xl font-semibold tabular-nums">{row?row.used.toLocaleString():'—'} <span className="text-sm font-normal text-neutral-500">/ {row?(row.allowance?.toLocaleString()??'Unlimited'):'—'}</span></p>
            {percent!==null&&<><div role="progressbar" aria-label={period+' allowance used'} aria-valuenow={Math.min(100,Math.round(percent))} aria-valuemin={0} aria-valuemax={100} className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700"><div className={'h-full '+(level==='red'?'bg-red-600':level==='amber'?'bg-amber-500':'bg-green-600')} style={{width:Math.min(100,percent)+'%'}}/></div><p className="mt-1 text-xs text-neutral-500">{percent.toFixed(1)}% used</p></>}
            {row&&<p className="mt-2 text-xs text-neutral-500">Resets {time(row.resets_at)} WAT · Last checked {time(row.checked_at)} WAT</p>}
            {percent!==null&&percent>=70&&<p role="status" className={'mt-2 text-sm font-medium '+(percent>=90?'text-red-600':'text-amber-600')}>{percent>=90?'Critical: 90% threshold reached':'Warning: 70% threshold reached'}</p>}
          </div>;
        })}
      </div>
      {data?.alerts.length?<div className="mt-3 space-y-1 text-sm"><p className="font-medium">Recorded alerts this allowance period</p>{data.alerts.map(a=><p key={a.period+a.resets_at+a.threshold} className="text-neutral-600 dark:text-neutral-300">{a.period}: {a.threshold}% threshold · {time(a.created_at)} WAT</p>)}</div>:null}
      <p className="mt-3 text-xs text-neutral-500">Checks run while this page is open. Alerts are recorded once per quota window; no quota-consuming alert email is sent.</p>
    </section>
    <section id="block-identifier" className={surface}>
      <h2 className="font-semibold">Block identifier</h2>
      <form className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={e=>{e.preventDefault();void submit({action:'block',kind,identifier,reason,duration:duration==='permanent'?null:Number(duration)});}}>
        <label className="text-sm">Identifier type<select className={field+' mt-1'} value={kind} onChange={e=>setKind(e.target.value as Kind)}><option value="ip">IP address</option><option value="email">Email</option><option value="phone">Phone (international)</option></select></label>
        <label className="text-sm">Identifier<input className={field+' mt-1'} required maxLength={254} value={identifier} onChange={e=>setIdentifier(e.target.value)} autoComplete="off" placeholder={kind==='ip'?'IPv4 or IPv6':kind==='phone'?'+234…':'Email address'}/></label>
        <label className="text-sm">Duration<select className={field+' mt-1'} value={duration} onChange={e=>setDuration(e.target.value)}><option value="30">30 minutes</option><option value="1440">24 hours</option><option value="10080">7 days</option><option value="permanent">Permanent (manual confirmation)</option></select></label>
        <label className="text-sm">Reason<input className={field+' mt-1'} required minLength={3} maxLength={240} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Reason for restriction"/></label>
        <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-2"><button type="submit" className={primary} disabled={busy||!data}>Block identifier</button><p className="text-xs text-neutral-500">Use a permanent restriction only for confirmed abuse; shared IPs may affect legitimate users. Do not write passwords or personal details into reasons.</p></div>
      </form>
    </section>
    <section className={surface}>
      <div className="flex gap-2 overflow-x-auto border-b border-neutral-200 pb-2 dark:border-neutral-700" role="tablist" aria-label="Security registers">
        {([['recent','Recent access'],['ip','Banned IPs'],['email','Banned emails'],['phone','Banned phone numbers'],['logs','Security logs']] as const).map(([key,label])=><button key={key} type="button" role="tab" aria-selected={tab===key} onClick={()=>setTab(key)} className={'whitespace-nowrap rounded-md px-3 py-2 text-sm '+(tab===key?'bg-red-600 text-white':'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800')}>{label}</button>)}
      </div>
      <div className="mt-3 overflow-x-auto">
        {tab==='recent'?<table className="w-full min-w-[780px] text-left text-sm"><thead><tr className="text-xs text-neutral-500">{['IP address','Device','Account ID','Last seen (WAT)','Action'].map(h=><th key={h} className="px-4 py-3">{h}</th>)}</tr></thead><tbody>{data?.recentAccess?.map(r=><tr className="border-t dark:border-neutral-800" key={r.ip+r.user_id+r.device}><td className="px-4 py-3 font-mono">{r.ip}</td><td className="px-4 py-3">{r.device}</td><td className="px-4 py-3 text-xs">{r.user_id}</td><td className="px-4 py-3">{time(r.last_seen)}</td><td className="px-4 py-3">{r.blocked?'Blocked':r.ip===data.currentIp?'Current IP':<button className={secondary} onClick={()=>{setKind('ip');setIdentifier(r.ip);setReason('');setDuration('30');document.getElementById('block-identifier')?.scrollIntoView({block:'center',behavior:'smooth'});}}>Block</button>}</td></tr>)}</tbody></table>:tab==='logs'?<table className="w-full min-w-[600px] text-left text-sm"><thead><tr className="text-xs text-neutral-500"><th className="p-2">Time (WAT)</th><th>Action</th><th>Identifier</th><th>Reason / event</th><th>Actor ID</th></tr></thead><tbody>{data?.events.map(e=><tr key={e.id} className="border-t border-neutral-100 dark:border-neutral-800"><td className="p-2">{time(e.created_at)}</td><td>{e.action.replaceAll('_',' ')}</td><td>{e.masked}</td><td>{e.detail}</td><td className="text-xs">{e.actor_id||'System'}</td></tr>)}</tbody></table>:
        <table className="w-full min-w-[640px] text-left text-sm"><thead><tr className="text-xs text-neutral-500"><th className="p-2">Identifier</th><th>Reason</th><th>Status</th><th>Expires (WAT)</th><th>Action</th></tr></thead><tbody>{data?.blocks.filter(b=>b.kind===tab).map(b=><tr key={b.id} className="border-t border-neutral-100 dark:border-neutral-800"><td className="p-2 font-mono">{b.masked}</td><td>{b.reason}</td><td className={active(b)?'text-red-600':'text-neutral-500'}>{b.revoked_at?'Unblocked':active(b)?(b.expires_at?'Temporary':'Blocked'):'Expired'}</td><td>{b.expires_at?time(b.expires_at):'No expiry'}</td><td>{active(b)&&<button className={secondary} onClick={()=>{setUnblock(b);setUnblockReason('');}}>Unblock</button>}</td></tr>)}</tbody></table>}
        {data&&((tab==='recent'?data.recentAccess??[]:tab==='logs'?data.events:data.blocks.filter(b=>b.kind===tab)).length===0)&&<p className="p-3 text-sm text-neutral-500">{tab==='recent'&&!data.recentAvailable?'Recent access is unavailable.':tab==='recent'&&data.ipMode==='off'?'IP observation is off.':'No records found.'}</p>}
      </div>
      {unblock&&<form className="mt-3 space-y-3 rounded-lg border border-neutral-300 p-4 dark:border-neutral-700" onSubmit={e=>{e.preventDefault();void submit({action:'unblock',id:unblock.id,reason:unblockReason});}}>
        <p className="font-medium">Unblock {unblock.masked}</p>
        <label className="text-sm">Reason<input className={field+' mt-1'} required minLength={3} maxLength={240} value={unblockReason} onChange={e=>setUnblockReason(e.target.value)}/></label>
        <div className="flex gap-2"><button type="submit" className={primary} disabled={busy}>Confirm unblock</button><button className={secondary} type="button" onClick={()=>setUnblock(null)}>Cancel</button></div>
      </form>}
    </section>
  </main>;
}
