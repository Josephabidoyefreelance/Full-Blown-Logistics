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
  };

export default function PrivateLogoImage({
  src,
  alt,
  ...props
}: Props) {
  const [image, setImage] = useState<{
    source: string;
    url: string;
  } | null>(null);

  useEffect(() => {
    let active = true;

    async function refresh() {
      const url = await resolvePrivateImageLocator(src);

      if (active) {
        setImage(url ? { source: src, url } : null);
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
  }, [src]);

  if (!image || image.source !== src) {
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
