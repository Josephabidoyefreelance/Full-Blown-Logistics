import { disconnectGmail } from '@/lib/security/gmail-disconnect';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  return disconnectGmail(request, 'customer');
}