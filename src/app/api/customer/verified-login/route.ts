import { NextRequest } from 'next/server';
import { verifiedLogin } from '@/lib/security/verified-login-handler';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  return verifiedLogin(request, 'customer');
}