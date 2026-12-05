import { NextRequest } from 'next/server';
import { handleSmsStatus } from '@/lib/security/twilio-sms-tenant';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  return handleSmsStatus(request);
}