import LegalModalWindow from '@/components/LegalModalWindow';
import DocumentContent from '@/app/customer-protection/DocumentContent';

export default function InterceptedLegalPage() {
  return (
    <LegalModalWindow title="Customer Protection" intercepted>
      <DocumentContent />
    </LegalModalWindow>
  );
}