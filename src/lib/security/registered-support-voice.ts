import 'server-only';
import { randomUUID } from 'node:crypto';
import { transcribeRegisteredVoice } from '@/lib/security/registered-voice-transcription';
import { createClient } from '@/lib/supabase/server';
import { visitorService } from '@/lib/security/visitor-chat';

type Target =
  | {
      kind: 'customer';
      customerId: string;
      companyId: string;
      userId: string;
    }
  | {
      kind: 'admin';
      chatId: string;
    };

export async function saveRegisteredSupportVoice(
  target: Target,
  formData: FormData
) {
  const denied = { error: 'Support access denied.' };
  const failed = { error: 'Voice delivery could not be confirmed.' };

  try {
    const db = await createClient();

    const { data: { user }, error: authError } =
      await db.auth.getUser();

    if (authError || !user || user.is_anonymous) {
      return denied;
    }

    if (target.kind === 'customer') {
      if (target.userId !== user.id) return denied;

      const permission = await db.rpc(
        'jaad_registered_support_authorized',
        {
          p_customer_id: target.customerId,
          p_company_id: target.companyId
        }
      );

      if (permission.error || permission.data !== true) {
        return denied;
      }
    } else {
      const permission = await db.rpc(
        'jaad_visitor_support_authorized'
      );

      if (permission.error || permission.data !== true) {
        return denied;
      }

      const registered = await db.rpc(
        'jaad_is_registered_support_chat',
        { p_chat_id: target.chatId }
      );

      if (registered.error || registered.data !== true) {
        return denied;
      }
    }

    const file = formData.get('file');

    if (
      !(file instanceof File) ||
      file.size < 12 ||
      file.size > 750 * 1024
    ) {
      return { error: 'Invalid recording or file exceeds 750 KB.' };
    }

    const mime = file.type.split(';')[0].toLowerCase();

    const extension =
      mime === 'audio/webm' ? 'webm' :
      mime === 'audio/ogg' ? 'ogg' :
      mime === 'audio/mp4' ? 'm4a' : null;

    if (!extension) {
      return { error: 'Unsupported audio format.' };
    }

    const bytes = Buffer.from(await file.arrayBuffer());

    const valid =
      extension === 'webm'
        ? bytes.subarray(0, 4).equals(
            Buffer.from([26, 69, 223, 163])
          )
        : extension === 'ogg'
          ? bytes.subarray(0, 4).toString() === 'OggS'
          : bytes.subarray(4, 8).toString() === 'ftyp';

    if (!valid) {
      return { error: 'Invalid audio recording.' };
    }

    const service = visitorService();

    const path =
      `registered-support/${randomUUID()}.${extension}`;

    const marker =
      '/api/chat-attachments/visitor?path=' +
      encodeURIComponent(path);

    const upload = await service.storage
      .from('chat-attachments')
      .upload(path, bytes, {
        contentType: mime,
        upsert: false
      });

    if (upload.error) return failed;

    let messageId: string;

    if (target.kind === 'customer') {
      const sent = await db.rpc(
        'jaad_registered_support_start',
        {
          p_customer_id: target.customerId,
          p_company_id: target.companyId,
          p_message: marker
        }
      );

      if (sent.error || !sent.data) return failed;

      const parent = await service
        .from('live_chats')
        .select('id')
        .eq('id', String(sent.data))
        .eq('company_id', target.companyId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (parent.error || !parent.data) return failed;

      const message = await service
        .from('live_chat_messages')
        .select('id')
        .eq('chat_id', parent.data.id)
        .eq('sender', 'customer')
        .eq('message', marker)
        .maybeSingle();

      if (message.error || !message.data?.id) {
        return failed;
      }

      messageId = String(message.data.id);

    } else {
      const sent = await db.rpc(
        'jaad_registered_support_admin_reply',
        {
          p_chat_id: target.chatId,
          p_message: marker
        }
      );

      if (sent.error || !sent.data) return failed;

      messageId = String(sent.data);
    }

    const registered = await service.rpc(
      'jaad_registered_voice_register',
      {
        p_message_id: messageId,
        p_object_path: path
      }
    );

    if (registered.error || registered.data !== true) {
      return failed;
    }

    await transcribeRegisteredVoice(
      messageId,
      bytes,
      extension,
      mime
    );

    return { error: null };

  } catch {
    return failed;
  }
}