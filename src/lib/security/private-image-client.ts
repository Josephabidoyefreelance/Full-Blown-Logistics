type PrivateBucket =
  | 'logos'
  | 'avatars'
  | 'invoice-logos'
  | 'jaad-invoice-logos';

export async function resolvePrivateImage(
  bucket: PrivateBucket,
  path: string,
  invoiceId?: string
): Promise<string | null> {
  try {
    const params = new URLSearchParams({ bucket, path });
    if (invoiceId) params.set('invoiceId', invoiceId);

    const response = await fetch(
      `/api/customer/private-image?${params}`,
      {
        credentials: 'same-origin',
        cache: 'no-store',
      }
    );

    if (!response.ok) return null;

    const result = await response.json();

    return result.ok === true &&
      typeof result.url === 'string'
      ? result.url
      : null;
  } catch {
    return null;
  }
}

export async function resolvePrivateImageLocator(
  source: string,
  invoiceId?: string
): Promise<string | null> {
  const origin = (
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  ).replace(/\/$/, '');

  if (!origin.startsWith('https://')) return null;

  const buckets: PrivateBucket[] = [
    'logos',
    'avatars',
    'invoice-logos',
    'jaad-invoice-logos',
  ];

  for (const bucket of buckets) {
    const prefix =
      `${origin}/storage/v1/object/public/${bucket}/`;

    if (source.startsWith(prefix)) {
      return resolvePrivateImage(
        bucket,
        source.slice(prefix.length),
        invoiceId
      );
    }
  }

  return null;
}
