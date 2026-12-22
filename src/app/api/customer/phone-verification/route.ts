import {
  GET as getPhoneVerification,
  POST as postPhoneVerification,
} from '@/app/customer/dashboard/workspace/support/api/phone-verification/route';

export const runtime = 'nodejs';

export async function GET() {
  return getPhoneVerification();
}

export async function POST(request: Request) {
  return postPhoneVerification(request);
}