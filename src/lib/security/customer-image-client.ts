import { validateImageUpload } from './image-upload';

type Kind =
  | 'customer-logo'
  | 'avatar'
  | 'invoice-logo'
  | 'invoice-branding';

const buckets = {
  'customer-logo': 'logos',
  'avatar': 'avatars',
  'invoice-logo': 'invoice-logos',
  'invoice-branding': 'jaad-invoice-logos',
} as const;

export async function uploadCustomerImage(
  kind: Kind,
  file: File,
  expectedPrefix: string,
  expectedCustomerId?: string,
  expectedCompanyId?: string
): Promise<string> {
  const validation = validateImageUpload(file);

  if (!validation.ok) {
    throw new Error(validation.error);
  }

  if (!/^[0-9a-f-]{36}$/i.test(expectedPrefix)) {
    throw new Error('Invalid workspace context.');
  }

  const form = new FormData();
  form.append('file', file);

  const response = await fetch(
    `/api/customer/image-upload/${kind}`,
    {
      method: 'POST',
      body: form,
      credentials: 'same-origin',
      cache: 'no-store',
    }
  );

  const result = await response.json().catch(() => null);

  if (!response.ok || result?.ok !== true) {
    throw new Error(result?.error || 'Image upload failed.');
  }

  if (
    result.bucket !== buckets[kind] ||
    typeof result.path !== 'string' ||
    !result.path.startsWith(`${expectedPrefix}/`) ||
    !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(result.path) ||
    (expectedCustomerId && result.customerId !== expectedCustomerId) ||
    (expectedCompanyId && result.companyId !== expectedCompanyId)
  ) {
    throw new Error('Upload workspace verification failed.');
  }

  return result.path;
}
