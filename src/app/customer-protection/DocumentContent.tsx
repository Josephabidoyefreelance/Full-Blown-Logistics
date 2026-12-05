import type { Metadata } from 'next';
import LegalDocumentViewer from '@/components/LegalDocumentViewer';

export const metadata: Metadata = {
  title: 'CUSTOMER PROTECTION | JAAD Logistics',
  alternates: {
    canonical: 'https://www.jaadlogistics.com/customer-protection'
  }
};

export default function Page() {
  return (
    <LegalDocumentViewer
      title="CUSTOMER PROTECTION"
      slug="customer-protection"
      pages={2}
    />
  );
}