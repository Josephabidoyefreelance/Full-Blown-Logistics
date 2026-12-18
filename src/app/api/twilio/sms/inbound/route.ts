import { handleInboundSms } from '@/lib/security/twilio-sms-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handleInboundSms;