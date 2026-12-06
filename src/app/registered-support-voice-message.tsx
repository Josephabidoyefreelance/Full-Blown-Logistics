'use client';

import { useEffect, useState, useRef } from 'react';
import ChatPdfPreview from './chat-pdf-preview';

function RegisteredImagePreview({url}: {url: string}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const preview = url + '&preview=1';
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);
  return <div className="max-w-full space-y-1">
    {!failed && <button type="button" className="block cursor-zoom-in" aria-label="Open image preview" onClick={() => setOpen(true)}>
      <img src={preview} alt="Chat attachment" loading="lazy" onError={() => setFailed(true)} className="max-h-64 w-auto max-w-[min(260px,65vw)] rounded-lg object-contain" />
    </button>}
    <a href={url} className="text-xs underline">Download original image</a>
    {open && <dialog ref={dialogRef} aria-label="Image preview" onCancel={() => setOpen(false)} onClose={() => setOpen(false)} onClick={e => { if (e.target === e.currentTarget) setOpen(false); }} className="fixed inset-0 m-auto max-h-none max-w-none h-full w-full bg-transparent p-4 backdrop:bg-black/85">
      <div className="flex h-full w-full items-center justify-center" onClick={() => setOpen(false)}>
        <div className="relative" onClick={e => e.stopPropagation()}>
          <button type="button" aria-label="Close image preview" onClick={() => setOpen(false)} className="absolute right-2 top-2 rounded-full bg-black/70 px-3 py-2 text-white">Close</button>
          <img src={preview} alt="Full size chat attachment" className="max-h-[85vh] max-w-[90vw] rounded-lg object-contain" />
        </div>
      </div>
    </dialog>}
  </div>;
}


export default function RegisteredSupportVoiceMessage({
  messageId,
  message
}: {
  messageId: string;
  message: string;
}) {
  const voice = /^\/api\/chat-attachments\/visitor\?path=registered-support%2F[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webm|ogg|m4a)$/.test(message);

  const [result, setResult] = useState<{
    id: string;
    text: string | null;
  } | null>(null);

  useEffect(() => {
    if (!voice) return;

    const controller = new AbortController();

    fetch(
      '/api/chat-attachments/registered-transcript?messageId=' +
        encodeURIComponent(messageId),
      {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal
      }
    )
      .then(async response => {
        if (!response.ok) return null;
        return response.json();
      })
      .then(data => {
        if (!controller.signal.aborted) {
          setResult({
            id: messageId,
            text:
              typeof data?.transcript === 'string'
                ? data.transcript
                : null
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ id: messageId, text: null });
        }
      });

    return () => controller.abort();
  }, [messageId, voice]);

  if (/^JAAD_FILE:registered-support\/[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(message)) {
    const url = '/api/chat-attachments/registered-file?messageId=' + encodeURIComponent(messageId);
    if (/\.(jpg|png)$/.test(message)) return <RegisteredImagePreview key={messageId} url={url} />;
    return <ChatPdfPreview key={messageId} url={url} preview={url+'&preview=1'} />;
  }
  if (!voice) return <>{message}</>;

  const transcript =
    result?.id === messageId ? result.text : null;

  return (
    <div className="w-64 max-w-full space-y-2">
      <audio
        controls
        preload="none"
        className="h-10 w-full"
        src={
          '/api/chat-attachments/registered-voice?messageId=' +
          encodeURIComponent(messageId)
        }
      />

      {transcript && (
        <div className="border-t border-current/10 pt-2">
          <p className="mb-1 text-[11px] font-medium opacity-70">
            Automatic transcription
          </p>
          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">
            {transcript}
          </p>
        </div>
      )}
    </div>
  );
}