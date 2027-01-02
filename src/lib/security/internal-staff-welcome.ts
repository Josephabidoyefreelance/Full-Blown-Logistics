import 'server-only';
import { Resend } from 'resend';
import { requireAdminContext, writeAuditEvent } from '@/lib/admin-security';
import { createClient } from '@/lib/supabase/server';

// Only the verified Super Admin can request mail to an active, enrolled internal staff account.
export async function sendInternalStaffWelcome(userId: string): Promise<{error: string|null; message?: string; warning?: string}> {
  const access = await requireAdminContext(['Super Admin']);
  if (!access.ok) return { error: access.error };
  const session = await createClient();
  const allowed = await session.rpc('jaad_internal_staff_ids');
  if (allowed.error || !Array.isArray(allowed.data) || !allowed.data.some(row => row.user_id === userId)) {
    return { error: 'This account is not an enrolled internal staff member.' };
  }
  const {data: target,error} = await access.context.admin.from('profiles').select('id,email,full_name,status,company_id').eq('id',userId).maybeSingle();
  const {data: config,error: configError} = await access.context.admin.from('jaad_platform_config').select('crm_company_id').eq('singleton',true).maybeSingle();
  if (error || configError || !target || target.status !== 'Active' || !config || target.company_id !== config.crm_company_id) return {error:'Active internal staff account required.'};
  const {data: identity,error: identityError} = await access.context.admin.auth.admin.getUserById(userId);
  if (identityError || !identity.user?.email || identity.user.email.toLowerCase() !== String(target.email).toLowerCase()) return {error:'Unable to verify the account email.'};
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return {error:'Welcome email is not configured on the server.'};
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const sent = await resend.emails.send({
      from: process.env.EMAIL_FROM,
      to: identity.user.email,
      subject: 'Your JAAD CRM staff account is ready',
      text: 'Your JAAD CRM internal staff account is ready. Sign in at https://www.jaadlogistics.com/admin/login using the work email and temporary password provided securely by your administrator. Complete email identity verification and choose a new password if prompted. If you did not expect this account, contact support@jaadlogistics.com. Never share your password or verification code by email.',
    }, {idempotencyKey:'jaad-staff-welcome/'+userId+'/'+Math.floor(Date.now()/3600000)});
    if (sent.error || !sent.data?.id) return {error:'Email provider did not confirm acceptance. Use Resend welcome email to retry.'};
    const warning = await writeAuditEvent(access.context,{action:'Staff welcome email accepted',entityType:'user',entityId:userId,details:{summary:'Welcome email accepted by configured provider.',providerId:sent.data.id}});
    return {error:null,message:'Welcome email accepted by the email provider.',...(warning?{warning}:{})};
  } catch {
    return {error:'Unable to confirm welcome email acceptance. Use Resend welcome email to retry.'};
  }
}
