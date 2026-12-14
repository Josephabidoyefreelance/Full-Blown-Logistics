import {
  handleWorkspaceImageUpload,
} from '@/lib/security/workspace-image-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handleWorkspaceImageUpload(request, 'customer');
}