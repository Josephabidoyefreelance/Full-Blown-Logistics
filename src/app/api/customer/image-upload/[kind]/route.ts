import { NextResponse } from 'next/server';
import { handleWorkspaceImageUpload } from '@/lib/security/workspace-image-handler';
import type { CustomerImageKind } from '@/lib/security/customer-image-authorization';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const allowedKinds: readonly CustomerImageKind[] = [
  'customer-logo',
  'avatar',
  'invoice-logo',
  'invoice-branding',
];

export async function POST(
  request: Request,
  context: { params: Promise<{ kind: string }> }
) {
  const { kind } = await context.params;

  if (!allowedKinds.includes(kind as CustomerImageKind)) {
    return NextResponse.json(
      { error: 'Unsupported image category.' },
      {
        status: 404,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }

  return handleWorkspaceImageUpload(
    request,
    'customer',
    kind as CustomerImageKind
  );
}
