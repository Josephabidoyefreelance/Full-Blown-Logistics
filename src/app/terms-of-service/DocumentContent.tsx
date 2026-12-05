import type { Metadata } from 'next';
import LegalDocumentViewer from '@/components/LegalDocumentViewer';

export const metadata: Metadata = {
  title: 'TERMS OF SERVICE | JAAD Logistics',
  alternates: {
    canonical: 'https://www.jaadlogistics.com/terms-of-service'
  }
};

export default function Page() {
  return (
    <LegalDocumentViewer
      title="TERMS OF SERVICE"
      slug="terms-of-service"
      pages={4}
    />
  );
}