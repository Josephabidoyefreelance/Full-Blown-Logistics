import LegalModalWindow from '@/components/LegalModalWindow';
import DocumentContent from './DocumentContent';

export { metadata } from './DocumentContent';

export default function Page() {
  return (
    <LegalModalWindow title="Terms of Service">
      <DocumentContent />
    </LegalModalWindow>
  );
}