'use client';
import { showNotice } from '@/lib/jaad-dialog';

import { SecureChatImage } from '@/components/secure-chat-attachment';

import { useEffect, useRef, useState } from 'react';
import { VisitorChatAvatar, VisitorMessageRow, VisitorTypingIndicator, useVisitorChatTyping } from '@/components/visitor-chat-presence';
import VoiceNoteRecorder from './voice-note-recorder';
import ChatPdfPreview from './chat-pdf-preview';
import VisitorVoiceMessage from './visitor-voice-message';


type Msg = { id: string; sender: string; message: string; created_at: string };

// Visitor attachments use the same confidential, cookie-bound conversation as text chat.
async function uploadVisitorAttachment(chatId: string, file: File) {
  const form = new FormData();
  form.set('chatId', chatId);
  form.set('file', file);

  const response = await fetch('/api/chat-attachments/visitor', {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'manual',
    cache: 'no-store',
    body: form,
  });

  if (response.redirected || response.type === 'opaqueredirect' ||
      response.status === 401 || (response.status >= 300 && response.status < 400)) {
    throw new Error('Chat session unavailable. Refresh the page and reopen your conversation.');
  }
  if (response.status === 413) throw new Error('This file is too large. Choose a smaller attachment.');
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    throw new Error('Attachment delivery could not be confirmed. Check your conversation before retrying.');
  }

  const result = await response.json().catch(() => null);
  if (!result || typeof result !== 'object') {
    throw new Error('Attachment delivery could not be confirmed. Check your conversation before retrying.');
  }
  if (!response.ok || result.error) {
    throw new Error(typeof result.error === 'string' ? result.error : 'Attachment delivery failed.');
  }
  if (typeof result.url !== 'string' || !result.url.startsWith('/api/chat-attachments/visitor?path=')) {
    throw new Error('Attachment delivery could not be confirmed. Check your conversation before retrying.');
  }
}

export default function ChatWidget() {

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [initialMessage, setInitialMessage] = useState('');
  const [starting, setStarting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [visitorInitials, setVisitorInitials] = useState('Y');
  const { remoteTyping, markTyping } = useVisitorChatTyping(
    open && started ? chatId : null,
    async (id, typing) => {
      const result = await visitorRequest({ action: 'typing', chatId: id, typing });
      return typeof result.typing === 'boolean' ? result.typing : null;
    }
  );
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const draftRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = draftRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 128) + 'px';
  }, [draft, started, open]);

  function insertEmoji(emoji: string) {
    const el = draftRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? start;
    setDraft(draft.slice(0, start) + emoji + draft.slice(end));
    markTyping(true);
    setEmojiOpen(false);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const activeChatRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const messageRevisionRef = useRef(0);
  const [restoring, setRestoring] = useState(true);

  async function visitorRequest(body?: Record<string, unknown>) {
    const response = await fetch('/api/visitor-chat', {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body ? {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      } : {}),
    });

    if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Chat service unavailable. Please refresh and try again.');
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || 'Chat service unavailable.');
    }

    return result;
  }

  function closeResolvedChat() {
    activeChatRef.current = null;
    setChatId(null);
    setVisitorInitials('Y');
    setStarted(false);
    setMessages([]);
    setDraft('');
    setInitialMessage('');
    setName('');
    setEmail('');
    setPhone('');
    setEmojiOpen(false);
    setFormError(null);
    setOpen(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  useEffect(() => {
    let cancelled = false;
    let polling = false;

    localStorage.removeItem('jaad_chat_id');

    async function refresh() {
      if (cancelled || polling || busyRef.current) return;
      polling = true;
      const revision = messageRevisionRef.current;

      try {
        const result = await visitorRequest();

        if (cancelled || busyRef.current || revision !== messageRevisionRef.current) return;

        if (result.active && typeof result.chatId === 'string') {
          activeChatRef.current = result.chatId;
          setChatId(result.chatId);
          setStarted(true);
          if (typeof result.visitorInitials === 'string') setVisitorInitials(result.visitorInitials);
          setMessages(result.messages || []);
        } else if (activeChatRef.current) {
          closeResolvedChat();
        }
      } catch {
        // Preserve the current conversation during network failures.
      } finally {
        polling = false;
        if (!cancelled) setRestoring(false);
      }
    }

    void refresh();

    const timer = window.setInterval(refresh, 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
    });
  }, [messages]);

  useEffect(() => {
    const el = scrollRef.current;
    if (remoteTyping && el && el.scrollHeight - el.scrollTop - el.clientHeight < 140) {
      el.scrollTo({ top: el.scrollHeight });
    }
  }, [remoteTyping]);

  async function loadMessages() {
    const result = await visitorRequest();

    if (!result.active) {
      closeResolvedChat();
      return;
    }

    if (result.chatId === activeChatRef.current) {
      setMessages(result.messages || []);
      if (typeof result.visitorInitials === 'string') setVisitorInitials(result.visitorInitials);
    }
  }

  async function startChat() {
    if (busyRef.current || restoring) return;

    if (!name.trim() || !email.trim() ||
        !phone.trim() || !initialMessage.trim()) {
      setFormError('Please enter your name, email, phone number, and message.');
      return;
    }

    busyRef.current = true;
    setStarting(true);
    setFormError(null);

    try {
      const result = await visitorRequest({
        action: 'start',
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
      });

      if (typeof result.chatId !== 'string') {
        throw new Error('Could not start conversation.');
      }

      activeChatRef.current = result.chatId;
      setChatId(result.chatId);
      setVisitorInitials(name.trim().split(/\s+/u).filter(Boolean).slice(0, 2)
        .map(part => Array.from(part)[0]?.toUpperCase() || '').join('') || 'Y');
      setStarted(true);
      setDraft(initialMessage);

      try {
        await visitorRequest({
          action: 'send',
          message: initialMessage.trim(),
        });

        setDraft('');
      } catch {
        showNotice('Conversation created. Please resend your message.');
      }

      setInitialMessage('');
      await loadMessages();
    } catch (error) {
      setFormError(error instanceof Error
        ? error.message : 'Could not start conversation.');
    } finally {
      busyRef.current = false;
      setStarting(false);
    }
  }

  async function send() {
    const text = draft.trim();
    const targetChat = activeChatRef.current;

    if (!text || !targetChat || busyRef.current) return;

    busyRef.current = true;
    setSending(true);

    messageRevisionRef.current += 1;
    const temporaryId = 'pending-' + crypto.randomUUID();

    const optimisticMessage: Msg = {
      id: temporaryId,
      sender: 'customer',
      message: text,
      created_at: new Date().toISOString(),
    };

    setMessages(current => [...current, optimisticMessage]);
    setDraft('');
    markTyping(false);

    try {
      const result = await visitorRequest({
        action: 'send',
        message: text,
      });

      if (typeof result.messageId !== 'string') {
        throw new Error('Message confirmation unavailable.');
      }

      if (activeChatRef.current === targetChat) {
        setMessages(current =>
          current.map(m =>
            m.id === temporaryId
              ? { ...m, id: result.messageId }
              : m
          )
        );
      }
    } catch {
      if (activeChatRef.current === targetChat) {
        setMessages(current =>
          current.filter(m => m.id !== temporaryId)
        );
        setDraft(current => current || text);
        showNotice('Message delivery could not be confirmed. Check the conversation before resending.');
      }
    } finally {
      busyRef.current = false;
      setSending(false);
    }
  }

  async function sendVoiceNote(file: File) {
    const target = activeChatRef.current;

    if (!target || busyRef.current) {
      throw new Error('Conversation unavailable or busy.');
    }

    busyRef.current = true;
    setUploading(true);
    messageRevisionRef.current++;

    try {
      await uploadVisitorAttachment(target, file);
      await loadMessages().catch(() => {});
    } finally {
      busyRef.current = false;
      setUploading(false);
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = activeChatRef.current;

    if (!file || !target || busyRef.current) return;

    busyRef.current = true;
    setUploading(true);
    messageRevisionRef.current++;

    try {
      await uploadVisitorAttachment(target, file);
      // The attachment was saved; a transient refresh failure is not a failed upload.
      if (activeChatRef.current === target) await loadMessages().catch(() => {});
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Attachment failed.');
    } finally {
      busyRef.current = false;
      setUploading(false);
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(!open)}
        className="fixed bottom-6 right-6 z-[9998] flex h-14 w-14 items-center justify-center rounded-full bg-[#e5231b] shadow-[0_8px_24px_rgba(229,35,27,.4)] transition-transform hover:scale-105"
        aria-label="Open chat"
      >
        {open ? (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        ) : (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="white">
            <path d="M4 4h16a2 2 0 012 2v9a2 2 0 01-2 2H9l-5 4v-4H4a2 2 0 01-2-2V6a2 2 0 012-2z" />
          </svg>
        )}
      </button>

      {open && (
        <div data-jaad-public-chat="branded-v2" className={`fixed bottom-24 right-4 z-[9999] flex ${started ? "h-[min(640px,calc(100dvh-120px))]" : "h-auto max-h-[calc(100dvh-120px)]"} w-[92vw] max-w-[400px] flex-col overflow-hidden rounded-[24px] border border-neutral-200 bg-white shadow-[0_12px_40px_rgba(0,0,0,.18)]`}>
          <div className="flex shrink-0 items-center gap-3 bg-[#0b0b0d] px-5 py-5">
            <VisitorChatAvatar support size="header" />
            <div className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-white">Chat with JAAD Logistics</span>
              <span className="block text-xs text-neutral-300">Support</span>
            </div>
            <button type="button" aria-label="Close chat" onClick={() => { markTyping(false); setOpen(false); }} className="shrink-0 rounded-full p-1 text-white hover:bg-white/10">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>

          {!started ? (
            <div className="jaad-chat-scroll space-y-2.5 overflow-y-auto p-4 text-sm">
              <p className="mb-1 text-[#0b0b0d]">Hi! Tell us a bit about yourself so our team can help you properly.</p>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-lg border border-[#d8d8db] px-3 py-2 text-sm outline-none focus:border-[#e5231b]"
              />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Your email"
                className="w-full rounded-lg border border-[#d8d8db] px-3 py-2 text-sm outline-none focus:border-[#e5231b]"
              />
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Your phone number"
                className="w-full rounded-lg border border-[#d8d8db] px-3 py-2 text-sm outline-none focus:border-[#e5231b]"
              />
              <textarea
                value={initialMessage}
                onChange={(e) => setInitialMessage(e.target.value)}
                placeholder="How can we help you?"
                rows={3}
                className="w-full resize-none rounded-lg border border-[#d8d8db] px-3 py-2 text-sm outline-none focus:border-[#e5231b]"
              />
              {formError && <p className="text-[12.5px] text-[#e5231b]">{formError}</p>}
              <button
                onClick={startChat}
                disabled={starting || restoring}
                className="w-full rounded-lg bg-[#e5231b] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-60"
              >
                {starting ? 'Starting chat…' : 'Start chat'}
              </button>
            </div>
          ) : (
            <>
              <div ref={scrollRef} className="jaad-chat-scroll flex-1 min-h-0 space-y-3 overflow-y-auto bg-white p-4">
                {messages.length === 0 && (
                  <div className="pt-6 text-center text-xs text-[#6c6c72]">No messages yet, say hello.</div>
                )}
                {messages.map((m) => {
                  const isFile = m.message.startsWith('/api/chat-attachments/visitor?path=') || /^https?:\/\/.*\.(png|jpe?g|gif|webp|pdf|docx?|xlsx?)/i.test(m.message);
                  return (
                    <VisitorMessageRow key={m.id} sender={m.sender} initials={visitorInitials}>
                      {m.message.startsWith('/api/chat-attachments/visitor?path=') && /\.(webm|ogg|m4a)$/i.test(m.message) ? (
                        <VisitorVoiceMessage key={m.message} url={m.message} />
                      ) : m.message.startsWith('/api/chat-attachments/visitor?path=') && /\.pdf$/i.test(m.message) ? (
                        <ChatPdfPreview url={m.message} preview={m.message+'&preview=1'} />
                      ) : m.message.startsWith('/api/chat-attachments/visitor?path=') && /\.(png|jpg|webp)$/i.test(m.message) ? (
                        <SecureChatImage src={m.message} />
                      ) : isFile ? (
                        <a href={(() => {
                          const match = m.message.match(/^https?:\/\/[^/]+\/storage\/v1\/object\/public\/chat-attachments\/(.+)$/);
                          return match ? `/api/chat-attachments/visitor?path=${encodeURIComponent(decodeURIComponent(match[1]))}` : m.message;
                        })()} target="_blank" rel="noopener noreferrer" className="underline">
                          📎 Attached file
                        </a>
                      ) : (
                        m.message.trim()
                      )}
                      {m.id.startsWith('pending-') && (
                        <div className="mt-1 text-[10px] opacity-70">
                          Sending...
                        </div>
                      )}
                    </VisitorMessageRow>
                  );
                })}
                {remoteTyping && <VisitorTypingIndicator support label="JAAD Support is typing…" />}
              </div>
              {emojiOpen && (
                <div className="grid grid-cols-8 gap-1 border-t border-gray-200 bg-white p-2">
                  {Array.from('😀😃😄😁😊😂🤣🙂😍🥰😎🤔😢😭😡🙏👍👎👏🤝🎉🚚📦').concat(['❤️','✅']).map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => insertEmoji(emoji)}
                      className="rounded p-1 text-xl hover:bg-gray-100"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
              <div className="relative mx-3 mb-3 mt-2 flex shrink-0 items-center gap-1 rounded-[24px] border-2 border-[#0b0b0d] bg-white px-3 py-2">
                <button
                  type="button"
                  onClick={() => setEmojiOpen(v => !v)}
                  aria-label="Choose emoji"
                  aria-expanded={emojiOpen}
                  title="Choose emoji"
                  className="shrink-0 rounded-lg p-1 text-xl hover:bg-gray-100"
                >
                  😊
                </button>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="hidden" onChange={handleFile} />
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-black hover:bg-gray-200 disabled:opacity-40"
                  title="Attach a file"
                  aria-label="Attach a file"
                >
                  <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l10.61-10.6a4 4 0 0 1 5.66 5.66L9.41 17.41a2 2 0 0 1-2.83-2.83l9.19-9.19"/></svg>
                </button>
                <VoiceNoteRecorder
                  key={chatId}
                  disabled={sending || uploading}
                  onSend={sendVoiceNote}
                />
                <textarea
                  ref={draftRef}
                  value={draft}
                  rows={1}
                  onChange={(e) => { setDraft(e.target.value); markTyping(Boolean(e.target.value.trim())); }}
                  onBlur={() => markTyping(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (!sending && draft.trim()) void send();
                    }
                  }}
                  placeholder="Type a message..."
                  className="min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-1 py-2 text-[14px] text-black outline-none"
                />
                <button
                  disabled={sending || !draft.trim()}
                  onClick={send} aria-label="Send message"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e5231b] text-white disabled:opacity-40"
                >
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Send message">
                    <path d="m22 2-7 20-4-9-9-4 20-7Z" />
                    <path d="M22 2 11 13" />
                  </svg>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
