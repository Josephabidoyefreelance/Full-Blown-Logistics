import { createClient } from '@/lib/supabase/server';
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const revalidate = 0;

import { mayUseSharedApiModule } from '@/lib/security/shared-api-access';
import { requireCustomerModule } from '@/lib/customer-tenant';
import { listAiModels } from '@/lib/security/ai-model-catalog';

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: NextRequest) {
  // Shared authentication guard: applies to every existing and future account.
  const supabase = await createClient();
  const { data: { user }, error: sessionError } = await supabase.auth.getUser();
  if (sessionError || !user) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });

  const adminAllowed = await mayUseSharedApiModule('ai-chat');
  if (!adminAllowed && !(await requireCustomerModule('ai-chat')).ok) return fail('AI access denied', 403);
  return listAiModels(request.nextUrl.searchParams.get("provider"));
}
