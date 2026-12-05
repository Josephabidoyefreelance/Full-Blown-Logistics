import LegalModalWindow from '@/components/LegalModalWindow';
import DocumentContent from '@/app/user-agreement/DocumentContent';

export default function InterceptedLegalPage() {
  return (
    <LegalModalWindow title="User Agreement" intercepted>
      <DocumentContent />
    </LegalModalWindow>
  );
}