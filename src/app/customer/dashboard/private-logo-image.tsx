'use client';
import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { createClient } from '@/lib/supabase/client';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & { src: string };
export default function PrivateLogoImage({ src, alt, ...props }: Props) {
  const [image, setImage] = useState<{source: string; url: string} | null>(null);
  useEffect(() => {
    let active = true;
    const db = createClient();
    async function refresh() {
      try {
        const origin = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '');
        const prefix = `${origin}/storage/v1/object/public/logos/`;
        if (!origin.startsWith('https://') || !src.startsWith(prefix)) return;
        const path = src.slice(prefix.length);
        if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(path)) return;
        const {data, error} = await db.storage.from('logos').createSignedUrl(path, 900);
        if (active) setImage(!error && data?.signedUrl ? {source: src, url: data.signedUrl} : null);
      } catch { if (active) setImage(null); }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 600000);
    return () => { active = false; window.clearInterval(timer); };
  }, [src]);
  if (!image || image.source !== src) return <span role="img" aria-label={alt || 'Company logo'} className={props.className}>CO</span>;
  return <img {...props} alt={alt} src={image.url} onError={() => setImage(null)} />;
}
