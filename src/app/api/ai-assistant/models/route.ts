import { createClient } from '@/lib/supabase/server';
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const revalidate = 0;

import { workspaceScope } from '@/lib/jaad-workspace-scope';
import { listAiModels } from '@/lib/security/ai-model-catalog';

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest) {
  // Shared authentication guard: applies to every existing and future account.
  const supabase = await createClient();
  const { data: { user }, error: sessionError } = await supabase.auth.getUser();
  if (sessionError || !user) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });

  const portal = request.nextUrl.searchParams.get('portal');
  if (portal !== 'customer' && portal !== 'internal') return fail('Choose the authorized workspace.',403);
  const scope = await workspaceScope(portal, 'ai-chat');
  if (!scope || scope.userId !== user.id || request.headers.get('x-jaad-ai-scope') !== 'jaad-ai-projects-v2:'+portal+':'+scope.companyId+':'+scope.userId) return fail('AI access denied', 403);
  return listAiModels(request.nextUrl.searchParams.get("provider"));
}
