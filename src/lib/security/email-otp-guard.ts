import 'server-only';
import { createHmac } from 'node:crypto';
import { createServiceRoleClient } from '@/lib/admin-security';
import type { AuthPortal } from './verified-auth';

export async function emailOtpGuard(
  action: 'send' | 'attempt' | 'success', portal: AuthPortal,
  email: string, challenge: string, userId: string | null = null
): Promise<string> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Authentication unavailable');
  const hash = (value: string) => createHmac('sha256',key).update(value).digest('hex');
  const { data, error } = await createServiceRoleClient().rpc('jaad_email_otp_guard_v1', {
    p_action: action, p_user: userId,
    p_email_hash: hash('email:' + email.trim().toLowerCase()),
    p_challenge_hash: hash('challenge:' + portal + ':' + challenge),
  });
  if (error || typeof data !== 'string') throw new Error('Authentication unavailable');
  return data;
}
