'use server';

import { createClient } from '@/lib/supabase/server';

export async function exchangeStaffVisitorTyping(
  chatId: string, typing: boolean | null
): Promise<boolean | null> {
  if (typeof chatId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chatId)
      || (typing !== null && typeof typing !== 'boolean')) return null;
  try {
    const db = await createClient();
    // The RPC independently checks the verified internal session and support role.
    const { data, error } = await db.rpc('jaad_staff_visitor_typing_v1', {
      p_chat_id: chatId, p_typing: typing,
    });
    return error || typeof data !== 'boolean' ? null : data;
  } catch {
    return null;
  }
}
