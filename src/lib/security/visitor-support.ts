import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { visitorService } from '@/lib/security/visitor-chat';

export async function visitorSupportContext() {
  const session = await createClient();

  const { data: { user }, error } = await session.auth.getUser();
  if (error || !user || user.is_anonymous) return null;

  const { data: allowed, error: permissionError } =
    await session.rpc('jaad_visitor_support_authorized');

  if (permissionError || allowed !== true) return null;

  const { data: authData, error: sessionError } =
    await session.auth.getSession();

  const accessToken = authData.session?.access_token;

  if (sessionError || !accessToken) return null;

  try {
    const claims = JSON.parse(
      Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8')
    );

    if (
      claims.sub !== user.id ||
      typeof claims.session_id !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(claims.session_id)
    ) return null;

    const { data: verified, error: claimsError } =
      await session.auth.getClaims(accessToken);

    if (
      claimsError ||
      verified?.claims?.sub !== user.id ||
      verified?.claims?.session_id !== claims.session_id
    ) return null;

    return {
      db: visitorService(),
      actorId: user.id,
      sessionId: claims.session_id,
    };
  } catch {
    return null;
  }
}

export async function readPublicVisitorChats() {
  const context = await visitorSupportContext();

  if (!context) return { chats: [], messages: [] };

  const { data: chats, error } = await context.db
    .from('live_chats')
    .select('id,customer_name,customer_email,customer_phone,status,created_at')
    .is('company_id', null)
    .is('user_id', null)
    .order('created_at', { ascending: false });

  if (error) throw new Error('Visitor inbox unavailable.');

  const rows = chats || [];
  const messages = [];

  for (let offset = 0; offset < rows.length; offset += 50) {
    const ids = rows.slice(offset, offset + 50).map(c => c.id);

    const result = await context.db
      .from('live_chat_messages')
      .select('id,chat_id,sender,message,created_at')
      .is('company_id', null)
      .in('chat_id', ids)
      .order('created_at', { ascending: true });

    if (result.error) throw new Error('Visitor messages unavailable.');

    messages.push(...(result.data || []));
  }

  return { chats: rows.map(row => ({ ...row, source: 'Website visitor' })), messages };
}