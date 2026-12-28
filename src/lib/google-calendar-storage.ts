import 'server-only';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { createHash } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';

const TABLE = 'google_calendar_tokens';

export async function getAuthorizedCalendarStorage() {
  const session = await createSessionClient();

  const { data: { user }, error } = await session.auth.getUser();

  if (error || !user || user.is_anonymous) {
    throw new Error('Calendar authentication required.');
  }

  const { data: allowed, error: accessError } =
    await session.rpc('jaad_personal_resource_session_allowed');

  if (accessError || allowed !== true) {
    throw new Error('Calendar authorization denied.');
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error('Calendar storage is not configured.');
  }

  const db = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const userId = user.id;
  const { data: customerVerified, error: customerError } = await session.rpc('jaad_customer_session_is_verified');
  if (customerError) throw new Error('Calendar authorization denied.');
  if (customerVerified === true) {
    const access = await requireCustomerModule('calendar');
    if (!access.ok || access.context.userId !== userId) throw new Error('Calendar authorization denied.');
    const companyId = access.context.companyId;
    const scopeKey = 'customer:' + companyId + ':' + userId;
    const table = 'jaad_workspace_calendar_tokens';
    const hash = (state: string) => createHash('sha256').update(state).digest('hex');
    return {
      userId, scopeKey,
      read: () => db.from(table).select('access_token, refresh_token, expiry_date, scope').eq('company_id',companyId).eq('user_id',userId).maybeSingle(),
      readRefreshToken: () => db.from(table).select('refresh_token').eq('company_id',companyId).eq('user_id',userId).maybeSingle(),
      async beginAuthorization(state: string, portal: 'internal' | 'erp' | 'customer') {
        if (portal !== 'customer') throw new Error('Calendar portal mismatch.');
        const {error} = await db.from(table).upsert({company_id:companyId,user_id:userId,pending_state_hash:hash(state),pending_expires_at:new Date(Date.now()+600000).toISOString()},{onConflict:'company_id,user_id'});
        if (error) throw new Error('Calendar authorization initiation failed.');
      },
      async disconnect() {
        const {error} = await db.from(table).delete().eq('company_id',companyId).eq('user_id',userId);
        return {data:!error,error};
      },
      async completeAuthorization(state: string, portal: 'internal' | 'erp' | 'customer', row: {user_id:string; access_token:string|null;refresh_token:string|null;expiry_date:number|null;scope:string|null}) {
        if (portal !== 'customer' || row.user_id !== userId || !row.access_token || !row.refresh_token) throw new Error('Calendar ownership mismatch.');
        const {data,error} = await db.from(table).update({access_token:row.access_token,refresh_token:row.refresh_token,expiry_date:row.expiry_date,scope:row.scope,pending_state_hash:null,pending_expires_at:null,updated_at:new Date().toISOString()}).eq('company_id',companyId).eq('user_id',userId).eq('pending_state_hash',hash(state)).gt('pending_expires_at',new Date().toISOString()).select('user_id').maybeSingle();
        return {data:!!data,error};
      },
      update(values: Record<string, unknown>, expectedRefreshToken: string) {
        const safe = Object.fromEntries(Object.entries(values).filter(([k])=>['access_token','refresh_token','expiry_date','scope'].includes(k)));
        return db.from(table).update({...safe,updated_at:new Date().toISOString()}).eq('company_id',companyId).eq('user_id',userId).eq('refresh_token',expectedRefreshToken).select('user_id').maybeSingle();
      }
    };
  }


  return {
    userId, scopeKey:userId,

    read() {
      return db.from(TABLE)
        .select('access_token, refresh_token, expiry_date, scope')
        .eq('user_id', userId)
        .maybeSingle();
    },

    async beginAuthorization(state: string, portal: 'internal' | 'erp' | 'customer') {
      const { data, error } = await db.rpc('jaad_google_oauth_begin', {
        p_integration: 'calendar', p_user_id: userId, p_company_id: null,
        p_portal: portal, p_state_hash: createHash('sha256').update(state).digest('hex'),
      });
      if (error || typeof data !== 'string' || !data) throw new Error('Calendar authorization initiation failed.');
    },
    disconnect() {
      return db.rpc('jaad_google_oauth_disconnect', {
        p_integration: 'calendar', p_user_id: userId, p_company_id: null,
      });
    },

    readRefreshToken() {
      return db.from(TABLE)
        .select('refresh_token')
        .eq('user_id', userId)
        .maybeSingle();
    },

    completeAuthorization(state: string, portal: 'internal' | 'erp' | 'customer', row: {
      user_id: string; access_token: string | null; refresh_token: string | null;
      expiry_date: number | null; scope: string | null;
    }) {
      if (row.user_id !== userId || !row.access_token || !row.refresh_token || !/^[a-f0-9]{64}$/.test(state)) throw new Error('Invalid Calendar authorization context.');
      return db.rpc('jaad_google_oauth_complete', {
        p_integration: 'calendar', p_user_id: userId, p_company_id: null,
        p_portal: portal, p_state_hash: createHash('sha256').update(state).digest('hex'),
        p_refresh_token: row.refresh_token, p_access_token: row.access_token,
        p_expiry_date: row.expiry_date, p_scope: row.scope,
      });
    },

    update(values: Record<string, unknown>, expectedRefreshToken: string) {
      const permitted = [
        'access_token',
        'refresh_token',
        'expiry_date',
        'scope',
      ];

      const safe: Record<string, unknown> = {};

      for (const field of permitted) {
        if (Object.prototype.hasOwnProperty.call(values, field)) {
          safe[field] = values[field];
        }
      }

      return db.from(TABLE)
        .update({
          ...safe,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', userId)
        .eq('refresh_token', expectedRefreshToken).select('user_id').maybeSingle();
    },
  };
}
