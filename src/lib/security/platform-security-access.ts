import 'server-only';
import { requireAdminContext } from '@/lib/admin-security';
import { createClient } from '@/lib/supabase/server';

export async function platformSecurityAccess() {
  const access = await requireAdminContext(['Super Admin']);
  if (!access.ok) return null;
  const session = await createClient();
  const [{ data: { user },error }, role, verified, company] = await Promise.all([
    session.auth.getUser(),
    session.rpc('jaad_current_user_is_super_admin'),
    session.rpc('jaad_admin_session_is_verified'),
    session.rpc('jaad_current_company_id'),
  ]);
  if (error || !user || user.is_anonymous || user.id !== access.context.actor.id ||
      role.error || role.data!==true || verified.error || verified.data!==true ||
      company.error || typeof company.data !== 'string') return null;
  const internal = await session.rpc('jaad_stage10_internal_scope',{p_company:company.data});
  if (internal.error || internal.data !== true) return null;
  return access.context;
}

export function samePlatformOrigin(request: Request): boolean {
  const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!configured) return false;
  try {
    const origin = new URL(configured).origin;
    const allowed = new Set([origin]);
    // Identity of the known production domain, not user-supplied forwarded hosts.
    if (origin==='https://jaadlogistics.com'||origin==='https://www.jaadlogistics.com') {
      allowed.add('https://jaadlogistics.com');allowed.add('https://www.jaadlogistics.com');
    }
    return allowed.has(request.headers.get('origin')||'');
  } catch { return false; }
}

export function securityJson(body: unknown,status=200) {
  return Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
