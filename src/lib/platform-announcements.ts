import 'server-only';
import { createClient } from '@/lib/supabase/server';
import type { PlatformAnnouncement, AnnouncementPortal } from '@/lib/platform-announcement-types';

// Executed with the caller's session, never a service-role client.
// The database independently verifies the portal and returns only live notices.
export async function readPlatformAnnouncements(portal: AnnouncementPortal): Promise<{ notices: PlatformAnnouncement[]; status: number }> {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || user.is_anonymous) return { notices: [], status: 401 };
    const { data, error } = await supabase.rpc('jaad_read_platform_announcements_v2', { p_portal: portal });
    if (error) return { notices: [], status: error.code === '42501' ? 403 : 503 };
    if (!Array.isArray(data)) return { notices: [], status: 503 };
    const notices = data.filter((row: PlatformAnnouncement) =>
      (row.audience === 'external' || (portal === 'internal' && row.audience === 'internal'))
      && typeof row.id === 'string' && typeof row.title === 'string' && typeof row.body === 'string');
    return { notices, status: 200 };
  } catch { return { notices: [], status: 503 }; }
}
