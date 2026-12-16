'use client';

import {
  useEffect,
  useState,
  type ImgHTMLAttributes,
} from 'react';

import {
  resolvePrivateImageLocator,
} from '@/lib/security/private-image-client';

type Props =
  Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
    src: string;
    invoiceId?: string;
  };

export default function PrivateLogoImage({
  src,
  invoiceId,
  alt,
  ...props
}: Props) {
  const [image, setImage] = useState<{
    source: string;
    invoiceId?: string;
    url: string;
  } | null>(null);

  useEffect(() => {
    let active = true;

    async function refresh() {
      const url = await resolvePrivateImageLocator(src, invoiceId);

      if (active) {
        setImage(url ? { source: src, invoiceId, url } : null);
      }
    }

    void refresh();

    const timer = window.setInterval(
      () => void refresh(),
      240000
    );

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [src, invoiceId]);

  if (!image || image.source !== src || image.invoiceId !== invoiceId) {
    return (
      <span
        role="img"
        aria-label={alt || 'Private image'}
        className={props.className}
      >
        {alt?.toLowerCase().includes('avatar') ? 'U' : 'CO'}
      </span>
    );
  }

  return (
    <img
      {...props}
      alt={alt}
      src={image.url}
      onError={() => setImage(null)}
    />
  );
}
