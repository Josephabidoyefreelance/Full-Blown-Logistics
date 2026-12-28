'use server';

import { revalidatePath } from 'next/cache';
import { workspaceScope } from '@/lib/jaad-workspace-scope';

async function currentUserAndEntry(entryId?: string) {
  const scope = await workspaceScope('customer','clock');
  if (!scope) throw new Error('Workspace access denied.');
  const supabase = scope.db, companyId = scope.companyId, user = {id:scope.userId};
  let query = supabase.from('clock_entries').select('id, user_id, clock_out, paused_at, paused_seconds, pause_reason').eq('user_id', user.id).eq('company_id', companyId).is('clock_out', null);
  if (entryId) query = query.eq('id', entryId);
  const { data: entry, error: entryError } = await query.order('clock_in', { ascending: false }).limit(1).maybeSingle();
  if (entryError || !entry) throw new Error(entryError?.message || 'Active time session not found.');
  return { supabase, user, entry, companyId };
}

export async function clockIn() {
  const scope = await workspaceScope('customer','clock');
  if (!scope) throw new Error('Workspace access denied.');
  const {error,data} = await scope.db.rpc('jaad_stage10_clock_in',{p_company:scope.companyId,p_customer:scope.customerId});
  if (error || data !== true) throw new Error(error?.code === '23505' ? 'You are already clocked in.' : 'Clock-in unavailable. Please try again.');
  revalidatePath('/customer/dashboard/workspace/clock-tracker');
}

export async function setClockPaused(entryId: string, paused: boolean, idlePause = false) {
  if (!entryId) throw new Error('No active session found.');
  const { supabase, user, entry, companyId } = await currentUserAndEntry(entryId);
  const now = new Date();
  const update: Record<string, string | number | null> = {};
  if (paused && !entry.paused_at) {
    update.paused_at = now.toISOString();
    update.pause_reason = idlePause ? 'idle' : 'manual';
  } else if (!paused && entry.paused_at) {
    const pausedSeconds = Math.floor(Math.max(0, now.getTime() - new Date(entry.paused_at).getTime()) / 1000);
    update.paused_at = null;
    update.pause_reason = null;
    update.paused_seconds = Math.max(0, Number(entry.paused_seconds || 0)) + pausedSeconds;
    // JAAD policy: every paused interval is non-working time and must be
    // accounted for in Idle Time, whether it came from manual Pause or an
    // automatic away/inactivity pause. Never silently discard paused minutes.
    const { data: fresh, error: readError } = await supabase.from('clock_entries').select('idle_seconds').eq('id', entry.id).eq('user_id', user.id).eq('company_id', companyId).maybeSingle();
    if (readError) throw new Error(readError.message);
    update.idle_seconds = Math.max(0, Number(fresh?.idle_seconds || 0)) + pausedSeconds;
  }
  if (Object.keys(update).length) {
    const { error } = await supabase.from('clock_entries').update(update).eq('id', entry.id).eq('user_id', user.id).eq('company_id', companyId).is('clock_out', null);
    if (error) throw new Error(error.message);
  }
  revalidatePath('/customer/dashboard/workspace/clock-tracker');
}

export async function clockOut(entryId: string, notes: string) {
  const { supabase, user, entry, companyId } = await currentUserAndEntry(entryId);
  const now = new Date();
  const update: Record<string, string | number | null> = { clock_out: now.toISOString(), notes: notes.trim() || null };
  if (entry.paused_at) {
    const pausedMs = Math.max(0, now.getTime() - new Date(entry.paused_at).getTime());
    update.paused_at = null;
    update.pause_reason = null;
    update.paused_seconds = Math.max(0, Number(entry.paused_seconds || 0)) + Math.floor(pausedMs / 1000);
    const { data: fresh, error: readError } = await supabase.from('clock_entries').select('idle_seconds').eq('id', entry.id).eq('user_id', user.id).eq('company_id', companyId).maybeSingle();
    if (readError) throw new Error(readError.message);
    // Clocking out while paused closes the pause as idle time as well.
    update.idle_seconds = Math.max(0, Number(fresh?.idle_seconds || 0)) + Math.floor(pausedMs / 1000);
  }
  const { data: updated, error } = await supabase.from('clock_entries').update(update).eq('id', entry.id).eq('user_id', user.id).eq('company_id', companyId).is('clock_out', null).select('id').maybeSingle();
  if (error) throw new Error(error.message);
  if (!updated) throw new Error('Session was not closed. Refresh and try again.');
  revalidatePath('/customer/dashboard/workspace/clock-tracker');
}
