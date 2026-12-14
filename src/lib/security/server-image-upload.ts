import 'server-only';

import sharp from 'sharp';

import {
  MAX_IMAGE_BYTES,
  validateImageUpload,
  type ImageMime,
} from './image-upload';

export const MAX_IMAGE_PIXELS = 16_000_000;

type ValidatedImage = {
  bytes: Buffer;
  mime: ImageMime;
  extension: 'png' | 'jpg' | 'webp';
};

type ServerImageResult =
  | ({ ok: true } & ValidatedImage)
  | { ok: false; error: string };

export async function validateServerImage(
  file: File
): Promise<ServerImageResult> {
  const validation = validateImageUpload(file);

  if (!validation.ok) return validation;

  try {
    const bytes = Buffer.from(await file.arrayBuffer());

    if (
      bytes.length !== file.size ||
      bytes.length === 0 ||
      bytes.length > MAX_IMAGE_BYTES
    ) {
      return {
        ok: false,
        error: 'Invalid image size.',
      };
    }

    const expectedFormat = {
      'image/png': 'png',
      'image/jpeg': 'jpeg',
      'image/webp': 'webp',
    }[validation.mime];

    const image = sharp(bytes, {
      failOn: 'warning',
      limitInputPixels: MAX_IMAGE_PIXELS,
      sequentialRead: true,
    });

    const metadata = await image.metadata();

    if (
      metadata.format !== expectedFormat ||
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > MAX_IMAGE_PIXELS ||
      (metadata.pages ?? 1) !== 1
    ) {
      return {
        ok: false,
        error: 'Unsupported or invalid image content.',
      };
    }

    const pipeline = image.rotate();

    const output =
      expectedFormat === 'png'
        ? await pipeline.png().toBuffer()
        : expectedFormat === 'jpeg'
          ? await pipeline.jpeg({ quality: 90 }).toBuffer()
          : await pipeline.webp({ quality: 90 }).toBuffer();

    if (
      output.length === 0 ||
      output.length > MAX_IMAGE_BYTES
    ) {
      return {
        ok: false,
        error: 'Processed image exceeds the 3 MB limit.',
      };
    }

    return {
      ok: true,
      bytes: output,
      mime: validation.mime,
      extension: validation.extension,
    };
  } catch {
    return {
      ok: false,
      error: 'Invalid or corrupted image.',
    };
  }
}
