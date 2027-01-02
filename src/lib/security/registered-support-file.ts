import 'server-only';
import { sanitizeSupportRaster } from './support-raster-sanitizer';
import { randomUUID } from 'node:crypto';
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

export async function saveRegisteredSupportFile(
  target: Target,
  formData: FormData
) {
  const denied = { error: 'Support access denied.' };
  const failed = { error: 'File delivery could not be confirmed.' };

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
      return { error: 'Invalid file or file exceeds 750 KB.' };
    }

    const mime = file.type.split(';')[0].toLowerCase();

    const extension = mime === 'application/pdf' ? 'pdf' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : null;
    if (!extension) return { error: 'Select a PDF, JPG or PNG file.' };
    let bytes = Buffer.from(await file.arrayBuffer());
    const valid = extension === 'pdf' ? bytes.subarray(0,5).toString() === '%PDF-' : extension === 'jpg' ? bytes.subarray(0,3).equals(Buffer.from([255,216,255])) : bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if (!valid) return { error: 'Invalid file contents.' };
    if (mime.startsWith('image/')) {
      try { bytes = Buffer.from(await sanitizeSupportRaster(bytes, mime, 750 * 1024)); }
      catch { return { error: 'Invalid, unsupported or oversized image.' }; }
    }
    const name = file.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 200).trim() || `attachment.${extension}`;

    const service = visitorService();

    const path =
      `registered-support/${randomUUID()}.${extension}`;

    const marker =
      'JAAD_FILE:' + path;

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
      'jaad_registered_file_register',
      {
        p_message_id: messageId,
        p_object_path: path,
        p_file_name: name
      }
    );

    if (registered.error || registered.data !== true) {
      return failed;
    }


    return { error: null };

  } catch {
    return failed;
  }
}
