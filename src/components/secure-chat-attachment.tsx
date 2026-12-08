'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import ChatPdfPreview from '@/app/chat-pdf-preview';
import VisitorVoiceMessage from '@/app/visitor-voice-message';

export function SecureChatImage({
  src,
  alt = 'Chat attachment',
}: {
  src: string;
  alt?: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block max-w-full cursor-zoom-in"
        title="Click to enlarge"
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="max-h-64 max-w-full rounded-xl object-contain"
        />
      </button>

      {open && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/85 p-5"
          onClick={() => setOpen(false)}
        >
          <button
            type="button"
            aria-label="Close image preview"
            className="absolute right-5 top-5 rounded-full bg-white px-4 py-2 text-black"
            onClick={() => setOpen(false)}
          >
            Close
          </button>

          <img
            src={src}
            alt={alt}
            className="max-h-[85vh] max-w-[92vw] rounded-lg object-contain"
            onClick={event => event.stopPropagation()}
          />
        </div>,
        document.body
      )}
    </>
  );
}

export default function SecureChatAttachment({
  message,
}: {
  message: string;
}) {
  if (!message.startsWith('/api/chat-attachments/visitor?path=')) {
    return <>{message}</>;
  }

  let filename = '';

  try {
    const url = new URL(message, 'https://attachment.invalid');
    const path = url.searchParams.get('path') || '';

    if (
      url.pathname !== '/api/chat-attachments/visitor' ||
      !path ||
      path.includes('..') ||
      path.includes('\\')
    ) {
      return <>{message}</>;
    }

    filename = path.split('/').pop() || '';
  } catch {
    return <>{message}</>;
  }

  if (/\.(png|jpe?g|webp|gif)$/i.test(filename)) {
    return <SecureChatImage src={message} />;
  }

  if (/\.pdf$/i.test(filename)) {
    return (
      <div className="w-56 max-w-full">
        <ChatPdfPreview
          url={message}
          preview={message + '&preview=1'}
        />
      </div>
    );
  }

  if (/\.(webm|ogg|m4a)$/i.test(filename)) {
    return <VisitorVoiceMessage url={message} />;
  }

  return (
    <a
      href={message}
      target="_blank"
      rel="noopener noreferrer"
      className="underline"
    >
      Open attached file
    </a>
  );
}