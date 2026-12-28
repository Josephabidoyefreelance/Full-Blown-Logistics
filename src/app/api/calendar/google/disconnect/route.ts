import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedCalendarStorage } from '@/lib/google-calendar-storage';
import { getSignedInUserAndSupabase } from '@/lib/google-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' };

  try {
    const origin = request.headers.get('origin');
    const expectedOrigin = new URL(request.url).origin;

    if (!origin || origin !== expectedOrigin) {
      return NextResponse.json(
        { error: 'Invalid request origin.' },
        { status: 403, headers }
      );
    }

    const { user } = await getSignedInUserAndSupabase();

    if (!user || user.is_anonymous) {
      return NextResponse.json(
        { error: 'Calendar authentication required.' },
        { status: 401, headers }
      );
    }

    const storage = await getAuthorizedCalendarStorage();

    if (storage.userId !== user.id || (storage.scopeKey !== user.id && request.headers.get("x-jaad-calendar-scope") !== storage.scopeKey)) {
      return NextResponse.json(
        { error: 'Calendar ownership mismatch.' },
        { status: 403, headers }
      );
    }

    const { data: disconnected, error } = await storage.disconnect();

    if (error || disconnected !== true) {
      throw new Error('Calendar disconnect failed.');
    }

    const response = NextResponse.json(
      { success: true, connected: false },
      { headers }
    );

    response.cookies.delete('jaad_google_calendar_state');

    return response;

  } catch {
    console.error('Google Calendar disconnect failed.');

    return NextResponse.json(
      { error: 'Could not disconnect Google Calendar.' },
      { status: 500, headers }
    );
  }
}
