import 'server-only';
import { createClient } from '@/lib/supabase/server';

// The public platform knowledge base is internal JAAD support data, not tenant data.
export async function authorizedKbImportClient() {
  try {
    const db = await createClient();
    const { data: { user }, error } = await db.auth.getUser();
    if (error || !user || user.is_anonymous) return null;
    const { data: verified, error: verificationError } = await db.rpc('jaad_admin_session_is_verified');
    if (verificationError || verified !== true) return null;
    const { data: allowed, error: permissionError } = await db.rpc('jaad_visitor_support_authorized');
    if (permissionError || allowed !== true) return null;
    // Keep RLS in force by returning the authenticated user's client.
    return db;
  } catch {
    // Failure only hides/disables the new importer; existing KB controls are unchanged.
    return null;
  }
}
