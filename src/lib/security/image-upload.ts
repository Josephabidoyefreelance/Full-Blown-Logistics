export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export const IMAGE_EXTENSIONS = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
} as const);

export const IMAGE_ACCEPT = Object.keys(IMAGE_EXTENSIONS).join(',');

export const IMAGE_UPLOAD_DESCRIPTION =
  'PNG, JPEG or WebP. Maximum 3 MB.';

export type ImageMime = keyof typeof IMAGE_EXTENSIONS;

export type ImageValidationResult =
  | {
      ok: true;
      mime: ImageMime;
      extension: 'png' | 'jpg' | 'webp';
    }
  | {
      ok: false;
      error: string;
    };

export function validateImageUpload(
  file: Pick<File, 'size' | 'type'> | null | undefined
): ImageValidationResult {
  if (!file) {
    return { ok: false, error: 'Select an image.' };
  }

  if (!Number.isSafeInteger(file.size) || file.size <= 0) {
    return { ok: false, error: 'The image is empty or invalid.' };
  }

  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'Image must be 3 MB or smaller.' };
  }

  if (!Object.prototype.hasOwnProperty.call(
    IMAGE_EXTENSIONS,
    file.type
  )) {
    return {
      ok: false,
      error: 'Use PNG, JPEG or WebP.'
    };
  }

  const mime = file.type as ImageMime;

  return {
    ok: true,
    mime,
    extension: IMAGE_EXTENSIONS[mime],
  };
}