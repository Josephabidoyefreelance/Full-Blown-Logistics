import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/admin-security';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { internalHrCompany } from '@/lib/security/recruitment-access';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}) {
  const fail=(status:number)=>NextResponse.json({error:'Document unavailable'},{status,headers});
  const {id}=await params;
  if(!uuid.test(id))return fail(400);
  const portal=req.nextUrl.searchParams.get('portal');
  let company:string|null=null;
  if(portal==='customer'){const access=await requireCustomerModule('hr');if(access.ok)company=access.context.companyId;}
  else if(portal==='internal')company=await internalHrCompany();
  if(!company)return fail(403);
  const db=await createClient();
  const {data,error}=await db.from('applicants').select('posting_id,cv_url').eq('id',id).eq('company_id',company).maybeSingle();
  if(error||!data||!uuid.test(data.posting_id||''))return fail(404);
  const path=String(data.cv_url||'');
  const parts=path.split('/');
  if(parts.length!==3||parts[0]!=='incoming'||parts[1]!==data.posting_id||!/^([0-9a-f-]{36})\.(pdf|doc|docx)$/i.test(parts[2]))return fail(404);
  const {data:job,error:jobError}=await db.from('career_postings').select('id').eq('id',data.posting_id).eq('company_id',company).maybeSingle();
  if(jobError||!job)return fail(404);
  try {
    const {data:file,error:downloadError}=await createServiceRoleClient().storage.from('applicant-cvs').download(path);
    if(downloadError||!file||file.size>5*1024*1024)return fail(404);
    return new NextResponse(await file.arrayBuffer(),{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="${parts[2]}"`}});
  } catch {return fail(503);}
}
