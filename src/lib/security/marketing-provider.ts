import 'server-only';
import {readBoundedJson} from './bounded-json';

export const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function marketingConfig(){
 const key=process.env.JAAD_RESEND_MARKETING_API_KEY;
 const segment=process.env.JAAD_RESEND_MARKETING_SEGMENT_ID;
 const from=process.env.JAAD_RESEND_MARKETING_FROM;
 return key&&segment&&uuidPattern.test(segment)&&from&&from.length<=254&&!/[\r\n]/.test(from)?{key,segment,from}:null;
}
export async function marketingRequest(config:NonNullable<ReturnType<typeof marketingConfig>>,path:string,method='GET',payload?:object) {
 if(!path.startsWith('/')||path.startsWith('//'))throw new Error('Invalid provider path');
 const response=await fetch('https://api.resend.com'+path,{
  method,headers:{Authorization:'Bearer '+config.key,Accept:'application/json',...(payload?{'Content-Type':'application/json'}:{})},
  ...(payload?{body:JSON.stringify(payload)}:{}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)
 });
 if(!response.ok)throw new Error('Provider request not confirmed');
 return readBoundedJson<Record<string,unknown>>(response,128*1024);
}
export function escapeEmail(value:string){return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||''));}
export function campaignHtml(body:string){
 // Plain text editor. No unsanitized HTML, hidden tracking scripts, arbitrary
 // template directives or links from untrusted imported fields.
 const text=escapeEmail(body).replace(/\{/g,'&#123;').replace(/\}/g,'&#125;').replace(/\n/g,'<br>');
 return '<!doctype html><html lang="en"><body style="margin:0;background:#f4f4f4;font-family:Arial,sans-serif;color:#141414"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" style="max-width:650px;background:#fff;border-radius:12px;overflow:hidden"><tr><td align="center" style="background:#000;padding:10px;border-bottom:3px solid #e30613"><img width="100" alt="JAAD Logistics" src="https://nflbwmmlzzznieovqkha.supabase.co/storage/v1/object/public/Image/icon.png" style="display:block;border:0"></td></tr><tr><td style="padding:24px;font-size:16px;line-height:1.6">Hello {{{contact.first_name|there}}},<br><br>'+text+'</td></tr><tr><td style="background:#000;color:#eee;padding:20px;font-size:13px;border-top:3px solid #e30613"><strong>Moving Business Without Borders</strong><br>support@jaadlogistics.com<br>+234 707 568 8573<br><a style="color:#fff" href="https://www.jaadlogistics.com">Visit JAAD Logistics</a><br><br><a style="color:#fff" href="{{{RESEND_UNSUBSCRIBE_URL}}}">Unsubscribe from marketing emails</a></td></tr></table></td></tr></table></body></html>';
}
