import { randomBytes } from 'node:crypto';
import { getAuthorizedCalendarStorage } from '@/lib/google-calendar-storage';
import { signCalendarState } from '@/lib/google-calendar-state';
import { NextResponse } from 'next/server';
import { createGoogleOAuthClient, CALENDAR_SCOPE, getSignedInUserAndSupabase } from '@/lib/google-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const portal = new URL(request.url).searchParams.get('portal');

  if (portal !== 'internal' && portal !== 'erp' && portal !== 'customer') {
    return NextResponse.json({ error: 'Invalid Calendar portal.' }, { status: 400 });
  }
  try {
    const { user } = await getSignedInUserAndSupabase(portal);
    if (!user || user.is_anonymous) return NextResponse.redirect(new URL(portal === 'customer' ? '/customer/login' : '/admin/login', process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'));
    const state = randomBytes(32).toString('hex');
    const oauth = createGoogleOAuthClient();
    const url = oauth.generateAuthUrl({ access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: false, scope: [CALENDAR_SCOPE], state });
    const storage = await getAuthorizedCalendarStorage();
    if (storage.userId !== user.id || (portal === "customer" && new URL(request.url).searchParams.get("scope") !== storage.scopeKey)) throw new Error('Calendar ownership mismatch.');
    await storage.beginAuthorization(state, portal);
    const response = NextResponse.redirect(url);
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set('jaad_google_calendar_state', signCalendarState({ state, userId: user.id, scopeKey: storage.scopeKey, portal, issuedAt: Date.now() }), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 600 });
    return response;
  } catch (error) {
    console.error('Google Calendar connect failed.');
    return NextResponse.json({ error: 'Could not start Google Calendar connection.' }, { status: 500 });
  }
}
