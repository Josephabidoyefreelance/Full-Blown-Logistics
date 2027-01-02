import 'server-only';
import sharp from 'sharp';

const formatForMime: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp',
};

// Decode actual image data, reject oversized/animated images and strip metadata
// by producing a fresh raster. Never treat image contents as user instructions.
export async function sanitizeSupportRaster(bytes: Buffer, mime: string, maxBytes: number): Promise<Buffer> {
  const format = formatForMime[mime];
  if (!format || bytes.length < 12 || bytes.length > maxBytes) throw new Error('Invalid image');
  const decoder = sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'error', sequentialRead: true });
  const meta = await decoder.metadata();
  if (meta.format !== format || !meta.width || !meta.height || meta.width * meta.height > 16_000_000 || (meta.pages ?? 1) !== 1) throw new Error('Unsupported image');
  const raster = decoder.rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true });
  const result = format === 'png' ? await raster.png().toBuffer()
    : format === 'jpeg' ? await raster.jpeg({ quality: 82 }).toBuffer()
    : await raster.webp({ quality: 82 }).toBuffer();
  if (result.length > maxBytes) throw new Error('Image exceeds attachment size limit');
  return result;
}
