import 'server-only';
import { createHash, randomUUID } from 'node:crypto';

export function buildCallIdentity(
  companyId: string,
  userId: string
): string {
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

  if (!uuid.test(companyId) || !uuid.test(userId)) {
    throw new Error('Invalid call ownership identity.');
  }

  const hash = createHash('sha256')
    .update(`${companyId.toLowerCase()}:${userId.toLowerCase()}`)
    .digest('hex');

  return `jaad_${hash.slice(0, 56)}`;
}

export function createCallIntent() {
  return {
    id: randomUUID(),
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  };
}