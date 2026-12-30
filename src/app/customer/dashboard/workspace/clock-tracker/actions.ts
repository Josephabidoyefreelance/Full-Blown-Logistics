'use server';

import { revalidatePath } from 'next/cache';
import { workspaceScope } from '@/lib/jaad-workspace-scope';

export async function clockIn() {
  const scope = await workspaceScope('customer','clock');
  if (!scope) throw new Error('Workspace access denied.');
  const {error,data} = await scope.db.rpc('jaad_stage10_clock_in',{p_company:scope.companyId,p_customer:scope.customerId});
  if (error || data !== true) throw new Error(error?.code === '23505' ? 'You are already clocked in.' : 'Clock-in unavailable. Please try again.');
  revalidatePath('/customer/dashboard/workspace/clock-tracker');
}

async function transition(entryId: string, operation: 'pause' | 'idle' | 'resume' | 'out', notes = '') {
  const scope = await workspaceScope('customer','clock');
  if (!scope) throw new Error('Workspace access denied.');
  if (!/^[0-9a-f-]{36}$/i.test(entryId) || notes.length > 2000) throw new Error('Invalid session or note.');
  const {data,error} = await scope.db.rpc('jaad_stage10_clock_transition',{p_company:scope.companyId,p_customer:scope.customerId,p_entry:entryId,p_operation:operation,p_notes:notes.trim()});
  if (error || data !== true) throw new Error('Clock state was not saved. Refresh and try again.');
  revalidatePath('/customer/dashboard/workspace/clock-tracker');
}
export async function setClockPaused(entryId: string, paused: boolean, idlePause = false) {
  await transition(entryId, paused ? idlePause ? 'idle' : 'pause' : 'resume');
}
export async function clockOut(entryId: string, notes: string) {
  await transition(entryId, 'out', notes);
}
