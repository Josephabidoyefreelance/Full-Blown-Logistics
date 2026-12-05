import type { Metadata } from 'next';
import LegalDocumentViewer from '@/components/LegalDocumentViewer';

export const metadata: Metadata = {
  title: 'COOKIE POLICY | JAAD Logistics',
  alternates: {
    canonical: 'https://www.jaadlogistics.com/cookie-policy'
  }
};

export default function Page() {
  return (
    <LegalDocumentViewer
      title="COOKIE POLICY"
      slug="cookie-policy"
      pages={1}
    />
  );
}