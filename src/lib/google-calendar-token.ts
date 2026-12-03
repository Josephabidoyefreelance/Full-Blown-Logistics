import 'server-only';

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';

function encryptionKey(): Buffer {
  const value = process.env.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY;

  if (!value) {
    throw new Error('Calendar encryption key is not configured.');
  }

  const key = Buffer.from(value, 'base64');

  if (key.length !== 32) {
    throw new Error('Invalid Calendar encryption key length.');
  }

  return key;
}

function associatedData(userId: string, purpose: string): Buffer {
  if (!userId || !['access', 'refresh'].includes(purpose)) {
    throw new Error('Invalid Calendar token encryption context.');
  }

  return Buffer.from(
    `jaad-google-calendar:${VERSION}:${userId}:${purpose}`,
    'utf8'
  );
}

export function encryptCalendarToken(
  token: string,
  userId: string,
  purpose: 'access' | 'refresh'
): string {
  if (!token) {
    throw new Error('Cannot encrypt an empty Calendar token.');
  }

  const iv = randomBytes(12);

  const cipher = createCipheriv(
    ALGORITHM,
    encryptionKey(),
    iv
  );

  cipher.setAAD(associatedData(userId, purpose));

  const encrypted = Buffer.concat([
    cipher.update(token, 'utf8'),
    cipher.final(),
  ]);

  const tag = cipher.getAuthTag();

  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptCalendarToken(
  storedToken: string,
  userId: string,
  purpose: 'access' | 'refresh'
): string {
  const parts = storedToken.split('.');

  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Invalid encrypted Calendar token format.');
  }

  const [, ivPart, tagPart, encryptedPart] = parts;

  const iv = Buffer.from(ivPart, 'base64url');
  const tag = Buffer.from(tagPart, 'base64url');
  const encrypted = Buffer.from(encryptedPart, 'base64url');

  if (iv.length !== 12 || tag.length !== 16 || !encrypted.length) {
    throw new Error('Invalid Calendar token encryption payload.');
  }

  const decipher = createDecipheriv(
    ALGORITHM,
    encryptionKey(),
    iv,
    { authTagLength: 16 }
  );

  decipher.setAAD(associatedData(userId, purpose));
  decipher.setAuthTag(tag);

  return Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString('utf8');
}