import 'server-only';
import sharp from 'sharp';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/admin-security';
import { visitorSupportContext } from '@/lib/security/visitor-support';
import { requireCustomerModule } from '@/lib/customer-tenant';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (id: string | null): id is string => !!id && uuid.test(id);
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Vary': 'Cookie',
};
const unavailable = () => new Response(null, { status: 404, headers });
type Db = ReturnType<typeof createServiceRoleClient>;
type Bucket = 'logos' | 'avatars';

// The client can never supply storage coordinates or an external image URL.
// Only an existing, exact, tenant-owned canonical locator can be read.
export function chatImagePath(locator: unknown, bucket: Bucket, ownerId: string, origin: string) {
  if (!validId(ownerId) || typeof locator !== 'string' || !origin.startsWith('https://')) return null;
  const prefix = `${origin.replace(/\/$/, '')}/storage/v1/object/public/${bucket}/${ownerId}/`;
  if (!locator.startsWith(prefix)) return null;
  const filename = locator.slice(prefix.length);
  const pattern = bucket === 'logos'
    ? /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/i
    : /^[a-zA-Z0-9_-]{1,150}\.(png|jpg|jpeg|webp)$/i;
  return pattern.test(filename) ? `${ownerId}/${filename}` : null;
}

async function image(db: Db, bucket: Bucket, ownerId: string, locator: unknown) {
  const path = chatImagePath(locator, bucket, ownerId, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
  if (!path) return unavailable();
  const { data, error } = await db.storage.from(bucket).download(path);
  if (error || !data || data.size < 12 || data.size > 3 * 1024 * 1024) return unavailable();
  const bytes = new Uint8Array(await data.arrayBuffer());
  const png = bytes.slice(0, 8).every((v, i) => v === [137,80,78,71,13,10,26,10][i]);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = String.fromCharCode(...bytes.slice(0,4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8,12)) === 'WEBP';
  const mime = png && /\.png$/i.test(path) ? 'image/png'
    : jpeg && /\.jpe?g$/i.test(path) ? 'image/jpeg'
    : webp && /\.webp$/i.test(path) ? 'image/webp' : null;
  if (!mime) return unavailable();
  // Serve a small decoded thumbnail rather than the original multi-megabyte
  // upload. Reject malformed/oversized decoded pictures and strip metadata.
  const thumbnail = await sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'error' })
    .rotate().resize(96, 96, { fit: 'cover', withoutEnlargement: true })
    .webp({ quality: 80 }).toBuffer();
  return new Response(new Uint8Array(thumbnail), { headers: { ...headers, 'Content-Type': 'image/webp' } });
}

export async function readChatAvatar(request: Request, portal: 'customer' | 'internal') {
  try {
    const params = new URL(request.url).searchParams;
    const kind = params.get('kind');
    const companyId = params.get('company');
    const session = await createClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError || !user || user.is_anonymous) return unavailable();
    // Explicitly verify the portal, even for a request to the other route.
    const verified = await session.rpc(portal === 'customer'
      ? 'jaad_customer_session_is_verified' : 'jaad_admin_session_is_verified');
    if (verified.error || verified.data !== true) return unavailable();

    if (kind === 'support' && portal === 'customer') {
      const permission = await requireCustomerModule('support');
      if (!permission.ok || companyId !== permission.context.companyId ||
          permission.context.userId !== user.id) return unavailable();
      const tenant = permission.context;
      const allowed = await session.rpc('jaad_registered_support_authorized', {
        p_customer_id: tenant.customerId, p_company_id: tenant.companyId,
      });
      if (allowed.error || allowed.data !== true) return unavailable();
      const settings = await session.rpc('jaad_customer_read_workspace_preferences', {
        p_customer_id: tenant.customerId,
      });
      if (settings.error || !Array.isArray(settings.data) || settings.data.length !== 1 ||
          settings.data[0].company_id !== tenant.companyId) return unavailable();
      // Same canonical logo and storage RLS as the customer dashboard.
      return await image(session, 'logos', tenant.companyId, settings.data[0].logo_url);
    }

    if (kind === 'support' && portal === 'internal') {
      const chatId = params.get('chat');
      if (!validId(chatId)) return unavailable();
      const support = await visitorSupportContext();
      if (!support || support.actorId !== user.id) return unavailable();
      const registered = await session.rpc('jaad_is_registered_support_chat', { p_chat_id: chatId });
      if (registered.error || registered.data !== true) return unavailable();
      // Resolve the company from the authorized registered chat, never email or an input company ID.
      const parent = await support.db.from('live_chats').select('id,company_id,user_id')
        .eq('id', chatId).maybeSingle();
      if (parent.error || parent.data?.id !== chatId || !validId(parent.data.company_id) ||
          !validId(parent.data.user_id)) return unavailable();
      const company = await support.db.from('companies').select('id,company_kind')
        .eq('id', parent.data.company_id).eq('company_kind', 'customer').maybeSingle();
      if (company.error || company.data?.id !== parent.data.company_id) return unavailable();
      const settings = await support.db.from('company_workspace_settings').select('company_id,logo_url')
        .eq('company_id', company.data.id).maybeSingle();
      if (settings.error || !settings.data || settings.data.company_id !== company.data.id) return unavailable();
      return await image(support.db, 'logos', company.data.id, settings.data.logo_url);
    }

    if (kind === 'team') {
      const memberId = params.get('member');
      if (!validId(companyId) || !validId(memberId)) return unavailable();
      const access = await session.rpc('jaad_team_chat_can_access_company', {
        p_company_id: companyId,
      });
      if (access.error || access.data !== true) return unavailable();
      if (memberId !== user.id) {
        // The existing directory performs live company membership checks. Search
        // by exact UUID, then accept only that exact returned member, not names.
        const directory = await session.rpc('jaad_team_chat_directory', {
          p_company_id: companyId, p_search: memberId, p_offset: 0,
        });
        if (directory.error || !Array.isArray(directory.data) ||
            !directory.data.some(row => row?.user_id === memberId)) return unavailable();
      }
      // Service role is confined to the already-authorized teammate's profile
      // and only its avatar object under that exact user ID.
      const db = createServiceRoleClient();
      const profile = await db.from('profiles').select('id,avatar_url').eq('id', memberId).maybeSingle();
      if (profile.error || profile.data?.id !== memberId) return unavailable();
      return await image(db, 'avatars', memberId, profile.data.avatar_url);
    }
    return unavailable();
  } catch {
    // An unavailable picture must never break the inbox or message delivery.
    return unavailable();
  }
}
