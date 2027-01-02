import 'server-only';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { createClient } from '@supabase/supabase-js';
import { normalizeIdentifier } from './platform-identifiers';

function digest(kind: 'account' | 'ip', value: string) {
  const key = process.env.JAAD_SECURITY_IDENTIFIER_HMAC_KEY;
  if (!key || key.length < 43) throw new Error('Login security unavailable');
  return createHmac('sha256', key).update('jaad:login:v1:' + kind + ':' + value).digest('hex');
}

// Use only Vercel's platform-controlled IP, never asserted client/XFF or CF headers.
// Deliberately independent of JAAD_IP_ACCESS_MODE (manual blocking/observations).
// IPv6 privacy-address rotations within the same /64 share a budget.
function trustedIpBucket(headers: Headers): string {
  if (process.env.VERCEL !== '1') throw new Error('Trusted login IP unavailable');
  const ip = normalizeIdentifier('ip', headers.get('x-vercel-forwarded-for'));
  if (isIP(ip) === 4) return ip;
  const [left, right] = ip.split('::');
  const a = left ? left.split(':') : [];
  const b = right ? right.split(':') : [];
  const words = right === undefined ? a : [...a, ...Array(8-a.length-b.length).fill('0'), ...b];
  if (words.length !== 8) throw new Error('Trusted login IP unavailable');
  return words.slice(0,4).map(word => word.padStart(4,'0')).join(':') + '::/64';
}

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Login security unavailable');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, {...init, signal: AbortSignal.timeout(5000)}) },
  });
}

function validRetry(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 900;
}

export async function reserveLoginIp(headers: Headers): Promise<number> {
  const {data,error} = await serviceClient().rpc('jaad_login_ip_reserve_v1', {
    p_digest: digest('ip', trustedIpBucket(headers)),
  });
  if (error || !validRetry(data)) throw new Error('Login security unavailable');
  return data;
}

export type LoginReservation = { retryAfter: number; digest: string; generation: string | null };

export async function reserveLoginAccount(email: string): Promise<LoginReservation> {
  const key = digest('account', normalizeIdentifier('email',email));
  const {data,error} = await serviceClient().rpc('jaad_login_account_reserve_v1',{p_digest:key});
  if (error || !data || !validRetry(data.retry_after)) throw new Error('Login security unavailable');
  if (data.retry_after > 0) return {retryAfter:data.retry_after, digest:key, generation:null};
  if (typeof data.generation !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.generation)) throw new Error('Login security unavailable');
  return {retryAfter:0, digest:key, generation:data.generation};
}

export async function clearLoginAccount(reservation: LoginReservation) {
  if (!reservation.generation) throw new Error('Login security unavailable');
  const {data,error} = await serviceClient().rpc('jaad_login_account_success_v1', {
    p_digest:reservation.digest, p_generation:reservation.generation,
  });
  if (error || data !== true) throw new Error('Login security unavailable');
}
