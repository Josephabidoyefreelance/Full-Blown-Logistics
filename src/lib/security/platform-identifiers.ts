import 'server-only';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

export type IdentifierKind = 'ip' | 'email' | 'phone';

export function normalizeIdentifier(kind: IdentifierKind, input: unknown): string {
  if (typeof input !== 'string' || input.length > 254) throw new Error('Invalid identifier');
  const value = input.trim();
  if (kind === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error('Invalid email address');
    return value.toLowerCase();
  }
  if (kind === 'phone') {
    // Require country code; do not silently assume a country.
    if (!/^\+[0-9 ()-]+$/.test(value)) throw new Error('Use an international phone number');
    const e164 = value.replace(/[ ()-]/g,'');
    if (!/^\+[1-9]\d{6,14}$/.test(e164)) throw new Error('Invalid phone number');
    return e164;
  }
  if (kind !== 'ip' || value.includes('%') || !isIP(value)) throw new Error('Invalid IP address');
  if (isIP(value) === 4) return value;
  const canonical = new URL('http://[' + value + ']').hostname.slice(1,-1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (mapped) {
    const a = parseInt(mapped[1],16), b = parseInt(mapped[2],16);
    return [a>>>8,a&255,b>>>8,b&255].join('.');
  }
  return canonical;
}

export function maskIdentifier(kind: IdentifierKind, normalized: string): string {
  if (kind === 'email') {
    const [local,domain] = normalized.split('@');
    return local.slice(0,1) + '•••@' + domain.slice(0,2) + '•••';
  }
  if (kind === 'phone') return normalized.slice(0,3) + '••••••' + normalized.slice(-2);
  if (isIP(normalized) === 4) return normalized.split('.').slice(0,2).join('.') + '.••.••';
  return normalized.split(':').slice(0,2).join(':') + ':••••';
}

export function guardIdentifier(kind: IdentifierKind, input: unknown) {
  const normalized = normalizeIdentifier(kind,input);
  // Dedicated long-lived server-only secret. Rotating it requires a planned reindex.
  const secret = process.env.JAAD_SECURITY_IDENTIFIER_HMAC_KEY;
  if (!secret || secret.length < 43) throw new Error('Security identifier key is not configured');
  const digest = createHmac('sha256',secret).update('jaad:guard:v1:' + kind + ':' + normalized).digest('hex');
  return { normalized, digest, masked: maskIdentifier(kind,normalized) };
}
