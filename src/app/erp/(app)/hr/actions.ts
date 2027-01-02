'use server';
import { sanitizeSupportRaster } from '@/lib/security/support-raster-sanitizer';
import { internalHrCompany } from '@/lib/security/recruitment-access';
import {createClient} from '@/lib/supabase/server'; import {revalidatePath} from 'next/cache';
const APPLICANT_STAGES=['New Applications','Screening','Interview','Offer','Hired']; const LEAVE_STAGES=['Pending','Awaiting Approval','Approved','Declined']; const BUCKET='employee-documents'; const PUBLIC_BUCKET='employee-public';
async function uploadFile(supabase:any,file:File|undefined,folder:string){if(!file||file.size===0)return null;if(folder.endsWith('/passport')){const max=3*1024*1024;if(file.size>max)throw new Error('Employee photograph must be 3 MB or smaller.');let raster:Buffer;try{raster=await sanitizeSupportRaster(Buffer.from(await file.arrayBuffer()),file.type,max);}catch{throw new Error('Please upload a valid PNG, JPEG or WebP photograph.');}const extension=file.type==='image/jpeg'?'jpg':file.type==='image/png'?'png':'webp';const path=`${folder}/${crypto.randomUUID()}.${extension}`;const {error}=await supabase.storage.from(BUCKET).upload(path,raster,{upsert:false,contentType:file.type});if(error)throw new Error(error.message);return path;}if(file.size>8*1024*1024)throw new Error('Files must be 8MB or smaller.');const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,'_');const path=`${folder}/${crypto.randomUUID()}-${safe}`;const {error}=await supabase.storage.from(BUCKET).upload(path,file,{upsert:false,contentType:file.type||'application/octet-stream'});if(error)throw new Error(error.message);return path;}
export async function updateApplicantStage(id:string,stage:string){if(!id||!APPLICANT_STAGES.includes(stage))return{error:'Invalid applicant stage.'};const s=await createClient();const company=await internalHrCompany();if(!company)return{error:'HR access required.'};const{data,error}=await s.from('applicants').update({stage}).eq('id',id).eq('company_id',company).select('id').maybeSingle();if(error)return{error:error.message};if(!data)return{error:'Applicant not found.'};revalidatePath('/erp/hr');return{error:null};}
export async function setLeaveStatus(id:string,status:string){
  const company = await internalHrCompany();
  if (!company) return {error:'Verified HR access required.'};
  if(!id || !LEAVE_STAGES.includes(status))
    return {error:'Invalid leave status.'};

  const s = await createClient();

  const {data:leave,error:readError} = await s
    .from('leave_requests')
    .select('id,employee_id,from_date,to_date')
    .eq('id',id)
    .eq('company_id',company)
    .maybeSingle();

  if(readError || !leave)
    return {error:'Leave request not found or access denied.'};

  if(!leave.employee_id)
    return {error:'No employee is linked to this request.'};

  const {data:employee,error:employeeError} = await s
    .from('employees')
    .select('id,status')
    .eq('id',leave.employee_id)
    .eq('company_id',company)
    .maybeSingle();

  if(employeeError || !employee)
    return {error:'Employee access denied.'};

  const {data:updated,error} = await s
    .from('leave_requests')
    .update({status})
    .eq('id',id)
    .eq('company_id',company)
    .select('id')
    .maybeSingle();

  if(error || !updated)
    return {error:error?.message || 'Leave update failed.'};

  const today = new Date().toISOString().slice(0,10);

  const {data:activeLeaves,error:activeError} = await s
    .from('leave_requests')
    .select('id')
    .eq('company_id',company)
    .eq('employee_id',leave.employee_id)
    .eq('status','Approved')
    .lte('from_date',today)
    .gte('to_date',today)
    .limit(1);

  if(activeError)
    return {error:'Leave saved, but employee status could not be synchronized.'};

  const nextStatus = activeLeaves?.length ? 'On Leave' : 'Active';

  if(['Active','On Leave'].includes(employee.status)){
    const {error:statusError} = await s
      .from('employees')
      .update({status:nextStatus})
      .eq('id',employee.id)
      .eq('company_id',company)
      .in('status',['Active','On Leave']);

    if(statusError)
      return {error:'Leave saved, but employee status update failed.'};
  }

  revalidatePath('/erp/hr');
  revalidatePath('/erp/hr/employee-portal');

  return {error:null,message:`Leave request moved to ${status}.`};
}

export async function syncEmployeeLeaveStatuses(){
  const company = await internalHrCompany();
  if (!company) return {error:'Verified HR access required.'};

  const s = await createClient();
  const today = new Date().toISOString().slice(0,10);

  const {data:employees,error:employeeError} = await s
    .from('employees')
    .select('id,status')
    .eq('company_id',company)
    .in('status',['Active','On Leave']);

  if(employeeError) return {error:employeeError.message};

  const {data:approved,error:leaveError} = await s
    .from('leave_requests')
    .select('employee_id')
    .eq('company_id',company)
    .eq('status','Approved')
    .lte('from_date',today)
    .gte('to_date',today);

  if(leaveError) return {error:leaveError.message};

  const activeIds = new Set(
    (approved ?? []).map(leave => leave.employee_id)
  );

  for(const employee of employees ?? []){
    const status = activeIds.has(employee.id)
      ? 'On Leave'
      : 'Active';

    if(employee.status === status) continue;

    const {error} = await s
      .from('employees')
      .update({status})
      .eq('id',employee.id)
      .eq('company_id',company)
      .eq('status',employee.status);

    if(error) return {error:error.message};
  }

  return {error:null};
}

export async function createEmployee(fd:FormData){
  const tenantCompanyId = await internalHrCompany();
  if (!tenantCompanyId)
    return {error:'Verified HR access required.'};
  try{const s=await createClient();const name=String(fd.get('name')||'').trim();const department=String(fd.get('department')||'').trim();const role_title=String(fd.get('role_title')||'').trim();if(!name||!department||!role_title)return{error:'Full name, department and role are required.'};const passport_path=await uploadFile(s,fd.get('passport') as File,`${tenantCompanyId}/employees/passport`);const signature_path=await uploadFile(s,fd.get('signature') as File,`${tenantCompanyId}/employees/signatures`);const id_document_path=await uploadFile(s,fd.get('id_document') as File,`${tenantCompanyId}/employees/ids`);const suppliedEmployeeId=String(fd.get('employee_id')||'').trim(); const initials=name.split(/\s+/).filter(Boolean).map(x=>x[0]).join('').slice(0,3).toUpperCase();  const now=new Date(); const generated=`JAAD/${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}/${crypto.randomUUID()}`; const employee_id=suppliedEmployeeId||generated;const payload={company_id:tenantCompanyId,employee_id,name,department,role_title,status:String(fd.get('status')||'Active'),email:String(fd.get('email')||'').trim()||null,phone:String(fd.get('phone')||'').trim()||null,last_residence:String(fd.get('last_residence')||'').trim()||null,current_residence:String(fd.get('current_residence')||'').trim()||null,city:String(fd.get('city')||'').trim()||null,state:String(fd.get('state')||'').trim()||null,date_of_birth:String(fd.get('date_of_birth')||'').trim()||null,nationality:String(fd.get('nationality')||'').trim()||null,emergency_contact_name:String(fd.get('emergency_contact_name')||'').trim()||null,emergency_contact_phone:String(fd.get('emergency_contact_phone')||'').trim()||null,address:String(fd.get('address')||'').trim()||null,lga:String(fd.get('lga')||'').trim()||null,gender:String(fd.get('gender')||'').trim()||null,marital_status:String(fd.get('marital_status')||'').trim()||null,nin_number:String(fd.get('nin_number')||'').trim()||null,passport_number:String(fd.get('passport_number')||'').trim()||null,employment_date:String(fd.get('employment_date')||'').trim()||null,next_of_kin_name:String(fd.get('next_of_kin_name')||'').trim()||null,next_of_kin_phone:String(fd.get('next_of_kin_phone')||'').trim()||null,next_of_kin_address:String(fd.get('next_of_kin_address')||'').trim()||null,passport_path,signature_path,id_document_path};const{error}=await s.from('employees').insert(payload);if(error)return{error:error.message};revalidatePath('/erp/hr');return{error:null};}catch(e:any){return{error:e?.message||'Unable to save employee.'}}}
export async function updateEmployee(id:string,fd:FormData){
  const tenantCompanyId = await internalHrCompany();
  if (!tenantCompanyId)
    return {error:'Verified HR access required.'};
  try{
    const s=await createClient();
    if(!id)return{error:'Employee ID is required.'};
    const existing=await s.from('employees').select('passport_path,signature_path,id_document_path').eq('id',id).eq('company_id',tenantCompanyId).maybeSingle();
    if(existing.error || !existing.data)return{error:'Employee access denied.'};
    for(const key of ['name','department','role_title']){
      if(fd.has(key) && !String(fd.get(key) || '').trim()){
        return {error:`${key.replace('_',' ')} is required.`};
      }
    }
    const passport_path=await uploadFile(s,fd.get('passport') as File,`${tenantCompanyId}/employees/passport`)||existing.data?.passport_path||null;
    const signature_path=await uploadFile(s,fd.get('signature') as File,`${tenantCompanyId}/employees/signatures`)||existing.data?.signature_path||null;
    const id_document_path=await uploadFile(s,fd.get('id_document') as File,`${tenantCompanyId}/employees/ids`)||existing.data?.id_document_path||null;
    const payload:any={name:String(fd.get('name')||'').trim(),department:String(fd.get('department')||'').trim(),role_title:String(fd.get('role_title')||'').trim(),email:String(fd.get('email')||'').trim()||null,phone:String(fd.get('phone')||'').trim()||null,address:String(fd.get('address')||'').trim()||null,last_residence:String(fd.get('last_residence')||'').trim()||null,current_residence:String(fd.get('current_residence')||'').trim()||null,city:String(fd.get('city')||'').trim()||null,state:String(fd.get('state')||'').trim()||null,lga:String(fd.get('lga')||'').trim()||null,date_of_birth:String(fd.get('date_of_birth')||'').trim()||null,gender:String(fd.get('gender')||'').trim()||null,marital_status:String(fd.get('marital_status')||'').trim()||null,nationality:String(fd.get('nationality')||'').trim()||null,nin_number:String(fd.get('nin_number')||'').trim()||null,passport_number:String(fd.get('passport_number')||'').trim()||null,employment_date:String(fd.get('employment_date')||'').trim()||null,next_of_kin_name:String(fd.get('next_of_kin_name')||'').trim()||null,next_of_kin_phone:String(fd.get('next_of_kin_phone')||'').trim()||null,next_of_kin_address:String(fd.get('next_of_kin_address')||'').trim()||null,emergency_contact_name:String(fd.get('emergency_contact_name')||'').trim()||null,emergency_contact_phone:String(fd.get('emergency_contact_phone')||'').trim()||null,passport_path,signature_path,id_document_path};
    for(const key of Object.keys(payload)){
      if(!['passport_path','signature_path','id_document_path'].includes(key) && !fd.has(key)){
        delete payload[key];
      }
    }
    const {error}=await s.from('employees').update(payload).eq('id',id).eq('company_id',tenantCompanyId); if(error)return{error:error.message}; revalidatePath('/erp/hr'); return{error:null};
  }catch(e:any){return{error:e?.message||'Unable to update employee.'}}
}

export async function createLeaveRequest(fd:FormData){
    const company = await internalHrCompany();
  if (!company)
    return {error:'Verified HR access required.'};
  const s=await createClient();
  const employee_id=String(fd.get('employee_id')||'').trim();
  const leave_type=String(fd.get('leave_type')||'').trim();
  const from_date=String(fd.get('from_date')||'').trim();
  const to_date=String(fd.get('to_date')||'').trim();
  const reason=String(fd.get('reason')||'').trim()||null;

  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employee_id))
    return {error:'Select a valid employee.'};

  if(!['Annual','Sick','Maternity','Paternity','Unpaid'].includes(leave_type))
    return {error:'Select a valid leave type.'};

  if(!/^\d{4}-\d{2}-\d{2}$/.test(from_date)||!/^\d{4}-\d{2}-\d{2}$/.test(to_date)||from_date>to_date)
    return {error:'Select valid leave dates.'};

  const {data:employee,error:employeeError}=await s
    .from('employees')
    .select('id,name,status,company_id')
    .eq('id',employee_id)
    .eq('company_id',company)
    .maybeSingle();

  if(employeeError||!employee||String(employee.status).toLowerCase()!=='active')
    return {error:'The selected employee is unavailable.'};

    const {data:allowed,error:authorizationError} = await s.rpc(
    'jaad_can_manage_employee_letters',
    {
      p_employee_id:employee.id,
      p_portal:'internal'
    }
  );

  if (authorizationError || allowed !== true)
    return {error:'Employee access denied.'};

  const {error}=await s.from('leave_requests').insert({
    employee_id:employee.id,
    employee_name:employee.name,
    leave_type,
    from_date,
    to_date,
    status:'Pending',
    reason
  });

  if(error)return {error:'Unable to submit leave request.'};

  revalidatePath('/erp/hr');
  return {error:null};
}

export async function createCareerPosting(fd:FormData){const company=await internalHrCompany();if(!company)return{error:'HR access required.'};const s=await createClient();const{data:internal,error:companyError}=await s.rpc('jaad_is_internal_career_company',{p_company_id:company});if(companyError||internal!==true)return{error:'Internal recruitment access required.'};const title=String(fd.get('title')||'').trim();const location=String(fd.get('location')||'Lagos, Nigeria').trim();const employment_type=String(fd.get('employment_type')||'Full-time').trim();const description=String(fd.get('description')||'').trim();if(!title||!description)return{error:'Title and description are required.'};const{error}=await s.from('career_postings').insert({company_id:company,title,location,employment_type,description});if(error)return{error:error.message};revalidatePath('/erp/hr');return{error:null};}
export async function removeCareerPosting(id:string){const company=await internalHrCompany();if(!company)return{error:'HR access required.'};const s=await createClient();const{error}=await s.from('career_postings').delete().eq('id',id).eq('company_id',company);if(error)return{error:error.message};revalidatePath('/erp/hr');return{error:null};}
export async function castEmployeeRating(id: string, ratings: { appearance: number; behavior: number; communication: number; teamwork: number; reliability: number; leadership: number }) {
  const company = await internalHrCompany();
  if (!company) return {error:'Verified HR access required.'};
  const values = [
    ratings?.appearance,
    ratings?.behavior,
    ratings?.communication,
    ratings?.teamwork,
    ratings?.reliability,
    ratings?.leadership
  ];
  if (!id || values.some((value) => !Number.isInteger(value) || value < 1 || value > 5)) {
    return { error: 'Every rating must be a whole number from 1 to 5.' };
  }
  const s = await createClient();
  const { data: { user } } = await s.auth.getUser();
  if (!user) return { error: 'You must be signed in to submit an employee rating.' };
  const {data:employee,error:employeeError} = await s
    .from('employees')
    .select('id')
    .eq('id',id)
    .eq('company_id',company)
    .maybeSingle();

  if(employeeError || !employee)
    return {error:'Employee unavailable or access denied.'};
  const { error } = await s.rpc('cast_employee_rating_v2', {
    employee_uuid: id,
    rater_uuid: user.id,
    appearance_score: ratings.appearance,
    behavior_score: ratings.behavior,
    communication_score: ratings.communication,
    teamwork_score: ratings.teamwork,
    reliability_score: ratings.reliability,
    leadership_score: ratings.leadership,
  });
  if (error) return { error: error.message };
  revalidatePath('/erp/hr');

  revalidatePath(`/employee-of-the-year/${id}`);
  return { error: null };
}

export async function voteEmployee(id:string,_currentVotes:number){
  const company = await internalHrCompany();
  if (!company) return {error:'Verified HR access required.'};
  const s = await createClient();

  const {data:employee,error:employeeError} = await s
    .from('employees')
    .select('id')
    .eq('id',id)
    .eq('company_id',company)
    .maybeSingle();

  if(employeeError || !employee)
    return {error:'Employee unavailable or access denied.'};

  const {error} = await s.rpc('vote_employee',{
    employee_uuid:id
  });

  if(error) return {error:error.message};

  revalidatePath('/erp/hr');
  revalidatePath(`/employee-of-the-year/${id}`);
  return {error:null};
}
export async function updateEmployeeOfferHeading(id:string,headingHtml:string){const s=await createClient();const{error}=await s.from('employees').update({offer_heading:headingHtml}).eq('id',id);if(error)return{error:error.message};revalidatePath('/erp/hr');return{error:null};}


export async function createEmployeeLetter(input:{employeeId:string;letterType:string;body:string}){
  const s=await createClient();
  if(!input.employeeId||!input.letterType||!input.body.trim())return{error:'Letter type and content are required.'};
  const {error}=await s.from('employee_letters').insert({employee_id:input.employeeId,letter_type:input.letterType,body:input.body,status:'Sent'});
  if(error)return{error:error.message};
  revalidatePath('/erp/hr');revalidatePath('/erp/hr/employee-portal');return{error:null};
}

// Next.js Server Actions must be exported as async functions, not re-exported.
export async function submitPublicVote(
  id: string,
  ratings: { appearance: number; behavior: number; communication: number; teamwork: number; reliability: number; leadership: number }
) {
  const { submitPublicVote: castVote } = await import('./vote/[id]/actions');
  return castVote(id, ratings);
}
