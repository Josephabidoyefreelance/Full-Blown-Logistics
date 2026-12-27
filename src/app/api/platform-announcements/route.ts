import { NextResponse } from 'next/server';
import { readPlatformAnnouncements } from '@/lib/platform-announcements';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export async function GET(request: Request) {
  const portal = new URL(request.url).searchParams.get('portal');
  if (portal !== 'internal' && portal !== 'customer') return NextResponse.json({ error: 'Invalid announcement portal.' }, { status: 400, headers });
  const result = await readPlatformAnnouncements(portal);
  if (result.status !== 200) return NextResponse.json({ error: 'Announcements unavailable.' }, { status: result.status, headers });
  return NextResponse.json({ notices: result.notices }, { headers });
}
