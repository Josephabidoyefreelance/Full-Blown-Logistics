import 'server-only';
import type { ChatBadge } from '@/components/jaad-chat-presentation';

export function normalizeRegisteredBadge(value: unknown): ChatBadge {
  // Some RPC versions return a single result row instead of a scalar.
  if (Array.isArray(value)) {
    if (value.length !== 1) return 'registered';
    value = value[0];
  }
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    value = row.badge_color ?? row.color ?? row.badge ?? row.jaad_registered_support_badge;
  }
  const color = typeof value === 'string' ? value.trim().toLowerCase() : '';
  switch (color) {
    case 'blue': case 'basic': case '#1d9bf0': return 'blue';
    case 'pink': case 'standard': case '#ec4899': return 'pink';
    case 'purple': case 'business': case '#9333ea': return 'purple';
    case 'gold': case 'premium': case '#eab308': return 'gold';
    case 'trial': case 'trialing': return 'trial';
    default: return 'registered';
  }
}
