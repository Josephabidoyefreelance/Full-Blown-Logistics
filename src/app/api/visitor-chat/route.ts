import { NextRequest, NextResponse } from 'next/server';
import {
  visitorService,
  createVisitorToken,
  hashVisitorToken,
  validateVisitorToken,
} from '@/lib/security/visitor-chat';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const COOKIE = 'jaad_visitor_session';

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function sameOrigin(req: NextRequest) {
  const configured = process.env.APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL;

  if (!configured) return false;

  try {
    const origin = req.headers.get('origin');
    const canonical = new URL(configured).origin;
    if (origin === canonical) return true;
    // Accept the two official HTTPS hosts only when production is configured for JAAD.
    const official = ['https://jaadlogistics.com', 'https://www.jaadlogistics.com'];
    return official.includes(canonical) && origin !== null && official.includes(origin);
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get(COOKIE)?.value || '';
    const chatId = await validateVisitorToken(token);

    if (!chatId) {
      return reply({ active: false });
    }

    const db = visitorService();

    const { data: chat, error } = await db
      .from('live_chats')
      .select('id,status,customer_name')
      .eq('id', chatId)
      .is('company_id', null)
      .is('user_id', null)
      .maybeSingle();

    if (error) return reply({ error: 'Chat unavailable.' }, 503);

    if (!chat || chat.status === 'Resolved') {
      return reply({ active: false, resolved: true });
    }

    const result = await db.rpc(
      'jaad_read_visitor_messages',
      {
        p_token_hash: hashVisitorToken(token),
        p_limit: 100,
      }
    );

    if (result.error) {
      return reply({ error: 'Messages unavailable.' }, 503);
    }

    return reply({
      active: true,
      chatId,
      status: chat.status,
      messages: result.data || [],
      visitorInitials: (String(chat.customer_name || '').trim().split(/\s+/u)
        .filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]?.toUpperCase() || '').join('') || 'Y'),
    });
  } catch {
    return reply({ error: 'Chat service unavailable.' }, 503);
  }
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) {
    return reply({ error: 'Unauthorized origin.' }, 403);
  }

  if (!req.headers.get('content-type')?.startsWith('application/json')) {
    return reply({ error: 'Invalid content type.' }, 415);
  }

  try {
    const raw = await req.text();

    if (Buffer.byteLength(raw, 'utf8') > 16384) {
      return reply({ error: 'Request too large.' }, 413);
    }

    const body = JSON.parse(raw);

    if (!body || typeof body !== 'object') {
      return reply({ error: 'Invalid request.' }, 400);
    }

    const db = visitorService();
    const token = req.cookies.get(COOKIE)?.value || '';

    if (body.action === 'start') {
      const existing = await validateVisitorToken(token);

      if (existing) {
        const { data: chat, error } = await db
          .from('live_chats')
          .select('status')
          .eq('id', existing)
          .maybeSingle();

        if (error) {
          return reply({ error: 'Chat unavailable.' }, 503);
        }

        if (chat && chat.status !== 'Resolved') {
          return reply({ chatId: existing, resumed: true });
        }
      }

      const name = typeof body.name === 'string'
        ? body.name.trim() : '';

      const email = typeof body.email === 'string'
        ? body.email.trim().toLowerCase() : '';

      const phone = typeof body.phone === 'string'
        ? body.phone.trim() : '';

      if (
        name.length < 2 || name.length > 120 ||
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !/^[+]?[0-9 ()-]{7,25}$/.test(phone) ||
        !/^[0-9]{7,15}$/.test(phone.replace(/\D/g, ''))
      ) {
        return reply({ error: 'Invalid visitor details.' }, 400);
      }

      const newToken = createVisitorToken();

      const { data, error } = await db.rpc(
        'jaad_create_visitor_chat',
        {
          p_token_hash: hashVisitorToken(newToken),
          p_name: name,
          p_email: email,
          p_phone: phone,
        }
      );

      if (error || typeof data !== 'string') {
        return reply({ error: 'Could not start conversation.' }, 503);
      }

      const response = reply({ chatId: data, resumed: false }, 201);

      response.cookies.set(COOKIE, newToken, {
        httpOnly: true,
        secure: new URL(
          process.env.APP_URL ||
          process.env.NEXT_PUBLIC_APP_URL!
        ).protocol === 'https:',
        sameSite: 'strict',
        path: '/api',
      });

      return response;
    }

    if (body.action === 'typing') {
      // The cookie is the authority; chatId only prevents stale-tab mismatches.
      if (!/^[0-9a-f]{64}$/.test(token)) return reply({ error: 'Visitor session unavailable.' }, 401);
      if (typeof body.chatId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.chatId) ||
          (body.typing !== null && typeof body.typing !== 'boolean')) {
        return reply({ error: 'Invalid typing request.' }, 400);
      }
      const { data, error } = await db.rpc('jaad_visitor_typing_v1', {
        p_token_hash: hashVisitorToken(token),
        p_chat_id: body.chatId,
        p_typing: body.typing,
      });
      if (error || typeof data !== 'boolean') return reply({ error: 'Typing unavailable.' }, 403);
      return reply({ typing: data });
    }

    if (body.action === 'send') {
      const chatId = await validateVisitorToken(token);

      if (!chatId) {
        return reply({ error: 'Visitor session unavailable.' }, 401);
      }

      const message = typeof body.message === 'string'
        ? body.message.trim() : '';

      if (!message || message.length > 4000) {
        return reply({ error: 'Invalid message.' }, 400);
      }

      const { data, error } = await db.rpc(
        'jaad_send_visitor_message',
        {
          p_token_hash: hashVisitorToken(token),
          p_message: message,
        }
      );

      if (error) {
        return reply({ error: 'Message could not be sent.' }, 409);
      }

      try {
        const { data: botResult, error: botError } = await db.rpc(
          'jaad_visitor_kb_reply',
          {
            p_token_hash: hashVisitorToken(token),
            p_message_id: data,
          }
        );

        if (botError) {
          console.error('[VISITOR-KB-REPLY]', {
            code: botError.code,
            message: botError.message
          });
        } else {
          console.info('[VISITOR-KB-RESULT]', botResult);
        }
      } catch {
        console.error('[VISITOR-KB-REPLY] Automatic response unavailable.');
      }

      return reply({ messageId: data });
    }

    return reply({ error: 'Invalid action.' }, 400);
  } catch {
    return reply({ error: 'Request could not be completed.' }, 400);
  }
}