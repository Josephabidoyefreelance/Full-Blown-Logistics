'use server';
import { revalidatePath } from 'next/cache';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { createClient } from '@/lib/supabase/server';

type Result = { error?: string; message?: string };
async function owner() {
  const access = await requireCustomerModule('dashboard');
  if (!access.ok || !access.context.isCustomerOwner || !access.context.isBillingOwner) return null;
  return { context: access.context, db: await createClient() };
}
export async function publishCustomerAnnouncement(input: { title: string; body: string; publishAt: string | null; expiresInHours: number | null; priority: 'normal' | 'urgent' }): Promise<Result> {
  const access = await owner();
  if (!access) return { error: 'Only the authorized company owner can publish announcements.' };
  const title = String(input?.title ?? '').trim(), body = String(input?.body ?? '').trim();
  if (title.length < 3 || title.length > 120 || body.length < 3 || body.length > 5000)
    return { error: 'Enter a title (3–120 characters) and message (3–5,000 characters).' };
  const now = Date.now();
  const date = input?.publishAt ? new Date(input.publishAt) : new Date(now);
  const time = date.getTime();
  if (!Number.isFinite(time) || (input?.publishAt && time < now + 60000) || time > now + 366 * 86400000)
    return { error: 'Schedule between one minute and one year ahead.' };
  if (input?.priority !== 'normal' && input?.priority !== 'urgent') return { error: 'Choose a valid priority.' };
  const expiry = input?.expiresInHours;
  if (expiry !== null && (!Number.isInteger(expiry) || expiry < 1 || expiry > 8760)) return { error: 'Choose a whole number of hours from 1 to 8,760, or disable automatic expiry.' };
  const { error, data } = await access.db.rpc('jaad_stage10_publish_company_announcement_v3', {
    p_customer: access.context.customerId, p_title: title, p_body: body, p_publish_at: date.toISOString(), p_expires_hours: expiry, p_priority: input.priority,
  });
  if (error || !data) return { error: 'Announcement could not be saved.' };
  revalidatePath('/customer/dashboard');
  revalidatePath('/customer/dashboard/announcements');
  return { message: input?.publishAt ? 'Announcement scheduled.' : 'Announcement published.' };
}
export async function deleteCustomerAnnouncement(id: string): Promise<Result> {
  const access = await owner();
  if (!access) return { error: 'Only the authorized company owner can delete announcements.' };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) return { error: 'Invalid announcement.' };
  const { data, error } = await access.db.rpc('jaad_stage10_delete_company_announcement', { p_customer: access.context.customerId, p_id: id });
  if (error || !data) return { error: 'Announcement unavailable or already deleted.' };
  revalidatePath('/customer/dashboard');
  revalidatePath('/customer/dashboard/announcements');
  return { message: 'Announcement deleted.' };
}
