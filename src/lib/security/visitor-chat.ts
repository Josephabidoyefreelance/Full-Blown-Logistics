import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export function visitorService() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error('Visitor service unavailable.');
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export function createVisitorToken() {
  return randomBytes(32).toString('hex');
}

export function hashVisitorToken(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) {
    throw new Error('Invalid visitor credential.');
  }

  return createHash('sha256').update(token).digest('hex');
}

export async function validateVisitorToken(token: string) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;

  const db = visitorService();

  const { data, error } = await db.rpc(
    'jaad_validate_visitor_session',
    { p_token_hash: hashVisitorToken(token) }
  );

  if (error || typeof data !== 'string') return null;

  return data;
}