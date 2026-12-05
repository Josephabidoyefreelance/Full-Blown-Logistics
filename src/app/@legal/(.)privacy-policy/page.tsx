import LegalModalWindow from '@/components/LegalModalWindow';
import DocumentContent from '@/app/privacy-policy/DocumentContent';

export default function InterceptedLegalPage() {
  return (
    <LegalModalWindow title="Privacy Policy" intercepted>
      <DocumentContent />
    </LegalModalWindow>
  );
}