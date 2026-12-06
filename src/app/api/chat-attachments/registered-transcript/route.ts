import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer'
  };

  const denied = () =>
    NextResponse.json(
      { error: 'Transcript unavailable.' },
      { status: 404, headers }
    );

  try {
    const messageId =
      request.nextUrl.searchParams.get('messageId');

    if (
      !messageId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId)
    ) {
      return denied();
    }

    const db = await createClient();

    const { data: { user }, error: authError } =
      await db.auth.getUser();

    if (authError || !user || user.is_anonymous) {
      return denied();
    }

    const access = await db.rpc(
      'jaad_registered_voice_access',
      { p_message_id: messageId }
    );

    if (access.error || typeof access.data !== 'string') {
      return denied();
    }

    const result = await db.rpc(
      'jaad_registered_voice_transcript',
      { p_message_id: messageId }
    );

    if (result.error) return denied();

    return NextResponse.json(
      {
        transcript:
          typeof result.data === 'string'
            ? result.data
            : null
      },
      { headers }
    );
  } catch {
    return denied();
  }
}