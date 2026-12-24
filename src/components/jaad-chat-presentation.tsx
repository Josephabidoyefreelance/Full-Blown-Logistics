import type { ReactNode } from 'react';

export type ChatBadge = 'blue' | 'pink' | 'purple' | 'gold' | 'registered' | 'official' | 'trial';

const badgeInfo: Record<ChatBadge, { color: string; title: string }> = {
  blue: { color: '#1d9bf0', title: 'Registered customer / Basic subscription' },
  pink: { color: '#ec4899', title: 'Standard subscription' },
  purple: { color: '#9333ea', title: 'Business subscription' },
  gold: { color: '#eab308', title: 'Premium subscription' },
  registered: { color: '#64748b', title: 'Registered customer (subscription badge unavailable)' },
  official: { color: '#1d9bf0', title: 'Official JAAD Support' },
  trial: { color: '#64748b', title: 'Registered customer — trial subscription' },
};

export function ChatIdentityBadge({ badge }: { badge?: ChatBadge | null }) {
  if (!badge || !Object.prototype.hasOwnProperty.call(badgeInfo, badge)) return null;
  const info = badgeInfo[badge];
  // Registration and trial indicators are deliberately distinct from verified plan badges.
  const registrationOnly = badge === 'registered' || badge === 'trial';
  return (
    <span className="inline-flex shrink-0 items-center align-middle" title={info.title} role="img" aria-label={info.title}>
      <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
        <path fill={info.color} d="M12 1 15 3.5 19 3 20 7 23 10 21 13.5 22 17 18 19 15.5 22 12 20.5 8.5 22 6 19 2 17 3 13.5 1 10 4 7 5 3 9 3.5Z" />
        {registrationOnly
          ? <><circle cx="12" cy="9" r="2.6" fill="white"/><path d="M7 17a5 5 0 0 1 10 0" fill="white"/></>
          : <path d="m7 12 3.3 3.3 6.7-7" fill="none" stroke="white" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>}
      </svg>
    </span>
  );
}

export function chatInitials(name?: string | null) {
  const label = (name ?? '').trim().split('@')[0].trim();
  return label.split(/[\s._-]+/u).filter(Boolean).slice(0, 2)
    .map(part => Array.from(part)[0]?.toUpperCase() ?? '').join('') || '?';
}

export function ChatAvatar({ name, size = 'message' }: { name?: string | null; size?: 'message' | 'header' }) {
  return <span aria-hidden="true" title={name || undefined} className={`grid shrink-0 place-items-center rounded-full bg-red-100 font-semibold text-red-700 dark:bg-red-950 dark:text-red-300 ${size === 'header' ? 'h-10 w-10 text-xs' : 'h-9 w-9 text-xs'}`}>{chatInitials(name)}</span>;
}

export function ChatSendButton({ disabled, pending = false }: { disabled: boolean; pending?: boolean }) {
  return <button type="submit" disabled={disabled} className="inline-flex h-11 min-h-11 shrink-0 items-center justify-center rounded-xl bg-red-600 px-5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">{pending ? 'Sending…' : 'Send'}</button>;
}

export function ChatMessage({ name, mine, badge, children }: { name: string; mine: boolean; badge?: ChatBadge | null; children: ReactNode }) {
  return (
    <div className={`flex w-full items-end gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}>
      <ChatAvatar name={name}/>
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
