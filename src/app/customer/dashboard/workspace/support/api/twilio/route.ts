import { NextRequest } from 'next/server';
import { handleInboundSms } from '@/lib/security/twilio-sms-tenant';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  return handleInboundSms(request);
}