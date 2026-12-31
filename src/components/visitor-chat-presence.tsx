'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type ReactNode } from 'react';

type Exchange = (chatId: string, typing: boolean | null) => Promise<boolean | null>;

// Only the active, visible thread polls. Input never sends draft text.
// A short server-side expiry is the fallback for disconnects/closed tabs.
export function useVisitorChatTyping(chatId: string | null, exchange: Exchange) {
  const exchangeRef = useRef(exchange);
  exchangeRef.current = exchange;
  const input = useRef<{ id: string | null; time: number }>({ id: null, time: 0 });
  const kick = useRef<(() => void) | null>(null);
  const [remote, setRemote] = useState<{ id: string; typing: boolean } | null>(null);

  useEffect(() => {
    setRemote(null);
    if (!chatId) return;
    let cancelled = false;
    let busy = false;
    let advertised = false;
    let lastWrite = 0;

    async function tick() {
      if (cancelled || busy || document.hidden || !chatId) return;
      const now = Date.now();
      const typing = input.current.id === chatId && now - input.current.time < 3500;
      let command: boolean | null = null;
      if (typing && now - lastWrite >= (advertised ? 2000 : 1000)) command = true;
      if (!typing && advertised) command = false;
      busy = true;
      if (command !== null) {
        advertised = command;
        lastWrite = now;
      }
      try {
        const value = await exchangeRef.current(chatId, command);
        if (!cancelled) setRemote({ id: chatId, typing: value === true });
        if (value === null) advertised = false;
      } catch {
        if (!cancelled) setRemote({ id: chatId, typing: false });
        advertised = false;
      } finally {
        busy = false;
      }
    }

    // Keystrokes can start/stop the first signal immediately without causing
    // extra read-only requests on every character.
    const signal = () => {
      const now = Date.now();
      const typing = input.current.id === chatId && now-input.current.time<3500;
      if ((!typing && advertised) || (typing && now-lastWrite>=(advertised ? 2000 : 1000))) void tick();
    };
    kick.current = signal;
    const visibility = () => {
      if (document.hidden) {
        input.current = { id: null, time: 0 };
        setRemote(null);
      } else void tick();
    };
    document.addEventListener('visibilitychange', visibility);
    void tick();
    const timer = window.setInterval(tick, 1600);
    return () => {
      cancelled = true;
      kick.current = null;
      if (input.current.id === chatId) input.current = { id: null, time: 0 };
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      // Do not queue an out-of-order stop behind an in-flight request;
      // inactive typing expires automatically in six seconds.
      if (advertised && !busy) void exchangeRef.current(chatId, false).catch(() => {});
    };
  }, [chatId]);

  function markTyping(nonempty: boolean) {
    input.current = { id: nonempty ? chatId : null, time: nonempty ? Date.now() : 0 };
    kick.current?.();
  }
  return { remoteTyping: Boolean(chatId && remote?.id === chatId && remote.typing), markTyping };
}

// These presentation components are used by the public visitor chat only.
export function VisitorChatAvatar({ support = false, initials = 'Y', size = 'message' }: {
  support?: boolean; initials?: string; size?: 'message' | 'header';
}) {
  const dimensions = size === 'header' ? 'h-10 w-10' : 'h-9 w-9';
  return (
    <span data-jaad-avatar={support ? 'support' : 'visitor'} className={`flex ${dimensions} shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-bold ${support ? 'bg-black ring-1 ring-neutral-200' : 'bg-neutral-200 text-neutral-900'}`} title={support ? 'JAAD Logistics' : 'Visitor profile'}>
      {support ? <Image src="/logo.png" alt="JAAD Logistics" width={40} height={40} unoptimized className="h-full w-full object-contain p-0.5" /> : <span aria-label="Visitor initials">{initials.slice(0, 6) || 'Y'}</span>}
    </span>
  );
}

export function VisitorMessageRow({ sender, initials, children }: {
  sender: string; initials: string; children: ReactNode;
}) {
  // Trust the server-assigned sender, not the visitor's display name.
  const support = sender === 'agent' || sender === 'bot';
  const name = sender === 'bot' ? 'JAAD Virtual Assistant' : support ? 'JAAD Support' : 'You';
  return (
    <div data-jaad-message-side={support ? 'support' : 'visitor'} className={`flex w-full min-w-0 items-end gap-2 ${support ? 'justify-start' : 'flex-row-reverse justify-start'}`}>
      <VisitorChatAvatar support={support} initials={initials} />
      <div className={`flex min-w-0 max-w-[calc(100%-2.75rem)] flex-col ${support ? 'items-start' : 'items-end'}`}>
        <div className="mb-1 px-1 text-[11px] font-semibold text-neutral-700">{name}</div>
        <div className={`w-fit max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-2xl px-3.5 py-2.5 text-[14px] leading-relaxed ${support ? 'bg-[#eceef0] text-[#0b0b0d]' : 'bg-[#e5231b] text-white'}`}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function VisitorTypingIndicator({ support, initials, label }: {
  support: boolean; initials?: string; label: string;
}) {
  return (
    <div className="flex items-start gap-2" role="status" aria-live="polite">
      <VisitorChatAvatar support={support} initials={initials} />
      <div className="min-w-0">
        <div className="inline-flex items-center gap-1.5 rounded-2xl bg-[#eceef0] px-3.5 py-3" aria-hidden="true">
          {[0, 1, 2].map(n => <span key={n} className="h-2 w-2 rounded-full bg-[#e5231b] motion-safe:animate-bounce" style={{ animationDelay: `${n*120}ms` }} />)}
        </div>
        <div className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">{label}</div>
      </div>
    </div>
  );
}
