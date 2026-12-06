import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { visitorService } from '@/lib/security/visitor-chat';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const headers = {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer'
  };

  const denied = () =>
    NextResponse.json(
      { error: 'Recording unavailable.' },
      { status: 404, headers }
    );

  try {
    const messageId =
      request.nextUrl.searchParams.get('messageId');

    if (!messageId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(messageId)) {
      return denied();
    }

    const supabase = await createClient();

    const { data: { user }, error: authError } =
      await supabase.auth.getUser();

    if (authError || !user || user.is_anonymous) {
      return denied();
    }

    const { data: path, error } = await supabase.rpc(
      'jaad_registered_voice_access',
      { p_message_id: messageId }
    );

    if (
      error ||
      typeof path !== 'string' ||
      !/^registered-support\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webm|ogg|m4a)$/.test(path)
    ) {
      return denied();
    }

    const service = visitorService();

    const { data, error: storageError } =
      await service.storage
        .from('chat-attachments')
        .createSignedUrl(path, 60);

    if (storageError || !data?.signedUrl) {
      return denied();
    }

    return NextResponse.redirect(
      data.signedUrl,
      { status: 307, headers }
    );

  } catch {
    return denied();
  }
}