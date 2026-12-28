import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';

type CalendarState = {
  state: string;
  userId: string;
  scopeKey?: string;
  portal: 'internal' | 'erp' | 'customer';
  issuedAt: number;
};

const MAX_AGE = 600000;

function signingKey(): Buffer {
  const value = process.env.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY;

  if (!value) {
    throw new Error('Calendar security configuration missing.');
  }

  const master = Buffer.from(value, 'base64');

  if (master.length !== 32) {
    throw new Error('Invalid Calendar security configuration.');
  }

  return createHmac('sha256', master)
    .update('jaad-calendar-oauth-state-signing-v1')
    .digest();
}

export function signCalendarState(
  binding: CalendarState
): string {
  const payload = Buffer.from(
    JSON.stringify(binding),
    'utf8'
  ).toString('base64url');

  const signature = createHmac('sha256', signingKey())
    .update(payload)
    .digest('base64url');

  return `${payload}.${signature}`;
}

export function verifyCalendarState(
  value: string
): CalendarState | null {
  try {
    if (!value || value.length > 2048) return null;

    const parts = value.split('.');

    if (parts.length !== 2) return null;

    const [payload, signature] = parts;

    if (
      !/^[A-Za-z0-9_-]+$/.test(payload) ||
      !/^[A-Za-z0-9_-]+$/.test(signature)
    ) return null;

    const supplied = Buffer.from(signature, 'base64url');

    const expected = createHmac('sha256', signingKey())
      .update(payload)
      .digest();

    if (supplied.length !== expected.length) return null;

    if (!timingSafeEqual(supplied, expected)) return null;

    const binding = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    );

    if (
      !binding ||
      typeof binding.state !== 'string' ||
      !/^[a-f0-9]{64}$/.test(binding.state) ||
      typeof binding.userId !== 'string' ||
      !binding.userId ||
      !['internal', 'erp', 'customer'].includes(binding.portal) ||
      typeof binding.issuedAt !== 'number' ||
      !Number.isSafeInteger(binding.issuedAt)
    ) return null;

    const age = Date.now() - binding.issuedAt;

    if (age < 0 || age > MAX_AGE) return null;

    return binding as CalendarState;

  } catch {
    return null;
  }
}