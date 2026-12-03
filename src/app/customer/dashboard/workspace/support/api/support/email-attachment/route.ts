import { handleEmailAttachment } from '@/lib/security/email-attachment';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return handleEmailAttachment(request, 'customer');
}