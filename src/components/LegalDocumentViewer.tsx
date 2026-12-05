import type { ReactNode } from 'react';

export default function LegalDocumentViewer({
  title,
  slug,
  pages,
  children
}: {
  title: string;
  slug: string;
  pages: number;
  children?: ReactNode;
}) {
  return (
    <main style={{
      minHeight: '100vh',
      background: '#e8e8e8',
      padding: '20px 0',
      color: '#111'
    }}>
      <article
        aria-label={title}
        style={{
          width: '100%',
          maxWidth: 794,
          margin: '0 auto',
          background: '#fff',
          boxShadow: '0 2px 12px rgba(0,0,0,.12)'
        }}
      >
        <h1 className="sr-only">{title}</h1>

        {Array.from({ length: pages }, (_, i) => (
          <img
            key={i}
            src={`/legal-pages/${slug}-${i + 1}.webp`}
            alt={`${title} - Page ${i + 1}`}
            loading={i === 0 ? 'eager' : 'lazy'}
            draggable={false}
            style={{
              display: 'block',
              width: '100%',
              height: 'auto',
              margin: 0
            }}
          />
        ))}

        {children}
      </article>
    </main>
  );
}