import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { visitorSupportContext } from '@/lib/security/visitor-support';
import type { ChatBadge } from '@/components/jaad-chat-presentation';

type RegisteredChat = {
  id: string;
  customer_name: string;
  customer_email?: string | null;
  customer_phone?: string | null;
  status: string;
  created_at?: string | null;
  messages?: RegisteredMessage[];
};
type RegisteredMessage = { id: string; chat_id: string; sender: string; message: string; created_at: string };
type Subscription = { company_id: string; plan_code: string; status: string; current_period_end: string | null; admin_suspended: boolean };
type Company = { id: string; name: string | null; company_kind: string };
type Parent = { id: string; company_id: string; user_id: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const knownId = (id: unknown): id is string => typeof id === 'string' && uuid.test(id);
const batch = 100;

export function activeSubscriptionBadge(subscription: Subscription | undefined, now = Date.now()): ChatBadge {
  if (!subscription || subscription.admin_suspended !== false ||
      !subscription.current_period_end || !(Date.parse(subscription.current_period_end) > now)) return 'registered';
  const status = String(subscription.status).toLowerCase();
  if (status === 'trialing') return 'trial';
  if (status !== 'active') return 'registered';
  switch (subscription.plan_code) {
    case 'premium': return 'gold';
    case 'business': return 'purple';
    case 'standard': return 'pink';
    case 'basic': return 'blue';
    default: return 'registered';
  }
}

// Read only the exact company IDs of conversations returned by the existing
// authenticated registered-support inbox. Never resolve an identity by email,
// display name, browser-supplied tenant ID, or a previously cached badge.
export async function readRegisteredSupportInbox() {
  const session = await createClient();
  const result = await session.rpc('jaad_registered_support_admin_read');
  if (result.error) {
    console.error('[REGISTERED-SUPPORT-INBOX]', result.error.code);
    return { chats: [], messages: [] };
  }
  const rows = (Array.isArray(result.data) ? result.data : [])
    .filter((row): row is RegisteredChat => Boolean(row && knownId(row.id)));
  const ids = [...new Set(rows.map(row => row.id))];
  if (!ids.length) return { chats: [], messages: [] };
  const parents = new Map<string, Parent>();
  const companies = new Map<string, Company>();
  const subscriptions = new Map<string, Subscription>();
  const ambiguousSubscriptions = new Set<string>();

  // The existing verified support context is the only privileged path. If
  // unavailable, perform the same restricted reads using the session's RLS.
  // Never use a service role merely because a request contains a chat ID.
  try {
    const support = await visitorSupportContext();
    const db = support?.db ?? session;
    for (let i = 0; i < ids.length; i += batch) {
      const { data, error } = await db.from('live_chats').select('id,company_id,user_id')
        .in('id', ids.slice(i, i + batch)).not('company_id', 'is', null).not('user_id', 'is', null);
      if (error) { console.error('[REGISTERED-SUPPORT-COMPANY]', error.code); continue; }
      const allowed = new Set(ids.slice(i, i + batch));
      for (const row of (data ?? []) as Parent[]) {
        if (allowed.has(row.id) && knownId(row.company_id) && knownId(row.user_id)) parents.set(row.id, row);
      }
    }
    const companyIds = [...new Set([...parents.values()].map(row => row.company_id))];
    for (let i = 0; i < companyIds.length; i += batch) {
      const chunk = companyIds.slice(i, i + batch);
      const allowed = new Set(chunk);
      const [companyResult, subscriptionResult] = await Promise.all([
        db.from('companies').select('id,name,company_kind').in('id', chunk).eq('company_kind', 'customer'),
        db.from('company_subscriptions').select('company_id,plan_code,status,current_period_end,admin_suspended').in('company_id', chunk),
      ]);
      if (companyResult.error) console.error('[REGISTERED-SUPPORT-COMPANY-NAME]', companyResult.error.code);
      else for (const row of (companyResult.data ?? []) as Company[]) {
        if (allowed.has(row.id) && row.company_kind === 'customer') companies.set(row.id, row);
      }
      if (subscriptionResult.error) console.error('[REGISTERED-SUPPORT-SUBSCRIPTION]', subscriptionResult.error.code);
      else for (const row of (subscriptionResult.data ?? []) as Subscription[]) {
        if (!allowed.has(row.company_id)) continue;
        if (subscriptions.has(row.company_id)) ambiguousSubscriptions.add(row.company_id);
        subscriptions.set(row.company_id, row);
      }
    }
  } catch {
    // Preserve the authorized inbox if identity metadata is temporarily unavailable.
    // A neutral registration badge is preferable to an incorrect paid-plan check.
    console.error('[REGISTERED-SUPPORT-IDENTITY] Metadata lookup unavailable.');
  }
  const now = Date.now();
  return {
    chats: rows.map(({ messages: _messages, ...row }) => {
      const parent = parents.get(row.id);
      const company = parent && companies.get(parent.company_id);
      const currentSubscription = company && !ambiguousSubscriptions.has(company.id)
        ? subscriptions.get(company.id)
        : undefined;
      return {
        ...row,
        source: 'Registered Customer',
        company_name: company?.name?.trim() || 'Registered company',
        badge_color: activeSubscriptionBadge(currentSubscription, now),
      };
    }),
    messages: rows.flatMap(row => Array.isArray(row.messages) ? row.messages : []),
  };
}

// The original three inbox sources may overlap. Always keep the authoritative
// registered conversation first and suppress duplicate IDs without dropping messages.
export function mergeInboxRows<T extends { id: string }>(...sources: T[][]): T[] {
  const rows = new Map<string, T>();
  for (const source of sources) for (const row of source) {
    if (row?.id && !rows.has(row.id)) rows.set(row.id, row);
  }
  return [...rows.values()];
}
