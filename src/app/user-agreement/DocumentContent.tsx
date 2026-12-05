import type { Metadata } from 'next';
import LegalDocumentViewer from '@/components/LegalDocumentViewer';

export const metadata: Metadata = {
  title: 'USER AGREEMENT | JAAD Logistics',
  alternates: {
    canonical: 'https://www.jaadlogistics.com/user-agreement'
  }
};

export default function Page() {
  return (
    <LegalDocumentViewer
      title="USER AGREEMENT"
      slug="user-agreement"
      pages={2}
    />
  );
}