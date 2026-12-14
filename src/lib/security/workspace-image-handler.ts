import 'server-only';

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/admin-security';
import { MAX_IMAGE_BYTES } from './image-upload';
import { validateServerImage } from './server-image-upload';
import {
  authorizeWorkspaceLogo,
  type ImagePortal,
} from './image-upload-authorization';

import {
  authorizeCustomerImage,
  type CustomerImageKind,
} from './customer-image-authorization';

type UploadExtension = 'png' | 'jpg' | 'webp';

const MAX_REQUEST_BYTES = MAX_IMAGE_BYTES + 65536;

function respond(
  body: Record<string, unknown>,
  status: number
) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function handleWorkspaceImageUpload(
  request: Request,
  portal: ImagePortal,
  kind?: CustomerImageKind
) {
  try {
    if (kind && portal !== 'customer') {
      return respond({ error: 'Invalid upload context.' }, 403);
    }

    const authorize = (extension: UploadExtension) =>
      kind
        ? authorizeCustomerImage(kind, extension)
        : authorizeWorkspaceLogo(portal, extension);
    const origin = request.headers.get('origin');

    if (!origin || origin !== new URL(request.url).origin) {
      return respond({ error: 'Invalid request origin.' }, 403);
    }

    const contentType =
      request.headers.get('content-type') ?? '';

    if (!contentType.toLowerCase().startsWith(
      'multipart/form-data;'
    )) {
      return respond({ error: 'Unsupported request type.' }, 415);
    }

    const length = request.headers.get('content-length');

    if (
      length === null ||
      !/^\d+$/.test(length)
    ) {
      return respond({ error: 'Content length required.' }, 411);
    }

    const requestBytes = Number(length);

    if (
      !Number.isSafeInteger(requestBytes) ||
      requestBytes <= 0 ||
      requestBytes > MAX_REQUEST_BYTES
    ) {
      return respond({ error: 'Upload request too large.' }, 413);
    }

    const preliminary = await authorize('png');

    if (!preliminary.ok) {
      return respond(
        { error: preliminary.error },
        preliminary.status
      );
    }

    if (!request.body) {
      return respond({ error: 'Missing upload body.' }, 400);
    }

    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        total += value.byteLength;

        if (total > MAX_REQUEST_BYTES) {
          await reader.cancel();
          return respond(
            { error: 'Upload request too large.' },
            413
          );
        }

        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    if (total !== requestBytes) {
      return respond({ error: 'Invalid request size.' }, 400);
    }

    const body = Buffer.concat(chunks, total);

    const form = await new Response(body, {
      headers: { 'Content-Type': contentType },
    }).formData();

    const entries = Array.from(form.entries());

    if (
      entries.length !== 1 ||
      entries[0][0] !== 'file' ||
      !(entries[0][1] instanceof File)
    ) {
      return respond(
        { error: 'Exactly one image file is required.' },
        400
      );
    }

    const image = await validateServerImage(entries[0][1]);

    if (!image.ok) {
      return respond({ error: image.error }, 400);
    }

    const authorization = await authorize(image.extension);

    if (!authorization.ok) {
      return respond(
        { error: authorization.error },
        authorization.status
      );
    }

    if (
      authorization.userId !== preliminary.userId ||
      authorization.companyId !== preliminary.companyId ||
      authorization.bucket !== preliminary.bucket ||
      (
        'customerId' in authorization &&
        (
          !('customerId' in preliminary) ||
          authorization.customerId !== preliminary.customerId
        )
      )
    ) {
      return respond(
        { error: 'Workspace context changed.' },
        403
      );
    }

    const supabase = await createClient();

    const { data: { user }, error: authError } =
      await supabase.auth.getUser();

    if (
      authError ||
      !user ||
      user.id !== authorization.userId
    ) {
      return respond(
        { error: 'Authentication required.' },
        401
      );
    }

    const expectedBucket = kind === 'avatar'
      ? 'avatars'
      : kind === 'invoice-logo'
        ? 'invoice-logos'
        : kind === 'invoice-branding'
          ? 'jaad-invoice-logos'
          : 'logos';

    const expectedPrefix = kind === 'avatar' || kind === 'invoice-logo'
      ? authorization.userId
      : kind === 'customer-logo'
        ? ('customerId' in authorization ? authorization.customerId : null)
        : authorization.companyId;

    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const segments = authorization.path.split('/');
    const filename = segments[1] ?? '';
    const fileId = filename.split('.')[0];

    if (
      !expectedPrefix ||
      !uuid.test(expectedPrefix) ||
      authorization.bucket !== expectedBucket ||
      segments.length !== 2 ||
      segments[0] !== expectedPrefix ||
      !uuid.test(fileId) ||
      filename !== `${fileId}.${image.extension}` ||
      image.bytes.length === 0 ||
      image.bytes.length > MAX_IMAGE_BYTES
    ) {
      return respond({ error: 'Invalid storage authorization.' }, 403);
    }

    const storageWriter = createServiceRoleClient();

    const { error: uploadError } = await storageWriter.storage
      .from(authorization.bucket)
      .upload(authorization.path, image.bytes, {
        contentType: image.mime,
        upsert: false,
        cacheControl: '3600',
      });

    if (uploadError) {
      return respond(
        { error: 'Image upload could not be completed.' },
        502
      );
    }

    return respond({
      ok: true,
      path: authorization.path,
      bucket: authorization.bucket,
      companyId: authorization.companyId,
      ...(
        'customerId' in authorization
          ? { customerId: authorization.customerId }
          : {}
      ),
      mime: image.mime,
      size: image.bytes.length,
    }, 201);

  } catch {
    return respond(
      { error: 'Image upload unavailable.' },
      503
    );
  }
}