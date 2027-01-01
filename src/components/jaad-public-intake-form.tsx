'use client';
import { useRef,useState,type FormEvent,type ReactNode } from 'react';
import { LocationInput,MoneyInput,Picker,WeightInput } from '@/components/jaad-operations-fields';
import TurnstileBox from '@/components/turnstile-box';
import { intakeServices,validateIntake,type IntakeKind } from '@/lib/jaad-public-intake-types';
import { submitPublicIntake } from '@/lib/jaad-public-intake';
const field='w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 dark:bg-neutral-900 dark:text-white dark:border-neutral-700';
const button='rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50';
function Label({title,children}:{title:string;children:ReactNode}){return <label className="block space-y-1 text-sm font-medium"><span>{title}</span>{children}</label>}
function Input({name,title,required=false,type='text',max=120}:{name:string;title:string;required?:boolean;type?:string;max?:number}){return <Label title={title}><input name={name} className={field} type={type} required={required} maxLength={max}/></Label>}
function Section({title,children}:{title:string;children:ReactNode}){return <section className="space-y-4 rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900"><h2 className="text-base font-bold">{title}</h2>{children}</section>}
type Cargo={key:number;description:string;quantity:string;gross_weight:string};
export default function PublicIntakeForm({kind,source}:{kind:IntakeKind;source:string}){
 const [token,setToken]=useState(''),[reset,setReset]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false),[done,setDone]=useState(false);
 const [cargo,setCargo]=useState<Cargo[]>([{key:0,description:'',quantity:'1',gross_weight:''}]);
 const next=useRef(1),pending=useRef(false),request=useRef('');
 const booking=kind==='booking';
 const action=booking?'public_booking':'public_lead';
 function edit(i:number,k:'description'|'quantity'|'gross_weight',v:string){setCargo(rows=>rows.map(r=>r.key===i?{...r,[k]:v}:r));}
 async function send(event:FormEvent<HTMLFormElement>){
   event.preventDefault();if(pending.current)return;
   setError('');
   if(!token){setError('Complete the Cloudflare security check.');return;}
   const data=Object.fromEntries(new FormData(event.currentTarget));
   const payload={...data,cargo:cargo.map(({description,quantity,gross_weight})=>({description,quantity,gross_weight}))};
   try{validateIntake(kind,source,payload);}catch(e){setError(e instanceof Error?e.message:'Check the form.');return;}
   request.current ||= crypto.randomUUID();
   pending.current=true;setBusy(true);
   try{const result=await submitPublicIntake(kind,source,request.current,payload,token);
     if(result.ok){setDone(true);window.scrollTo({top:0,behavior:'smooth'});}else setError(result.error||'Request failed. Please retry.');
   }catch{setError('Unable to confirm receipt. Please retry.');}
   finally{pending.current=false;setBusy(false);setToken('');setReset(r=>r+1);}
 }
 return <main className="mx-auto w-full max-w-3xl px-4 py-8 text-neutral-900 dark:text-neutral-100">
   <header className="mb-5 overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"><div className="flex justify-center bg-black p-4"><img src="/logo.png" className="h-20 w-auto object-contain" alt="JAAD Logistics"/></div><div className="p-6"><h1 className="text-2xl font-bold">{booking?'Book a shipment':'Request a logistics quote'}</h1><p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">{booking?'Request truck, bike, van, road, air or sea transportation. We will confirm availability and charges before dispatch.':'Tell us what you need and our team will contact you.'} No login or account required.</p></div></header>
   {done?<Section title="Thank you. Request received."><p>Our logistics team will contact you using the details provided. {booking?'Your booking is pending confirmation; no payment has been taken.':''}</p><a href="/" className="inline-block text-red-600 underline">Return to JAAD Logistics</a></Section>:<form onSubmit={send} className="space-y-4">
   <fieldset disabled={busy} className="space-y-4">
   <Section title="Service and route">
     <Label title="Transport service"><select name="service" className={field} required defaultValue=""><option value="">Select service</option>{intakeServices.map(s=><option key={s}>{s}</option>)}</select></Label>
     <div className="grid gap-4 sm:grid-cols-2"><div><p className="mb-1 text-sm font-medium">Origin</p><LocationInput name="origin" required className={field}/></div><div><p className="mb-1 text-sm font-medium">Destination</p><LocationInput name="destination" required className={field}/></div></div>
     {booking&&<><div className="grid gap-4 sm:grid-cols-2"><Label title="Pickup date"><Picker name="pickup_date" type="date" className={field} required/></Label><Label title="Pickup time"><Picker name="pickup_time" type="time" className={field} required/></Label><Label title="Requested delivery date (optional)"><Picker name="delivery_date" type="date" className={field}/></Label><Label title="Requested delivery time (optional)"><Picker name="delivery_time" type="time" className={field}/></Label></div><p className="text-xs text-neutral-500">Times are in Nigeria local time (WAT).</p></>}
   </Section>
   {booking?<><Section title="Sender (consignor)"><div className="grid gap-4 sm:grid-cols-2"><Input name="sender_name" title="Full name" required/><Input name="email" title="Email (optional)" type="email" max={254}/><Input name="sender_phone" title="Phone 1" type="tel" required max={35}/><Input name="sender_phone_2" title="Phone 2 (optional)" type="tel" max={35}/></div><Label title="Complete pickup address"><textarea name="sender_address" required maxLength={500} rows={2} className={field}/></Label></Section>
   <Section title="Receiver (consignee)"><div className="grid gap-4 sm:grid-cols-2"><Input name="receiver_name" title="Full name" required/><Input name="receiver_phone" title="Phone 1" type="tel" required max={35}/><Input name="receiver_phone_2" title="Phone 2 (optional)" type="tel" max={35}/></div><Label title="Complete delivery address"><textarea name="receiver_address" required maxLength={500} rows={2} className={field}/></Label></Section>
   <Section title="Cargo details">{cargo.map((r,i)=><div key={r.key} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700"><div className="flex items-center justify-between"><span className="text-sm font-semibold">Item {i+1}</span>{cargo.length>1&&<button type="button" className="text-sm text-red-600" onClick={()=>setCargo(rows=>rows.filter(x=>x.key!==r.key))}>Remove</button>}</div><Label title="Description"><input required maxLength={300} value={r.description} onChange={e=>edit(r.key,'description',e.target.value)} className={field}/></Label><div className="grid grid-cols-2 gap-3"><Label title="Quantity"><input type="number" min="1" max="999999" required value={r.quantity} onChange={e=>edit(r.key,'quantity',e.target.value)} className={field}/></Label><Label title="Gross weight (kg, optional)"><input type="number" min="0" max="99999999.999" step="0.001" value={r.gross_weight} onChange={e=>edit(r.key,'gross_weight',e.target.value)} className={field}/></Label></div></div>)}<button type="button" disabled={cargo.length>=20} className="text-sm font-semibold text-red-600" onClick={()=>setCargo(rows=>[...rows,{key:next.current++,description:'',quantity:'1',gross_weight:''}])}>+ Add cargo item</button><div className="grid gap-4 sm:grid-cols-2"><div><p className="mb-1 text-sm">Total weight (optional)</p><WeightInput name="weight" className={field}/></div><Label title="Declared cargo value, NGN (optional)"><MoneyInput name="declared_value" className={field}/></Label></div><Label title="Additional instructions (optional)"><textarea name="notes" rows={3} maxLength={1500} className={field}/></Label></Section></>:<Section title="Your contact details"><div className="grid gap-4 sm:grid-cols-2"><Input name="contact_name" title="Full name" required/><Input name="company" title="Company (optional)" max={150}/><Input name="phone" title="Phone number" type="tel" required max={35}/><Input name="email" title="Email (optional)" type="email" max={254}/></div><Label title="Describe your logistics requirements"><textarea name="requirements" required rows={5} maxLength={2000} className={field}/></Label></Section>}
   <Section title="Confirm your request"><label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" value="yes" required className="mt-1"/>I confirm the details are accurate and authorize JAAD Logistics to contact me about this request.</label><a href="/privacy-policy" target="_blank" rel="noreferrer" className="text-red-600 underline">Privacy policy</a><TurnstileBox action={action} onToken={setToken} resetKey={reset}/>{error&&<p role="alert" className="text-sm text-red-600">{error}</p>}<button type="submit" disabled={busy||!token} className={button}>{busy?'Submitting…':booking?'Submit booking request':'Submit enquiry'}</button></Section>
   </fieldset></form>}
 </main>
}
