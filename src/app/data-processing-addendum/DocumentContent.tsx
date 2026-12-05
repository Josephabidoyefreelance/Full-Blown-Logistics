import type { Metadata } from 'next';
import LegalDocumentViewer from '@/components/LegalDocumentViewer';

export const metadata: Metadata = {
  title: 'DATA PROCESSING ADDENDUM | JAAD Logistics',
  alternates: {
    canonical: 'https://www.jaadlogistics.com/data-processing-addendum'
  }
};

export default function Page() {
  return (
    <LegalDocumentViewer
      title="DATA PROCESSING ADDENDUM"
      slug="data-processing-addendum"
      pages={2}
    />
  );
}