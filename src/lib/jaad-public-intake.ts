'use server';
import { surveyService } from '@/lib/jaad-survey-public';
import { validateIntake, type IntakeKind } from '@/lib/jaad-public-intake-types';
import { revalidatePath } from 'next/cache';
export async function submitPublicIntake(kind:IntakeKind,source:unknown,id:string,input:unknown,challenge:string) {
  if(typeof id!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))||
     typeof challenge!=='string'||!challenge||challenge.length>2048)return {error:'Complete the security check.'};
  let checked;
  try{if(Buffer.byteLength(JSON.stringify(input)||'','utf8')>30000)return {error:'Form is too long.'};checked=validateIntake(kind,source,input);}catch(e){return {error:e instanceof Error?e.message:'Check the form.'};}
  const secret=process.env.TURNSTILE_SECRET_KEY||process.env.TURNSTILE_SECRET;
  if(!secret)return {error:'Security verification is unavailable. Please contact JAAD Logistics.'};
  try{
    const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret,response:challenge}),cache:'no-store',signal:AbortSignal.timeout(10000)});
    const result=await response.json();
    if(!response.ok||result.success!==true||result.action!=='public_'+kind||!['jaadlogistics.com','www.jaadlogistics.com'].includes(result.hostname))return {error:'Security check expired or failed. Please retry.'};
    const {data,error}=await surveyService().rpc('jaad_public_intake_v1',{p_kind:kind,p_request:id,p_data:checked});
    if(error||data!==true){console.error('[JAAD intake]',kind,error?.code||'rejected');return {error:'Request could not be received. Try again or contact our support team.'};}
    if(kind==='lead'){revalidatePath('/crm');revalidatePath('/erp/crm');}else{revalidatePath('/shipments');revalidatePath('/erp/shipments');}
    return {ok:true as const};
  }catch{return {error:'Request could not be confirmed. Please retry.'};}
}
