import { NextRequest, NextResponse } from 'next/server';
import { verifyCalendarState } from '@/lib/google-calendar-state';
import { getAuthorizedCalendarStorage } from '@/lib/google-calendar-storage';
import { encryptCalendarToken } from '@/lib/google-calendar-token';
import { createGoogleOAuthClient, getSignedInUserAndSupabase } from '@/lib/google-calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  let returnPath = '/admin/login';
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const stateCookie = request.cookies.get('jaad_google_calendar_state')?.value;
    const binding = stateCookie
      ? verifyCalendarState(stateCookie)
      : null;

    if (binding && state === binding.state) {
      returnPath = binding.portal === 'customer'
        ? '/customer/dashboard/workspace/calendar'
        : binding.portal === 'erp'
          ? '/erp/calendar'
          : '/calendar';
    }

    if (!state || !binding || state !== binding.state) {
      const response = NextResponse.redirect(
        new URL(returnPath + '?calendar_error=invalid_state', baseUrl)
      );
      response.cookies.delete('jaad_google_calendar_state');
      return response;
    }

    if (searchParams.get('error')) { const response = NextResponse.redirect(new URL(returnPath + '?calendar_error=access_denied', baseUrl)); response.cookies.delete('jaad_google_calendar_state'); return response; }
    if (!code) { const response = NextResponse.redirect(new URL(returnPath + '?calendar_error=missing_code', baseUrl)); response.cookies.delete('jaad_google_calendar_state'); return response; }

    const { user } = await getSignedInUserAndSupabase(binding.portal);
    if (!user || user.is_anonymous || binding.userId !== user.id) {
      const response = NextResponse.redirect(
        new URL(returnPath + '?calendar_error=identity_mismatch', baseUrl)
      );
      response.cookies.delete('jaad_google_calendar_state');
      return response;
    }
    const storage = await getAuthorizedCalendarStorage();

    if (storage.userId !== user.id || (binding.scopeKey ?? binding.userId) !== storage.scopeKey) {
      throw new Error('Calendar ownership mismatch.');
    }



    const oauth = createGoogleOAuthClient();
    const { tokens } = await oauth.getToken(code);
    const row = {
      user_id: user.id,
      access_token: tokens.access_token ? encryptCalendarToken(tokens.access_token, storage.scopeKey, 'access') : null,
      refresh_token: tokens.refresh_token ? encryptCalendarToken(tokens.refresh_token, storage.scopeKey, 'refresh') : null,
      expiry_date: tokens.expiry_date || null,
      scope: tokens.scope || null,
      updated_at: new Date().toISOString(),
    };
    if (!row.refresh_token || !row.access_token) {
      const response = NextResponse.redirect(
        new URL(returnPath + '?calendar_error=reconnect_required', baseUrl)
      );
      response.cookies.delete('jaad_google_calendar_state');
      return response;
    }
    const { data: completed, error: saveError } = await storage.completeAuthorization(state, binding.portal, row);
    if (saveError || completed !== true) throw new Error('Calendar authorization expired or invalidated.');
    const response = NextResponse.redirect(new URL(returnPath + '?calendar_connected=1', baseUrl));
    response.cookies.delete('jaad_google_calendar_state');
    return response;
  } catch (error) {
    console.error('Google Calendar OAuth callback failed.');
    const response = NextResponse.redirect(new URL(returnPath + '?calendar_error=connection_failed', baseUrl));
    response.cookies.delete('jaad_google_calendar_state');
    return response;
  }
}
