import 'server-only';
import { visitorService } from '@/lib/security/visitor-chat';

export async function transcribeRegisteredVoice(
  messageId: string,
  bytes: Buffer,
  extension: string,
  mime: string
): Promise<void> {
  const key = process.env.GROQ_API_KEY?.trim();

  if (!key) return;

  try {
    const body = new FormData();

    body.append(
      'file',
      new Blob([new Uint8Array(bytes)], { type: mime }),
      `recording.${extension}`
    );

    body.append('model', 'whisper-large-v3');
    body.append('language', 'en');
    body.append('response_format', 'json');
    body.append('temperature', '0');

    const response = await fetch(
      'https://api.groq.com/openai/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`
        },
        body,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!response.ok) {
      console.warn(
        'Registered voice transcription unavailable:',
        response.status
      );
      return;
    }

    const result = await response.json();

    const transcript =
      typeof result.text === 'string'
        ? result.text.trim()
        : '';

    if (!transcript || transcript.length > 20000) return;

    const service = visitorService();

    const saved = await service.rpc(
      'jaad_registered_voice_transcript_save',
      {
        p_message_id: messageId,
        p_transcript: transcript
      }
    );

    if (saved.error || saved.data !== true) {
      console.warn('Registered voice transcript save failed.');
    }
  } catch {
    console.warn('Registered voice transcription unavailable.');
  }
}