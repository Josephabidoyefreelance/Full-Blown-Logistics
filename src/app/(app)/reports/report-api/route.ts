import { GET as getReport } from '@/app/(app)/reports/[category]/route';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  return getReport(request,{params:Promise.resolve({category:new URL(request.url).searchParams.get('category')??''})});
}
