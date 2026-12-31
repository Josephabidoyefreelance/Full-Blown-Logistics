'use client';

import { ChatAvatar, ChatMessage, ChatSendButton, ChatIdentityBadge, chatAvatarUrl, useChatAvatarRevision } from '@/components/jaad-chat-presentation';

import { useCallback, useEffect, useRef, useState } from 'react';
import { readJaadSupport, sendJaadSupport, sendJaadSupportVoice, sendJaadSupportFile } from './actions';
import RegisteredSupportVoiceMessage from '@/app/registered-support-voice-message';
import VoiceNoteRecorder from '@/app/voice-note-recorder';

type Message = {
  id: string;
  sender: string;
  message: string;
  created_at: string;
};

type Chat = {
  id: string;
  status: string;
  created_at: string;
  messages: Message[];
};

import type { ChatBadge } from '@/components/jaad-chat-presentation';

export default function JaadSupportPanel({ companyId, companyName, companyBadge }: { companyId: string; companyName: string; companyBadge: ChatBadge }) {
  const avatarRevision = useChatAvatarRevision();
  const avatarUrl = chatAvatarUrl('customer', { kind: 'support', company: companyId }, avatarRevision);
  const [chats, setChats] = useState<Chat[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [mode, setMode] = useState<'normal' | 'minimized' | 'maximized'>('normal');

  const busy = useRef(false);
  const reading = useRef(false);
  const revision = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    if (reading.current || busy.current) return;

    reading.current = true;
    const version = revision.current;

    try {
      const result = await readJaadSupport();

      if (version !== revision.current) return;

      if (result.error) {
        setChats([]);
        setError(result.error);
      } else {
        setChats(result.chats as Chat[]);
        setError(null);
      }
    } catch {
      setError('Support connection unavailable.');
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 3000);

    return () => window.clearInterval(timer);
  }, [refresh]);

  const messageCount = chats.reduce(
    (total, chat) => total + chat.messages.length, 0
  );

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messageCount, pending]);

  async function sendVoice(file: File) {
    if (busy.current) throw new Error('Another message is sending.');
    busy.current = true;
    revision.current++;
    setPending('Voice note');
    setError(null);
    try {
      const form = new FormData();
      form.set('file', file);
      const result = await sendJaadSupportVoice(form);
      if (result.error) throw new Error(result.error);
      try {
        const history = await readJaadSupport();
        if (!history.error) setChats(history.chats as Chat[]);
      } catch { setError('Voice sent. History will refresh shortly.'); }
    } finally {
      busy.current = false;
      setPending(null);
    }
  }

  async function sendFile(file: File) {
    if (busy.current) return;
    busy.current = true;
    revision.current++;
    setPending(file.name);
    setError(null);
    try {
      const form = new FormData();
      form.set('file', file);
      const result = await sendJaadSupportFile(form);
      if (result.error) throw new Error(result.error);
      const history = await readJaadSupport();
      if (!history.error) setChats(history.chats as Chat[]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Attachment delivery unavailable.'); }
    finally { busy.current = false; setPending(null); }
  }

  async function send() {
    if (busy.current || !draft.trim()) return;

    const message = draft.trim();

    busy.current = true;
    revision.current++;
    setPending(message);
    setDraft('');
    setError(null);

    try {
      const result = await sendJaadSupport(message);

      if (result.error || !result.chatId) throw new Error(result.error || 'Delivery unconfirmed.');
      setReceipt(result.chatId);
      // Confirm the saved conversation before reading history. A failed
      // history refresh must not cause a successfully sent message to be resent.
      try {
        const history = await readJaadSupport();
        if (history.error) setError('Message received. History will refresh shortly.');
        else setChats(history.chats as Chat[]);
      } catch { setError('Message received. History will refresh shortly.'); }
    } catch (e) {
      setDraft(current => current || message);
      setError(e instanceof Error ? e.message : 'Delivery unconfirmed.');
    } finally {
      setPending(null);
      busy.current = false;
    }
  }

  return (
    <section className={`flex min-h-0 flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950 ${mode === 'maximized' ? 'fixed inset-4 z-[100] shadow-2xl' : mode === 'minimized' ? 'shrink-0' : 'flex-1'}`}>
      <header className="shrink-0 border-b border-neutral-200 p-4 dark:border-neutral-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2"><ChatAvatar name="JAAD Support" size="header" officialSupport/><h2 className="flex min-w-0 items-center gap-1 text-sm font-semibold"><span className="truncate">JAAD Customer Support</span><ChatIdentityBadge badge="official"/></h2></div>
          <div className="flex gap-2">
            <button type="button" disabled={!!pending} onClick={() => setMode(mode === 'minimized' ? 'normal' : 'minimized')} className="rounded-lg border border-neutral-200 px-3 py-1 text-xs dark:border-neutral-700" aria-expanded={mode !== 'minimized'}>{mode === 'minimized' ? 'Restore' : 'Minimize'}</button>
            <button type="button" onClick={() => setMode(mode === 'maximized' ? 'normal' : 'maximized')} className="rounded-lg border border-neutral-200 px-3 py-1 text-xs dark:border-neutral-700">{mode === 'maximized' ? 'Restore' : 'Maximize'}</button>
          </div>
        </div>
        <p className="mt-1 text-xs text-neutral-500">
          Communicate with the JAAD support team. A conversation reference confirms receipt; agent replies appear here.
        </p>
      </header>

      <div className={mode === 'minimized' ? 'hidden' : 'min-h-0 flex-1 space-y-4 overflow-y-auto p-4'} aria-live="polite">
        {loading && <p className="text-sm text-neutral-500">Loading conversation...</p>}

        {!loading && !chats.length && (
          <p className="text-center text-sm text-neutral-500">
            How can we assist you today?
          </p>
        )}

        {[...chats].reverse().map(chat => (
          <div key={chat.id} className="space-y-3">
            <div className="text-center text-xs text-neutral-400">
              {new Date(chat.created_at).toLocaleString()} · {chat.status}
            </div>
            {chat.messages.some(message => message.sender === 'customer') && <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-2 text-xs dark:border-neutral-800 dark:bg-neutral-900">
              <p className="font-semibold">Support request received</p>
              <p className="break-all">Conversation reference: {chat.id}</p>
              {!chat.messages.some(message => message.sender === 'agent') && <p className="mt-1 text-neutral-500">No agent reply yet. You can add more details here.</p>}
            </div>}

            {chat.messages.map(message => {
              const mine = message.sender === 'customer';
              const name = mine ? companyName : message.sender === 'bot' ? 'JAAD Virtual Assistant' : 'JAAD Support';
              return <ChatMessage key={message.id} name={name} mine={mine} badge={mine ? companyBadge : message.sender === 'agent' ? 'official' : null} officialSupport={message.sender === 'agent'} avatarUrl={mine ? avatarUrl : null}>
                <RegisteredSupportVoiceMessage messageId={message.id} message={message.message} />
                <div className="mt-1 text-[10px] opacity-70">{new Date(message.created_at).toLocaleTimeString()}</div>
              </ChatMessage>;
            })}
          </div>
        ))}

        {pending && (
          <ChatMessage name={companyName} mine badge={companyBadge} avatarUrl={avatarUrl}>
            {pending}
            <div className="mt-1 text-xs opacity-70">Sending...</div>
          </ChatMessage>
        )}

        <div ref={bottom} />
      </div>

      {receipt && mode !== 'minimized' && <div role="status" className="shrink-0 border-t border-green-200 bg-green-50 px-4 py-2 text-xs text-green-800 dark:bg-green-950 dark:text-green-200">Message received. Conversation reference: <span className="break-all font-semibold">{receipt}</span></div>}
      {error && (
        <div role="alert" className="px-4 py-2 text-xs text-red-600">
          {error}
        </div>
      )}

      <form
        className={mode === 'minimized' ? 'hidden' : 'relative flex shrink-0 items-center gap-2 border-t border-neutral-200 p-3 dark:border-neutral-800'}
        onSubmit={e => { e.preventDefault(); void send(); }}
      >
        <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-neutral-200 dark:border-neutral-700" title="Attach PDF or image">
          <span aria-hidden="true">&#128206;</span>
          <input type="file" aria-label="Attach file" className="sr-only" accept="application/pdf,image/jpeg,image/png" disabled={loading || !!pending} onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void sendFile(file); }} />
        </label>
        <VoiceNoteRecorder disabled={loading || !!pending} onSend={sendVoice} />
        <input
          value={draft}
          maxLength={4000}
          onChange={e => setDraft(e.target.value)}
          placeholder="Type your message..."
          aria-label="Message to JAAD support"
          className="min-w-0 flex-1 rounded-xl border border-neutral-200 bg-transparent px-4 py-3 text-sm outline-none focus:border-red-600 dark:border-neutral-700"
        />

        <ChatSendButton disabled={loading || !!pending || !draft.trim()} pending={!!pending}/>
      </form>
    </section>
  );
}
