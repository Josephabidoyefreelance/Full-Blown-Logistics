import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { visitorService } from '@/lib/security/visitor-chat';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  const denied = () => NextResponse.json({error:'Attachment unavailable.'},{status:404,headers});
  try {
    const id = request.nextUrl.searchParams.get('messageId');
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return denied();
    const db = await createClient();
    const {data:{user},error:authError} = await db.auth.getUser();
    if (authError || !user || user.is_anonymous) return denied();
    const {data,error} = await db.rpc('jaad_registered_file_access',{p_message_id:id});
    if (error || !data || typeof data.object_path !== 'string' || !/^registered-support\/[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(data.object_path)) return denied();
    const file = await visitorService().storage.from('chat-attachments').download(data.object_path);
    if (file.error || !file.data || file.data.size > 750*1024) return denied();
    const name = String(data.file_name || 'attachment').replace(/[^a-zA-Z0-9._ -]/g,'_').slice(0,200);
    const extension = data.object_path.split('.').pop();
    const inline = request.nextUrl.searchParams.get('preview') === '1' && (extension === 'jpg' || extension === 'png' || extension === 'pdf');
    const mime = inline ? (extension === 'pdf' ? 'application/pdf' : extension === 'jpg' ? 'image/jpeg' : 'image/png') : 'application/octet-stream';
    return new NextResponse(await file.data.arrayBuffer(),{headers:{...headers,'Content-Type':mime,'Content-Disposition':`${inline ? 'inline' : 'attachment'}; filename="${name}"`}});
  } catch { return denied(); }
}
