import { requireCustomerModule } from '@/lib/customer-tenant';
import { google } from 'googleapis';
import { getAuthorizedCalendarStorage } from '@/lib/google-calendar-storage';
import { encryptCalendarToken, decryptCalendarToken } from '@/lib/google-calendar-token';
import { createClient } from '@/lib/supabase/server';

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';


export function createGoogleOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI || `${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/api/calendar/google/callback`;
  if (!clientId || !clientSecret) throw new Error('Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in .env.local.');
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export async function getSignedInUserAndSupabase(portal?: 'internal' | 'erp' | 'customer') {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user || user.is_anonymous) return { supabase, user: null };

  const { data: allowed, error: accessError } =
    await supabase.rpc('jaad_personal_resource_session_allowed');

  if (accessError || allowed !== true) {
    return { supabase, user: null };
  }
  const { data: customerVerified, error: customerError } = await supabase.rpc('jaad_customer_session_is_verified');
  if (customerError) return { supabase, user: null };
  if (customerVerified === true) {
    if (portal && portal !== 'customer') return { supabase, user: null };
    const access = await requireCustomerModule('calendar');
    if (!access.ok || access.context.userId !== user.id) return { supabase, user: null };
  } else {
    if (portal === 'customer') return { supabase, user: null };
    const { data: verified, error: verifyError } = await supabase.rpc('jaad_admin_session_is_verified');
    const { data: permitted, error: permissionError } = await supabase.rpc('auth_has_module', { module_key: 'calendar' });
    if (verifyError || verified !== true || permissionError || permitted !== true) return { supabase, user: null };
  }
  return { supabase, user };
}

export async function getCalendarClientForCurrentUser(expectedScope?:string|null) {
  const { supabase, user } = await getSignedInUserAndSupabase();
  if (!user) return { response: Response.json({ error: 'Please sign in to use Google Calendar.' }, { status: 401 }) } as const;

  const storage = await getAuthorizedCalendarStorage();

  if (storage.userId !== user.id || (storage.scopeKey !== user.id && expectedScope !== storage.scopeKey)) {
    throw new Error('Calendar ownership mismatch.');
  }

  const { data: tokenRow, error } = await storage.read();
  if (error) {
    console.error('Google Calendar token lookup failed.');
    return { response: Response.json({ error: 'Calendar storage is temporarily unavailable.' }, { status: 500 }) } as const;
  }
  if (!tokenRow?.refresh_token) {
    return { response: Response.json({ connected: false, error: 'Connect Google Calendar first.' }, { status: 401 }) } as const;
  }

  const oauth = createGoogleOAuthClient();
  oauth.setCredentials({ access_token: tokenRow.access_token ? decryptCalendarToken(tokenRow.access_token, storage.scopeKey, 'access') : undefined, refresh_token: tokenRow.refresh_token ? decryptCalendarToken(tokenRow.refresh_token, storage.scopeKey, 'refresh') : undefined, expiry_date: tokenRow.expiry_date || undefined, scope: tokenRow.scope || undefined });
  const expectedRefreshToken = tokenRow.refresh_token;
  let activeRefreshToken = expectedRefreshToken;

  async function assertActiveConnection() {
    const currentStorage = await getAuthorizedCalendarStorage();

    if (currentStorage.scopeKey !== storage.scopeKey) {
      throw new Error('Calendar authorization changed.');
    }

    const { data: current, error: currentError } =
      await currentStorage.readRefreshToken();

    if (
      currentError ||
      !current?.refresh_token ||
      current.refresh_token !== activeRefreshToken
    ) {
      throw new Error('Calendar connection changed or disconnected.');
    }
  }
  const expiry = oauth.credentials.expiry_date;
  if (!oauth.credentials.access_token || !expiry || expiry <= Date.now() + 300000) {
    let issuedRefreshToken: string | undefined;
    oauth.once('tokens', (tokens) => {
      issuedRefreshToken = tokens.refresh_token || undefined;
    });
    await assertActiveConnection();
    const { credentials } = await oauth.refreshAccessToken();
    if (!credentials.access_token || !credentials.expiry_date || credentials.expiry_date <= Date.now()) {
      throw new Error('Calendar credential refresh failed.');
    }
    const update: Record<string, unknown> = {
      access_token: encryptCalendarToken(credentials.access_token, storage.scopeKey, 'access'),
      expiry_date: credentials.expiry_date,
    };
    if (issuedRefreshToken) {
      update.refresh_token = encryptCalendarToken(issuedRefreshToken, storage.scopeKey, 'refresh');
    }
    if (credentials.scope) update.scope = credentials.scope;
    const { data: savedRow, error: saveError } = await storage.update(update, expectedRefreshToken);
    if (saveError || savedRow?.user_id !== user.id) throw new Error('Calendar credential persistence failed.');

    if (typeof update.refresh_token === 'string') {
      activeRefreshToken = update.refresh_token;
    }
  }
  oauth.setCredentials({ access_token: oauth.credentials.access_token, token_type: 'Bearer' });

  await assertActiveConnection();

  return {
    calendar: google.calendar({ version: 'v3', auth: oauth }),
    supabase,
    user,
    assertActiveConnection
  } as const;
}
