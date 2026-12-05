import LegalModalWindow from '@/components/LegalModalWindow';
import DocumentContent from '@/app/cookie-policy/DocumentContent';

export default function InterceptedLegalPage() {
  return (
    <LegalModalWindow title="Cookie Policy" intercepted>
      <DocumentContent />
    </LegalModalWindow>
  );
}