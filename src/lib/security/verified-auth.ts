import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { randomBytes, createHash } from 'node:crypto';

export type AuthPortal = 'admin' | 'customer';

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error('Authentication service unavailable');
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function challengeHash(value: string): string {
  if (!/^[a-f0-9]{64}$/.test(value)) {
    throw new Error('Invalid authentication challenge');
  }

  return createHash('sha256')
    .update(value, 'utf8')
    .digest('hex');
}

export async function beginVerifiedChallenge(
  portal: AuthPortal,
  userId: string,
  passwordSessionId: string,
): Promise<string> {
  const challenge = randomBytes(32).toString('hex');

  const rpc = portal === 'admin'
    ? 'jaad_begin_admin_verified_login'
    : 'jaad_begin_verified_login';

  const { data, error } = await serviceClient().rpc(rpc, {
    p_user_id: userId,
    p_password_session_id: passwordSessionId,
    p_challenge_hash: challengeHash(challenge),
  });

  if (error || typeof data !== 'string' || !data) {
    console.error('[JAAD_AUTH_CHALLENGE]', {
      portal,
      rpc,
      code: error?.code ?? 'INVALID_RESPONSE',
    });

    throw new Error('Authentication challenge rejected');
  }

  return challenge;
}

export async function completeVerifiedChallenge(
  portal: AuthPortal,
  userId: string,
  otpSessionId: string,
  challenge: string,
): Promise<boolean> {
  const rpc = portal === 'admin'
    ? 'jaad_complete_admin_verified_login'
    : 'jaad_complete_verified_login';

  const { data, error } = await serviceClient().rpc(rpc, {
    p_user_id: userId,
    p_otp_session_id: otpSessionId,
    p_challenge_hash: challengeHash(challenge),
  });

  return !error && data === true;
}