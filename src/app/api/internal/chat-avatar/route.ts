import { readChatAvatar } from '@/lib/security/chat-avatar';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  return readChatAvatar(request, 'internal');
}
