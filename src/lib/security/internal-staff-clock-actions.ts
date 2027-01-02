'use server';
import { requireAdminContext } from '@/lib/admin-security';
import { workspaceScope } from '@/lib/jaad-workspace-scope';

export type StaffClockRow = {
  id: string; name: string; status: 'Suspended' | 'Clocked in' | 'Paused' | 'Clocked out';
  clockIn: string | null;
};

export async function listInternalStaffClock(): Promise<StaffClockRow[] | null> {
  try {
    const access = await requireAdminContext(['Super Admin']);
    if (!access.ok) return null;
    const scope = await workspaceScope('internal', 'clock');
    if (!scope || scope.userId !== access.context.actor.id) return null;
    const { data: staff, error } = await scope.db.rpc('jaad_internal_staff_ids');
    if (error || !Array.isArray(staff)) return null;
    const ids = staff.map((row: {user_id: string}) => row.user_id);
    if (!ids.length) return [];
    if (ids.length > 500) return null; // Internal-only bounded roster; paginate at larger scale.
    const db = access.context.admin;
    const [profiles, clocks] = await Promise.all([
      db.from('profiles').select('id,full_name,status').eq('company_id',scope.companyId).in('id',ids).order('full_name'),
      db.from('clock_entries').select('user_id,clock_in,paused_at').eq('company_id',scope.companyId).in('user_id',ids).is('clock_out',null).order('clock_in',{ascending:false}),
    ]);
    if (profiles.error || clocks.error) return null;
    const current = new Map<string, {clock_in: string; paused_at: string | null}>();
    for (const c of clocks.data ?? []) if (!current.has(c.user_id)) current.set(c.user_id,c);
    return (profiles.data ?? []).map(p => {
      const entry = current.get(p.id);
      const active = String(p.status).toLowerCase() === 'active';
      return { id:p.id, name:p.full_name || 'Staff member', status:!active ? 'Suspended' : entry?.paused_at ? 'Paused' : entry ? 'Clocked in' : 'Clocked out', clockIn:active && entry ? entry.clock_in : null };
    });
  } catch { return null; }
}
