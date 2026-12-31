import { validateVisitorToken, hashVisitorToken, visitorService } from '@/lib/security/visitor-chat';
import { visitorSupportContext } from '@/lib/security/visitor-support';
import { saveVisitorAttachment } from '@/lib/security/visitor-attachments';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireCustomerModule } from '@/lib/customer-tenant';

export const runtime = 'nodejs';
const BUCKET = 'chat-attachments';
const TYPES: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SIZE = 5 * 1024 * 1024;
const NO_CACHE = { 'Cache-Control': 'private, no-store, max-age=0' };

type Chat = { id: string; user_id: string | null; company_id: string | null };
function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdminClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function owner(chatId: string) {
  if (!UUID.test(chatId)) return null;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  const privileged = admin();
  if (!user || !privileged) return null;

  const { data: allowed, error: accessError } =
    await db.rpc('jaad_personal_resource_session_allowed');

  if (accessError || allowed !== true) return null;
  const { data, error } = await privileged.from('live_chats')
    .select('id,user_id,company_id').eq('id', chatId).maybeSingle();
  if (error || !data) return null;
  return { chat: data as Chat, user, privileged };
}

/** Public/anonymous visitor uploads are NOT given direct Storage policies. */
export async function POST(req: NextRequest) {
  try {
    const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
    const canonical = configured ? new URL(configured).origin : null;
    const origin = req.headers.get('origin');
    const official = ['https://jaadlogistics.com', 'https://www.jaadlogistics.com'];
    const exactOrigin = canonical !== null && origin === canonical;
    const officialAlias = canonical !== null && origin !== null &&
      official.includes(canonical) && official.includes(origin);

    if (!exactOrigin && !officialAlias) {
      return NextResponse.json({ error: 'Unauthorized origin.' }, {
        status: 403, headers: NO_CACHE,
      });
    }

    const length = Number(req.headers.get('content-length') || 0);
    if (length > 6 * 1024 * 1024) {
      return NextResponse.json({ error: 'File too large.' }, {
        status: 413, headers: NO_CACHE,
      });
    }

    const token = req.cookies.get('jaad_visitor_session')?.value || '';
    const visitorId = await validateVisitorToken(token);

    // Only a verified public visitor may use the other official website host.
    // Keep the existing exact-origin rule for authenticated legacy uploads.
    if (!exactOrigin && !visitorId) {
      return NextResponse.json({ error: 'Unauthorized origin.' }, {
        status: 403, headers: NO_CACHE,
      });
    }

    if (visitorId) {
      const form = await req.formData().catch(() => null);
      const file = form?.get('file');

      if (!(file instanceof File) || form?.get('chatId') !== visitorId) {
        return NextResponse.json({ error: 'Invalid attachment request.' }, {
          status: 400, headers: NO_CACHE,
        });
      }

      const result = await saveVisitorAttachment(visitorId,file,async message => {
        const { error } = await visitorService().rpc('jaad_send_visitor_message',{
          p_token_hash: hashVisitorToken(token),
          p_message: message,
        });

        return !error;
      });
      return NextResponse.json(result,{
        status: result.error ? 400 : 200,
        headers: NO_CACHE,
      });
    }

    return await legacyUpload(req);
  } catch {
    return NextResponse.json({ error: 'Attachment service unavailable. Please try again.' }, {
      status: 503, headers: NO_CACHE,
    });
  }
}

async function legacyUpload(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const chatId = form?.get('chatId');
  const file = form?.get('file');
  if (typeof chatId !== 'string' || !(file instanceof File) ||
      !TYPES[file.type] || file.size < 1 || file.size > MAX_SIZE) {
    return NextResponse.json({ error: 'Invalid chat or file (5 MB maximum)' }, { status: 400, headers: NO_CACHE });
  }
  const access = await owner(chatId);
  if (!access || access.chat.user_id !== access.user.id) {
    return NextResponse.json({ error: 'Chat access denied' }, { status: 403, headers: NO_CACHE });
  }
  // Bounded attachment count per chat. Rate limiting at gateway/edge is still
  // required before production; this does not solve parallel-request races.
  const prefix = `${access.chat.company_id || 'public-visitor'}/${chatId}`;
  const { data: existing, error: listError } = await access.privileged.storage.from(BUCKET)
    .list(prefix, { limit: 25 });
  if (listError || !existing || existing.length >= 20) {
    return NextResponse.json({ error: 'Attachment limit reached' }, { status: 429, headers: NO_CACHE });
  }
  const path = `${prefix}/${crypto.randomUUID()}.${TYPES[file.type]}`;
  const { error } = await access.privileged.storage.from(BUCKET).upload(path, file, {
    contentType: file.type, upsert: false,
  });
  if (error) return NextResponse.json({ error: 'Unable to attach file' }, { status: 403, headers: NO_CACHE });
  return NextResponse.json({ url: `/api/chat-attachments/visitor?path=${encodeURIComponent(path)}` }, { headers: NO_CACHE });
}

/** A visitor can obtain a 60-second link only for a chat they own. */
export async function GET(req: NextRequest) {
  const path = req.nextUrl.searchParams.get('path') || '';
  const parts = path.split('/');
  const legacyTwoSegments = parts.length === 2 && UUID.test(parts[0]);
  const chatId = legacyTwoSegments ? parts[0] : parts[1];
  const filename = parts[parts.length - 1] || '';
  if ((!legacyTwoSegments && parts.length !== 3) || !chatId || !UUID.test(chatId) ||
      !/^[^/\\\x00-\x1f]{1,180}$/.test(filename) || filename.includes('..')) {
    return new NextResponse('Not found', { status: 404, headers: NO_CACHE });
  }
  if (parts.length === 3 && parts[0] === 'public-visitor') {
    const token = req.cookies.get('jaad_visitor_session')?.value || '';
    const visitorId = await validateVisitorToken(token);
    const staff = visitorId === chatId ? null : await visitorSupportContext();

    if (visitorId === chatId || staff) {
      const db = visitorService();

      const { data: chat, error: chatError } = await db
        .from('live_chats')
        .select('id')
        .eq('id',chatId)
        .is('company_id',null)
        .is('user_id',null)
        .maybeSingle();

      if (!chatError && chat) {
        const message = `/api/chat-attachments/visitor?path=${encodeURIComponent(path)}`;

        const { data: recorded, error: messageError } = await db
          .from('live_chat_messages')
          .select('id')
          .eq('chat_id',chatId)
          .is('company_id',null)
          .eq('message',message)
          .limit(1)
          .maybeSingle();

        if (!messageError && recorded) {
          if (req.nextUrl.searchParams.get('transcript') === '1') {
            if (!/^[0-9a-f-]{36}\.(webm|ogg|m4a)$/.test(filename)) return new NextResponse('Not found',{status:404,headers:NO_CACHE});
            const result=await db.storage.from(BUCKET).download('registered-support/visitor-transcripts/'+path+'.txt');
            const transcript=!result.error && result.data && result.data.size<=80000 ? await result.data.text() : null;
            return NextResponse.json({transcript},{headers:NO_CACHE});
          }
          if (/^[0-9a-f-]{36}\.pdf$/.test(filename)) {
            const result=await db.storage.from(BUCKET).download(path);
            if(result.error || !result.data || result.data.size>MAX_SIZE) return new NextResponse('Not found',{status:404,headers:NO_CACHE});
            const bytes=await result.data.arrayBuffer();
            if(Buffer.from(bytes).toString('ascii',0,5)!=='%PDF-') return new NextResponse('Not found',{status:404,headers:NO_CACHE});
            return new NextResponse(bytes,{headers:{...NO_CACHE,'Content-Type':'application/pdf','Content-Disposition':req.nextUrl.searchParams.get('preview')==='1'?'inline; filename="document.pdf"':'attachment; filename="document.pdf"','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
          }
          const { data, error } = await db.storage
            .from(BUCKET).createSignedUrl(path,60);

          if (!error && data?.signedUrl) {
            return NextResponse.redirect(data.signedUrl,{
              status: 302, headers: NO_CACHE,
            });
          }
        }
      }

      return new NextResponse('Not found',{ status:404, headers:NO_CACHE });
    }
  }

  const access = await owner(chatId);
  if (!access) return new NextResponse('Not found', { status: 404, headers: NO_CACHE });
  const expectedFolder = access.chat.company_id || 'public-visitor';
  const folderAllowed = legacyTwoSegments || parts[0] === expectedFolder || parts[0] === 'livechat';
  if (!folderAllowed) return new NextResponse('Not found', { status: 404, headers: NO_CACHE });
  let canRead = access.chat.user_id === access.user.id;
  if (!canRead && access.chat.company_id) {
    const tenant = await requireCustomerModule('support');
    canRead = tenant.ok && tenant.context.userId === access.user.id &&
      tenant.context.companyId === access.chat.company_id;
  }
  if (!canRead && !access.chat.company_id) {
    // Platform staff need explicit super-admin privilege to read visitor chats
    // which do not belong to a customer workspace.
    const session = await createClient();
    const { data } = await session.rpc('jaad_current_user_is_super_admin');
    canRead = data === true;
  }
  if (!canRead) return new NextResponse('Not found', { status: 404, headers: NO_CACHE });
  const { data, error } = await access.privileged.storage.from(BUCKET).createSignedUrl(path, 60);
  if (error || !data?.signedUrl) return new NextResponse('Not found', { status: 404, headers: NO_CACHE });
  return NextResponse.redirect(data.signedUrl, { headers: NO_CACHE, status: 302 });
}
