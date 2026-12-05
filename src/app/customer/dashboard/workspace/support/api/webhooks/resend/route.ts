import { NextRequest } from 'next/server';
import { handleResendInbound } from '@/lib/security/resend-inbound';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  return handleResendInbound(request);
}