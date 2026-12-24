'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Image from 'next/image';

export type ChatBadge = 'blue' | 'pink' | 'purple' | 'gold' | 'registered' | 'official' | 'trial';

const badgeInfo: Record<ChatBadge, { color: string; title: string }> = {
  blue: { color: '#1d9bf0', title: 'Registered customer / Basic subscription' },
  pink: { color: '#ec4899', title: 'Standard subscription' },
  purple: { color: '#9333ea', title: 'Business subscription' },
  gold: { color: '#ca8a04', title: 'Premium subscription — highest support priority' },
  registered: { color: '#64748b', title: 'Registered company — no confirmed active paid plan' },
  official: { color: '#1d9bf0', title: 'Official JAAD Support' },
  trial: { color: '#64748b', title: 'Registered company — trial subscription' },
};

export function chatBadgeLabel(badge?: ChatBadge | null) {
  switch (badge) {
    case 'gold': return 'Premium';
    case 'purple': return 'Business';
    case 'pink': return 'Standard';
    case 'blue': return 'Basic';
    case 'trial': return 'Trial';
    case 'registered': return 'Registered';
    default: return '';
  }
}

export function chatBadgePriority(badge?: ChatBadge | null): number {
  switch (badge) {
    case 'gold': return 4;
    case 'purple': return 3;
    case 'pink': return 2;
    case 'blue': return 1;
    default: return 0;
  }
}

export function ChatIdentityBadge({ badge }: { badge?: ChatBadge | null }) {
  if (!badge || !Object.prototype.hasOwnProperty.call(badgeInfo, badge) || badge === 'registered' || badge === 'trial') return null;
  const info = badgeInfo[badge];
  // Only confirmed paid plans and official support receive check marks.
  return (
    <span className="inline-flex shrink-0 items-center align-middle" title={info.title} role="img" aria-label={info.title}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path fill={info.color} d="M12 1 15 3.5 19 3 20 7 23 10 21 13.5 22 17 18 19 15.5 22 12 20.5 8.5 22 6 19 2 17 3 13.5 1 10 4 7 5 3 9 3.5Z" />
        <path d="m7 12 3.3 3.3 6.7-7" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </span>
  );
}

export function chatInitials(name?: string | null) {
  const label = (name ?? '').trim().split('@')[0].trim();
  return label.split(/[\s._-]+/u).filter(Boolean).slice(0, 2)
    .map(part => Array.from(part)[0]?.toUpperCase() ?? '').join('') || '?';
}

// Refresh once per visible panel, not once per message. A new URL resets
// failed images and rechecks authorization and current storage metadata.
export function useChatAvatarRevision() {
  const [revision, setRevision] = useState('initial');
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) setRevision(String(Date.now()));
    };
    const timer = window.setInterval(refresh, 60000);
    const events = ['jaad:customer-logo-updated', 'jaad:workspace-preferences-updated', 'focus', 'pageshow'];
    for (const event of events) window.addEventListener(event, refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      for (const event of events) window.removeEventListener(event, refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return revision;
}

export function chatAvatarUrl(portal: 'internal' | 'customer', identity: Record<string, string>, revision: string) {
  return `/api/${portal}/chat-avatar?${new URLSearchParams({ ...identity, rev: revision })}`;
}

function Photo({ src, name }: { src: string; name?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <Image src={src} alt={name ? `${name} image` : ''} width={40} height={40}
    unoptimized loading="lazy" onError={() => setFailed(true)}
    className="absolute inset-0 h-full w-full rounded-full bg-white object-cover" />;
}

export function ChatAvatar({ name, size = 'message', officialSupport = false, avatarUrl }: {
  name?: string | null;
  size?: 'message' | 'header';
  officialSupport?: boolean;
  avatarUrl?: string | null;
}) {
  const dimensions = size === 'header' ? 'h-10 w-10 text-xs' : 'h-9 w-9 text-xs';
  // The caller explicitly sets this only for JAAD Support, never because
  // an ordinary customer or team member chooses a similar display name.
  if (officialSupport) {
    return (
      <span title="JAAD Logistics" className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-black ring-1 ring-neutral-200 dark:ring-neutral-700 ${dimensions}`}>
        <Image
          src="/logo.png"
          alt="JAAD Logistics"
          width={40}
          height={40}
          unoptimized
          className="h-full w-full object-contain p-1"
        />
      </span>
    );
  }
  const safe = avatarUrl && /^\/api\/(internal|customer)\/chat-avatar\?/.test(avatarUrl) ? avatarUrl : null;
  return <span title={name || undefined} className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-red-100 font-semibold text-red-700 dark:bg-red-950 dark:text-red-300 ${dimensions}`}>
    <span aria-hidden="true">{chatInitials(name)}</span>
    {safe && <Photo key={safe} src={safe} name={name}/>}
  </span>;
}

export function ChatSendButton({ disabled, pending = false }: { disabled: boolean; pending?: boolean }) {
  return <button type="submit" disabled={disabled} className="inline-flex h-11 min-h-11 shrink-0 items-center justify-center rounded-xl bg-red-600 px-5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">{pending ? 'Sending…' : 'Send'}</button>;
}

export function ChatMessage({ name, mine, badge, officialSupport = false, avatarUrl, children }: { name: string; mine: boolean; badge?: ChatBadge | null; officialSupport?: boolean; avatarUrl?: string | null; children: ReactNode }) {
  return (
    <div className={`flex w-full items-end gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}>
      <ChatAvatar name={name} officialSupport={officialSupport} avatarUrl={avatarUrl}/>
      <div className={`flex min-w-0 max-w-[calc(100%-2.75rem)] flex-col sm:max-w-[78%] ${mine ? 'items-end' : 'items-start'}`}>
        <div className="mb-1 flex max-w-full items-center gap-1 px-1 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
          <span className="truncate" title={name}>{name}</span><ChatIdentityBadge badge={badge}/>
        </div>
        <div className={`w-fit max-w-full whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm leading-5 shadow-sm ${mine ? 'rounded-br-md bg-red-600 text-white' : 'rounded-bl-md bg-white text-neutral-900 ring-1 ring-neutral-200 dark:bg-neutral-800 dark:text-neutral-100 dark:ring-neutral-700'}`}>
          {children}
        </div>
      </div>
    </div>
  );
}
