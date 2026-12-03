import 'server-only';

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';

const VERSION = 'v2';
const ALGORITHM = 'aes-256-gcm';

type GmailTokenOwner = {
  companyId: string;
  userId: string;
  gmailAddress: string;
};

function getKey(): Buffer {
  const value = process.env.GMAIL_TOKEN_ENCRYPTION_KEY;

  if (!value || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error('Invalid Gmail encryption configuration.');
  }

  return Buffer.from(value, 'hex');
}

function associatedData(owner: GmailTokenOwner): Buffer {
  const companyId = owner.companyId.trim().toLowerCase();
  const userId = owner.userId.trim().toLowerCase();
  const gmailAddress = owner.gmailAddress.trim().toLowerCase();

  if (!companyId || !userId || !gmailAddress) {
    throw new Error('Invalid Gmail credential ownership.');
  }

  return Buffer.from(
    JSON.stringify([
      'jaad-gmail-refresh-token',
      VERSION,
      companyId,
      userId,
      gmailAddress,
    ]),
    'utf8',
  );
}

export function encryptGmailTokenV2(
  token: string,
  owner: GmailTokenOwner,
): string {
  if (!token) {
    throw new Error('Missing Gmail credential.');
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv);

  cipher.setAAD(associatedData(owner));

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

export function decryptGmailTokenV2(
  value: string,
  owner: GmailTokenOwner,
): string {
  const parts = value.split('.');

  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Unsupported Gmail credential format.');
  }

  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const encrypted = Buffer.from(parts[3], 'base64url');

  if (
    iv.length !== 12 ||
    tag.length !== 16 ||
    encrypted.length === 0
  ) {
    throw new Error('Invalid Gmail credential format.');
  }

  const decipher = createDecipheriv(ALGORITHM, getKey(), iv);

  decipher.setAAD(associatedData(owner));
  decipher.setAuthTag(tag);

  return Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString('utf8');
}