import 'server-only';

import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';

const MAX_AGE_MS = 10 * 60 * 1000;

type GmailOAuthState = {
  state: string;
  userId: string;
  companyId: string;
  portal: 'internal' | 'customer' | 'erp';
  issuedAt: number;
};

function signingKey(): Buffer {
  const key = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;

  if (!key || !/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error('Invalid Gmail security configuration.');
  }

  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update('jaad-gmail-oauth-state-signing-v1')
    .digest();
}

function signature(payload: string): Buffer {
  return createHmac('sha256', signingKey())
    .update(payload)
    .digest();
}

function isValid(value: GmailOAuthState): boolean {
  const age = Date.now() - value.issuedAt;

  return (
    typeof value.state === 'string' &&
    /^[0-9a-f]{64}$/.test(value.state) &&
    typeof value.userId === 'string' &&
    value.userId.trim().length > 0 &&
    typeof value.companyId === 'string' &&
    value.companyId.trim().length > 0 &&
    ['internal', 'customer', 'erp'].includes(value.portal) &&
    Number.isSafeInteger(value.issuedAt) &&
    age >= 0 &&
    age <= MAX_AGE_MS
  );
}

export function signGmailOAuthState(
  value: GmailOAuthState,
): string {
  if (!isValid(value)) {
    throw new Error('Invalid Gmail OAuth state.');
  }

  const payload = Buffer.from(
    JSON.stringify(value),
    'utf8',
  ).toString('base64url');

  return [
    payload,
    signature(payload).toString('base64url'),
  ].join('.');
}

export function verifyGmailOAuthState(
  signed: string,
): GmailOAuthState | null {
  try {
    if (!signed || signed.length > 2048) return null;

    const parts = signed.split('.');

    if (parts.length !== 2) return null;

    const [payload, suppliedSignature] = parts;

    if (
      !/^[A-Za-z0-9_-]+$/.test(payload) ||
      !/^[A-Za-z0-9_-]{43}$/.test(suppliedSignature)
    ) {
      return null;
    }

    const actual = Buffer.from(
      suppliedSignature,
      'base64url',
    );

    if (actual.toString('base64url') !== suppliedSignature) {
      return null;
    }

    const expected = signature(payload);

    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      return null;
    }

    const value = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as GmailOAuthState;

    return isValid(value) ? value : null;
  } catch {
    return null;
  }
}