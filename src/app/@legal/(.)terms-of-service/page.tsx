import LegalModalWindow from '@/components/LegalModalWindow';
import DocumentContent from '@/app/terms-of-service/DocumentContent';

export default function InterceptedLegalPage() {
  return (
    <LegalModalWindow title="Terms of Service" intercepted>
      <DocumentContent />
    </LegalModalWindow>
  );
}