import 'server-only';
import { sanitizeSupportRaster } from './support-raster-sanitizer';
import { transcribeVisitorVoice } from './visitor-voice-transcription';
import { visitorService } from '@/lib/security/visitor-chat';

export const attachmentTypes: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
};

export async function saveVisitorAttachment(
  chatId: string,
  file: File,
  send: (message: string) => Promise<boolean>
) {
  const db = visitorService();
  const mime = file.type.split(';')[0].trim().toLowerCase();
  const audio = mime.startsWith('audio/');

  if (
    !attachmentTypes[mime] ||
    file.size < 1 ||
    file.size > (audio ? 750 * 1024 : 5 * 1024 * 1024)
  ) {
    return { error: 'Choose a supported image, PDF or voice note. Voice notes must be under 750 KB.' };
  }

  let bytes = Buffer.from(await file.arrayBuffer());

  const valid =
    (mime === 'audio/webm' &&
      bytes.subarray(0,4).equals(Buffer.from([26,69,223,163]))) ||
    (mime === 'audio/ogg' &&
      bytes.toString('ascii',0,4) === 'OggS') ||
    (mime === 'audio/mp4' &&
      bytes.toString('ascii',4,8) === 'ftyp') ||
    (mime === 'image/png' &&
      bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ||
    (mime === 'image/jpeg' &&
      bytes.subarray(0,3).equals(Buffer.from([255,216,255]))) ||
    (mime === 'image/webp' &&
      bytes.toString('ascii',0,4) === 'RIFF' &&
      bytes.toString('ascii',8,12) === 'WEBP') ||
    (mime === 'application/pdf' &&
      bytes.toString('ascii',0,5) === '%PDF-');

  if (!valid) return { error: 'Invalid file content.' };
    if (mime.startsWith('image/')) {
      try { bytes = Buffer.from(await sanitizeSupportRaster(bytes, mime, 5 * 1024 * 1024)); }
      catch { return { error: 'Invalid, unsupported or oversized image.' }; }
    }

  const { data: chat, error: chatError } = await db
    .from('live_chats')
    .select('id')
    .eq('id',chatId)
    .in('status',['Open','Pending'])
    .is('company_id',null)
    .is('user_id',null)
    .maybeSingle();

  if (chatError || !chat) {
    return { error: 'Conversation unavailable or closed.' };
  }

  const prefix = `public-visitor/${chatId}`;
  const bucket = db.storage.from('chat-attachments');

  const { data: existing, error: listError } =
    await bucket.list(prefix,{ limit: 21 });

  if (listError || !existing || existing.length >= 20) {
    return { error: 'Attachment limit reached or storage unavailable.' };
  }

  const path = `${prefix}/${crypto.randomUUID()}.${attachmentTypes[mime]}`;

  const { error: uploadError } = await bucket.upload(path,bytes,{
    contentType: mime,
    upsert: false,
  });

  if (uploadError) return { error: 'Attachment upload failed.' };

  const url = `/api/chat-attachments/visitor?path=${encodeURIComponent(path)}`;

  let sent = false;

  try {
    sent = await send(url);
  } catch {
    sent = false;
  }

  if (!sent) {
    await bucket.remove([path]);
    return { error: 'Attachment message could not be saved.' };
  }

  if (audio) await transcribeVisitorVoice(path,bytes,attachmentTypes[mime],mime);
  return { error: null, url };
}